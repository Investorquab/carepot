import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { Store } from "../src/db.js";
import { checkDemoAct, type DemoCall, type DemoInfo } from "../src/demo.js";
import { Limiter } from "../src/forwarder.js";
import { Rates } from "../src/fx.js";
import { Receipts } from "../src/receipts.js";
import { RecoveryBoard } from "../src/recovery.js";

const [tunde, mama, dayo, pharmacy, stranger] = Array.from({ length: 5 }, () => Keypair.random().publicKey());
const demo: DemoInfo = {
  pot: "CDC7R7G5ICSBXVBGP5WHSO5YVQ4EUNDHFUSHALMBG2JW6KZR5WBNURIU",
  members: [
    { name: "Tunde", addr: tunde as string, role: 0 },
    { name: "Mama", addr: mama as string, role: 1 },
    { name: "Dayo", addr: dayo as string, role: 2 },
  ],
  payees: [{ name: "Oja Pharmacy", addr: pharmacy as string }],
};

describe("demo checks", () => {
  it("lets a sibling add money up to the cap", () => {
    expect(checkDemoAct({ method: "contribute", as: tunde, amount: "25" }, demo)).toEqual({
      ok: true,
      call: { method: "contribute", signer: tunde, amount: 250_000_000n },
    });
    expect(checkDemoAct({ method: "contribute", as: tunde, amount: "25.01" }, demo)).toMatchObject({
      ok: false,
    });
    expect(checkDemoAct({ method: "contribute", as: mama, amount: "5" }, demo)).toMatchObject({ ok: false });
  });

  it("lets Mama or the carer pay only demo payees, in known categories", () => {
    const pay = {
      method: "pay",
      as: mama,
      to: pharmacy,
      amount: "12.5",
      category: "medicine",
      note: "BP pills",
    };
    expect(checkDemoAct(pay, demo)).toEqual({
      ok: true,
      call: {
        method: "pay",
        signer: mama,
        to: pharmacy,
        amount: 125_000_000n,
        category: "medicine",
        note: "BP pills",
      },
    });
    expect(checkDemoAct({ ...pay, as: dayo }, demo)).toMatchObject({ ok: true });
    expect(checkDemoAct({ ...pay, as: tunde }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, to: stranger }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, to: tunde }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, category: "casino" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, amount: "51" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, amount: "-1" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, amount: "0" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, amount: 5 }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, note: "x".repeat(141) }, demo)).toMatchObject({ ok: false });
  });

  it("attaches a receipt only when its photo was sent first", () => {
    const pay = { method: "pay", as: mama, to: pharmacy, amount: "5", category: "medicine", note: "" };
    const h = "ab".repeat(32);
    expect(checkDemoAct({ ...pay, receipt: h }, demo, (x) => x === h)).toMatchObject({
      ok: true,
      call: { receipt: h },
    });
    expect(checkDemoAct({ ...pay, receipt: h }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, receipt: 5 }, demo, () => true)).toMatchObject({ ok: false });
  });

  it("lets anyone raise an emergency to a demo payee, within the cap", () => {
    const e = { method: "emergency", as: tunde, to: pharmacy, amount: "40", note: "Admission deposit" };
    expect(checkDemoAct(e, demo)).toEqual({
      ok: true,
      call: {
        method: "emergency",
        signer: tunde,
        to: pharmacy,
        amount: 400_000_000n,
        note: "Admission deposit",
      },
    });
    expect(checkDemoAct({ ...e, to: stranger }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...e, amount: "51" }, demo)).toMatchObject({ ok: false });
  });

  it("logs care for the person who gave it, never Mama", () => {
    const c = { method: "log_care", as: dayo, kind: "night", minutes: 600, note: "Stayed over" };
    expect(checkDemoAct(c, demo)).toMatchObject({ ok: true, call: { kind: "night", minutes: 600 } });
    expect(checkDemoAct({ ...c, as: mama }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...c, kind: "party" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...c, minutes: 1441 }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...c, minutes: 1.5 }, demo)).toMatchObject({ ok: false });
  });

  it("puts only bounded changes to the vote", () => {
    const propose = (change: unknown) => checkDemoAct({ method: "propose", as: tunde, change }, demo);
    expect(propose({ kind: "trust", payee: pharmacy })).toMatchObject({
      ok: true,
      call: { change: { tag: "TrustPayee", values: [pharmacy, "Oja Pharmacy", 0n] } },
    });
    expect(propose({ kind: "trust", payee: pharmacy, limit: "150" })).toMatchObject({
      ok: true,
      call: { change: { tag: "TrustPayee", values: [pharmacy, "Oja Pharmacy", 1_500_000_000n] } },
    });
    expect(propose({ kind: "trust", payee: pharmacy, limit: "501" })).toMatchObject({ ok: false });
    expect(propose({ kind: "payeelim", payee: pharmacy, limit: "0" })).toMatchObject({
      ok: true,
      call: { change: { tag: "SetPayeeLimit", values: [pharmacy, 0n] } },
    });
    expect(propose({ kind: "payeelim", payee: stranger, limit: "10" })).toMatchObject({ ok: false });
    expect(propose({ kind: "emwait", secs: 600 })).toMatchObject({
      ok: true,
      call: { change: { tag: "SetEmergencyWait", values: [600n] } },
    });
    expect(propose({ kind: "emwait", secs: 5 })).toMatchObject({ ok: false });
    expect(propose({ kind: "trust", payee: stranger })).toMatchObject({ ok: false });
    expect(propose({ kind: "limits", member: mama, day: "20", period: "200" })).toMatchObject({
      ok: true,
      call: { change: { tag: "SetLimits", values: [mama, 200_000_000n, 2_000_000_000n] } },
    });
    expect(propose({ kind: "limits", member: tunde, day: "20", period: "200" })).toMatchObject({ ok: false });
    expect(propose({ kind: "limits", member: mama, day: "50", period: "20" })).toMatchObject({ ok: false });
    expect(propose({ kind: "limits", member: mama, day: "1", period: "20" })).toMatchObject({ ok: false });
    expect(propose({ kind: "reserve", amount: "0" })).toMatchObject({
      ok: true,
      call: { change: { tag: "SetReserve", values: [0n] } },
    });
    expect(propose({ kind: "reserve", amount: "101" })).toMatchObject({ ok: false });
    expect(propose({ kind: "remove", member: mama })).toMatchObject({ ok: false });
  });

  it("lets any member send an emergency that nobody answered", () => {
    expect(checkDemoAct({ method: "release", as: mama, billId: "4" }, demo)).toEqual({
      ok: true,
      call: { method: "release", signer: mama, billId: 4n },
    });
    expect(checkDemoAct({ method: "release", as: mama, billId: "x" }, demo)).toMatchObject({ ok: false });
  });

  it("lets siblings and the carer vote, not Mama", () => {
    const v = { method: "vote", as: dayo, id: "2", yes: true };
    expect(checkDemoAct(v, demo)).toEqual({
      ok: true,
      call: { method: "vote", signer: dayo, id: 2n, yes: true },
    });
    expect(checkDemoAct({ ...v, as: mama }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...v, yes: "yes" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...v, id: "x" }, demo)).toMatchObject({ ok: false });
  });

  it("checks approvals and refuses strangers and unknown actions", () => {
    expect(checkDemoAct({ method: "approve", as: tunde, billId: "7" }, demo)).toEqual({
      ok: true,
      call: { method: "approve", signer: tunde, billId: 7n },
    });
    expect(checkDemoAct({ method: "approve", as: mama, billId: "7" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ method: "cancel", as: mama, billId: "7" }, demo)).toMatchObject({ ok: true });
    expect(checkDemoAct({ method: "approve", as: tunde, billId: "7x" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ method: "approve", as: stranger, billId: "7" }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ method: "transfer", as: tunde }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct(null, demo)).toMatchObject({ ok: false });
  });
});

const VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

function setup(withDemo = true) {
  const store = new Store();
  const acted: DemoCall[] = [];
  const app = createApp({
    store,
    chain: {
      potInfo: async () => {
        throw new Error("unused");
      },
      wasmHash: async () => null,
      latestLedger: async () => 1,
      events: async () => ({ events: [], latestLedger: 1 }),
    },
    rates: new Rates(async () => null, 1500),
    bills: async () => [],
    proposals: async () => [],
    submit: async () => ({}),
    accountWasmHash: "x",
    potWasmHashes: [],
    verifiedBuilds: { pot: "https://github.com/example/releases/tag/v0.1.0" },
    relayLimiter: new Limiter(100, 1000),
    recovery: new RecoveryBoard(store.db),
    webauthnVerifier: VERIFIER,
    latestLedger: async () => 1000,
    recoveryLimiter: new Limiter(100, 1000),
    receipts: new Receipts(null, 3_000_000),
    receiptLimiter: new Limiter(100, 1000),
    writeLimiter: new Limiter(100, 1000),
    maxPots: 3,
    allowedOrigins: [],
    ipOf: () => "1.2.3.4",
    now: Date.now,
    demo: withDemo
      ? {
          info: demo,
          limiter: new Limiter(2, 100),
          act: async (call) => {
            acted.push(call);
            return { hash: "a".repeat(64), status: "confirmed" };
          },
        }
      : undefined,
  });
  return { app, store, acted };
}

const post = (body: unknown) =>
  new Request("http://x/demo/act", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("demo routes", () => {
  it("describes the demo family without any secret", async () => {
    const res = await setup().app.request("/demo");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual(demo);
    expect(body).not.toMatch(/"S[A-Z2-7]{55}"/);
    expect((await setup(false).app.request("/demo")).status).toBe(404);
  });

  it("acts for a member, counts it as sponsored, and rate-limits", async () => {
    const { app, store, acted } = setup();
    const ok = await app.request(post({ method: "contribute", as: tunde, amount: "5" }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ success: true, data: { hash: "a".repeat(64) } });
    expect(acted).toHaveLength(1);
    expect(store.proof().sponsored).toBe(1);

    const bad = await app.request(post({ method: "contribute", as: tunde, amount: "500" }));
    expect(bad.status).toBe(400);
    expect(acted).toHaveLength(1);

    expect((await app.request(post({ method: "contribute", as: tunde, amount: "1" }))).status).toBe(200);
    expect((await app.request(post({ method: "contribute", as: tunde, amount: "1" }))).status).toBe(429);
  });
});
