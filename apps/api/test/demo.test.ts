import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { AnchorBoard } from "../src/anchor.js";
import { createApp } from "../src/app.js";
import { Store } from "../src/db.js";
import type { Activity } from "../src/decode.js";
import { checkDemoAct, type DemoCall, type DemoInfo } from "../src/demo.js";
import { Families } from "../src/families.js";
import { Limiter } from "../src/forwarder.js";
import { Rates } from "../src/fx.js";
import { Receipts } from "../src/receipts.js";
import { RecoveryBoard } from "../src/recovery.js";
import { AnchorTrouble } from "../src/testanchor.js";

const [tunde, bisi, mama, dayo, pharmacy, stranger] = Array.from({ length: 6 }, () =>
  Keypair.random().publicKey(),
);
const demo: DemoInfo = {
  members: [
    { name: "Tunde", addr: tunde as string, role: 0 },
    { name: "Bisi", addr: bisi as string, role: 0 },
    { name: "Mama", addr: mama as string, role: 1 },
    { name: "Dayo", addr: dayo as string, role: 2 },
  ],
  payees: [{ name: "Oja Pharmacy", addr: pharmacy as string }],
};

describe("demo checks", () => {
  it("lets a sibling add money up to the cap, once or every month", () => {
    for (const method of ["contribute", "give_monthly"]) {
      expect(checkDemoAct({ method, as: tunde, amount: "100" }, demo)).toEqual({
        ok: true,
        call: { method, signer: tunde, amount: 1_000_000_000n },
      });
      expect(checkDemoAct({ method, as: tunde, amount: "100.01" }, demo)).toMatchObject({ ok: false });
      expect(checkDemoAct({ method, as: tunde }, demo)).toMatchObject({ ok: false });
      expect(checkDemoAct({ method, as: mama, amount: "5" }, demo)).toMatchObject({ ok: false });
    }
    expect(checkDemoAct({ method: "stop_monthly", as: tunde }, demo)).toEqual({
      ok: true,
      call: { method: "stop_monthly", signer: tunde },
    });
    expect(checkDemoAct({ method: "stop_monthly", as: dayo }, demo)).toMatchObject({ ok: false });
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
    const sent = { hasReceipt: (x: string) => x === h, atAnchor: () => false };
    expect(checkDemoAct({ ...pay, receipt: h }, demo, sent)).toMatchObject({
      ok: true,
      call: { receipt: h },
    });
    expect(checkDemoAct({ ...pay, receipt: h }, demo)).toMatchObject({ ok: false });
    expect(checkDemoAct({ ...pay, receipt: 5 }, demo, { ...sent, hasReceipt: () => true })).toMatchObject({
      ok: false,
    });
  });

  it("lets a visitor pay and trust a bank account at the test anchor, and no other new address", () => {
    const bank = "MBANK";
    const facts = { hasReceipt: () => false, atAnchor: (a: string) => a === bank };
    const pay = { method: "pay", as: mama, amount: "5", category: "food", note: "" };
    expect(checkDemoAct({ ...pay, to: bank }, demo, facts)).toMatchObject({ ok: true, call: { to: bank } });
    expect(checkDemoAct({ ...pay, to: stranger }, demo, facts)).toMatchObject({ ok: false });
    const trust = (name: unknown) =>
      checkDemoAct(
        { method: "propose", as: bisi, change: { kind: "trust", payee: bank, name } },
        demo,
        facts,
      );
    expect(trust(" Iya Basira ")).toMatchObject({
      ok: true,
      call: { change: { values: [bank, "Iya Basira", 0n] } },
    });
    expect(trust("x".repeat(41))).toMatchObject({ call: { change: { values: [bank, "Bank account", 0n] } } });
    // A known payee keeps its own name, whatever the visitor sends.
    expect(
      checkDemoAct(
        { method: "propose", as: bisi, change: { kind: "trust", payee: pharmacy, name: "Mine" } },
        demo,
        facts,
      ),
    ).toMatchObject({ call: { change: { values: [pharmacy, "Oja Pharmacy", 0n] } } });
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

const POT = "CDC7R7G5ICSBXVBGP5WHSO5YVQ4EUNDHFUSHALMBG2JW6KZR5WBNURIU";
const ANCHOR = Keypair.random().publicKey();

function setup(withDemo = true, made: string[] = [POT, "CSECOND"]) {
  const store = new Store();
  const acted: { pot: string; call: DemoCall }[] = [];
  const families = new Families(store.db, async () => made.shift() ?? Promise.reject(new Error("no more")), {
    ready: 0,
    perDay: 10,
  });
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
    verifiedBuilds: {},
    relayLimiter: new Limiter(100, 1000),
    recovery: new RecoveryBoard(store.db),
    births: undefined as never,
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
    example: "CEXAMPLE",
    anchor: {
      account: ANCHOR,
      board: new AnchorBoard(store.db),
      limiter: new Limiter(2, 100),
      potAsset: () => "USDC",
      isSpender: () => true,
      ngnPer: async () => 1400,
      now: Date.now,
    },
    demo: withDemo
      ? {
          info: demo,
          families,
          limiter: new Limiter(2, 100),
          startLimiter: new Limiter(2, 100),
          act: async (pot, call) => {
            acted.push({ pot, call });
            return { hash: "a".repeat(64), status: "confirmed" };
          },
          signInAtTestAnchor: async (pot, who) => {
            if (who === bisi) throw new AnchorTrouble("Stellar's test anchor didn't answer");
            return `pass for ${who} of ${pot}`;
          },
        }
      : undefined,
  });
  /** Puts `n` families on the shelf. */
  const stock = async (n: number) => {
    for (let i = 0; i < n; i++) {
      const more = new Families(store.db, async () => made.shift() ?? "", { ready: 99, perDay: 1 + i });
      more.tend();
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  return { app, store, acted, stock };
}

const post = (path: string, body: unknown) =>
  new Request(`http://x${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("demo routes", () => {
  it("describes the demo family without any secret", async () => {
    const res = await setup().app.request("/demo");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ ...demo, example: null });
    expect(body).not.toMatch(/"S[A-Z2-7]{55}"/);
    expect((await setup(false).app.request("/demo")).status).toBe(404);
    expect((await setup(false).app.request(post("/demo/start", {}))).status).toBe(404);
  });

  it("shows the example family only where its story could still be read", async () => {
    const { app, store } = setup();
    const example = async () => (await (await app.request("/demo")).json()).example;
    expect(await example()).toBeNull();
    const paid: Activity = {
      eventId: "1",
      pot: "CEXAMPLE",
      ledger: 1,
      at: "2026-12-23T07:00:00Z",
      tx: "t",
      kind: "paid",
      actor: `${tunde}`,
      muxId: null,
      to: null,
      amount: null,
      billId: 1n,
      category: null,
      detail: null,
      note: null,
    };
    store.insert([paid]);
    expect(await example()).toBe("CEXAMPLE");
  });

  it("gives each visitor a family of their own, and the same one when they come back", async () => {
    const { app, stock } = setup();
    // Nothing on the shelf yet: wait, which costs the visitor none of their tries.
    for (let i = 0; i < 5; i++) {
      const wait = await app.request(post("/demo/start", {}));
      expect([wait.status, await wait.json()]).toEqual([202, { waiting: true }]);
    }
    await stock(2);
    const first = await (await app.request(post("/demo/start", {}))).json();
    expect(first).toEqual({ pot: POT, token: expect.stringMatching(/^[\w-]{22}$/) });
    expect(await (await app.request(post("/demo/start", first))).json()).toEqual(first);
    const wrong = await app.request(post("/demo/start", { pot: POT, token: "guess", fresh: false }));
    expect(((await wrong.json()) as { pot: string }).pot).toBe("CSECOND");
    expect((await app.request(post("/demo/start", { ...first, fresh: true }))).status).toBe(202);
  });

  it("acts for a member of the visitor's own family only, and rate-limits", async () => {
    const { app, store, acted, stock } = setup();
    await stock(1);
    const family = await (await app.request(post("/demo/start", {}))).json();
    const give = { method: "contribute", as: tunde, amount: "5" };
    for (const other of [
      {},
      { pot: POT },
      { pot: POT, token: "x" },
      { pot: "CEXAMPLE", token: family.token },
    ])
      expect((await app.request(post("/demo/act", { ...give, ...other }))).status).toBe(403);
    expect(acted).toHaveLength(0);

    const ok = await app.request(post("/demo/act", { ...give, ...family }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ success: true, data: { hash: "a".repeat(64) } });
    expect(acted).toEqual([{ pot: POT, call: { method: "contribute", signer: tunde, amount: 50_000_000n } }]);
    // The demo's own activity stays out of the counts on the landing page.
    expect(store.proof().sponsored).toBe(0);

    const bad = await app.request(post("/demo/act", { ...give, ...family, amount: "500" }));
    expect(bad.status).toBe(400);
    expect((await app.request(post("/demo/act", { ...give, ...family }))).status).toBe(200);
    expect((await app.request(post("/demo/act", { ...give, ...family }))).status).toBe(429);
  });

  it("lets Mama send a cash-out to the test anchor's own account", async () => {
    const { app, acted, stock } = setup();
    await stock(1);
    const family = await (await app.request(post("/demo/start", {}))).json();
    const pay = { method: "pay", as: mama, amount: "10", category: "other", note: "Naira cash-out F19B1243" };
    const to = (addr: unknown) => app.request(post("/demo/act", { ...pay, ...family, to: addr }));
    expect((await to(ANCHOR)).status).toBe(200);
    expect(acted[0]?.call).toMatchObject({ method: "pay", to: ANCHOR, amount: 100_000_000n });
    expect((await to(stranger)).status).toBe(400);
  });

  it("signs a sibling of the visitor's own family in at Stellar's test anchor", async () => {
    const { app, stock } = setup();
    await stock(1);
    const family = await (await app.request(post("/demo/start", {}))).json();
    const ask = (body: object) => app.request(post("/demo/anchor", { ...family, ...body }));
    expect((await ask({ token: "guessed", as: tunde })).status).toBe(403);
    expect((await ask({ as: mama })).status).toBe(400);
    expect((await ask({ as: stranger })).status).toBe(400);
    const pass = await ask({ as: tunde });
    expect([pass.status, await pass.json()]).toEqual([200, { token: `pass for ${tunde} of ${family.pot}` }]);
    const failed = await ask({ as: bisi });
    expect([failed.status, await failed.json()]).toEqual([
      502,
      { error: "Stellar's test anchor didn't answer" },
    ]);
    expect((await ask({ as: tunde })).status).toBe(429);
    expect((await setup(false).app.request(post("/demo/anchor", { as: tunde }))).status).toBe(404);
  });
});
