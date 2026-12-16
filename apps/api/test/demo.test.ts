import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { Store } from "../src/db.js";
import { checkDemoAct, type DemoCall, type DemoInfo } from "../src/demo.js";
import { Limiter } from "../src/forwarder.js";
import { Rates } from "../src/fx.js";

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
    submit: async () => ({}),
    accountWasmHash: "x",
    potWasmHashes: [],
    relayLimiter: new Limiter(100, 1000),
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
