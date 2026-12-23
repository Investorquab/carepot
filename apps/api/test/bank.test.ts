import { mAddress, parseMAddress, wAddress } from "@carepot/core";
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { BankDesk, bankRoutes, PAY_IN } from "../src/bank.js";
import { USDC_SAC, XLM_SAC } from "../src/chain.js";
import { Store } from "../src/db.js";
import { Limiter } from "../src/forwarder.js";
import { potInfo } from "./helpers.js";

const ANCHOR = Keypair.random().publicKey();
const KEY = Buffer.alloc(32, 7);
const POT = potInfo.id;

/** A USDC transfer as the token reports it, with the receiver's id when there is one. */
function transferEvent(id: string, to: string, amount: bigint, muxId: bigint | null, contractId = USDC_SAC) {
  const b64 = (v: xdr.ScVal) => v.toXDR("base64");
  const value =
    muxId === null
      ? nativeToScVal(amount, { type: "i128" })
      : xdr.ScVal.scvMap([
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol("amount"),
            val: nativeToScVal(amount, { type: "i128" }),
          }),
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol("to_muxed_id"),
            val: nativeToScVal(muxId, { type: "u64" }),
          }),
        ]);
  return {
    type: "contract",
    ledger: 100,
    ledgerClosedAt: "2026-12-23T10:00:00Z",
    contractId,
    id,
    txHash: `tx-${id}`,
    topic: [
      b64(nativeToScVal("transfer", { type: "symbol" })),
      b64(nativeToScVal(POT, { type: "address" })),
      b64(nativeToScVal(to, { type: "address" })),
      b64(nativeToScVal("USDC:issuer")),
    ],
    value: b64(value),
  };
}

const desk = () => new BankDesk(new Store().db, ANCHOR, KEY);

describe("bank accounts as payees", () => {
  it("gives the same bank account the same address, even from an empty database", () => {
    const a = desk().addressFor("GTBank", "0123456789");
    expect(a).toMatch(/^M/);
    expect(parseMAddress(a).account).toBe(ANCHOR);
    expect(desk().addressFor("GTBank", "0123456789")).toBe(a);
    expect(desk().addressFor("GTBank", "0123456780")).not.toBe(a);
    expect(desk().addressFor("Opay", "0123456789")).not.toBe(a);
    expect(
      new BankDesk(new Store().db, ANCHOR, Buffer.alloc(32, 8)).addressFor("GTBank", "0123456789"),
    ).not.toBe(a);
  });

  it("keeps the last four digits and never the whole number", () => {
    const store = new Store();
    const d = new BankDesk(store.db, ANCHOR, KEY);
    const a = d.addressFor("GTBank", "0123456789");
    expect(d.labels([a, "GELSEWHERE", mAddress(ANCHOR, 5n)])).toEqual({
      [a]: "GTBank ••6789",
    });
    const all = store.db.prepare("SELECT * FROM bank_accounts").all();
    expect(JSON.stringify(all)).not.toContain("0123456789");
  });

  it("sends on each payment once, by the id it carries", () => {
    const d = desk();
    const { id } = parseMAddress(d.addressFor("Opay", "0000001164"));
    const e = transferEvent("e1", ANCHOR, 100_000_000n, id);
    expect(d.payOut([e], () => 1500)).toBe(1);
    expect(d.payOut([e], () => 9999)).toBe(0);
    expect(d.payouts(POT)).toEqual([
      expect.objectContaining({
        tx: "tx-e1",
        label: "Opay ••1164",
        ngn: 14_850,
        feePercent: 1,
        billId: null,
      }),
    ]);
    expect(d.payouts("COTHER")).toEqual([]);
  });

  it("ignores payments with no id, an unknown id, another token or another account", () => {
    const d = desk();
    const { id } = parseMAddress(d.addressFor("Opay", "0000001164"));
    const other = Keypair.random().publicKey();
    const n = d.payOut(
      [
        transferEvent("e1", ANCHOR, 1n, null),
        transferEvent("e2", ANCHOR, 1n, id + 1n),
        transferEvent("e3", ANCHOR, 1n, id, XLM_SAC),
        transferEvent("e4", other, 1n, id),
      ],
      () => 1500,
    );
    expect(n).toBe(0);
  });
});

describe("the bank's routes", () => {
  function setup(send = async (_to: string, _usdc: string) => ({ hash: "f".repeat(64) })) {
    let t = Date.parse("2026-12-23T10:00:00Z");
    const app = new Hono();
    const d = desk();
    const sent: string[][] = [];
    bankRoutes(
      app,
      {
        desk: d,
        limiter: new Limiter(1000, 10_000),
        potAsset: (p) => (p === POT ? "USDC" : null),
        isDepositId: (p, id) => p === POT && id >= 1n && id <= 4n,
        perUsd: async (c) => (c === "GBP" ? 0.8 : null),
        send: async (to, usdc) => {
          const r = await send(to, usdc);
          sent.push([to, usdc]);
          return r;
        },
        now: () => t,
      },
      () => "1.1.1.1",
    );
    const post = async (path: string, body: unknown) => {
      const r = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: (await r.json()) as Record<string, string> };
    };
    return { app, d, sent, post, pass: (ms: number) => (t += ms) };
  }

  it("answers a withdrawal the way SEP-6 does, with a memo id that is the bank account's own", async () => {
    const { post } = setup();
    const ask = { asset_code: "USDC", type: "bank_account", dest: "0000004821", dest_extra: "GTBank" };
    const { status, body } = await post("/sep6/withdraw", ask);
    expect(status).toBe(200);
    expect(body).toMatchObject({ account_id: ANCHOR, memo_type: "id", label: "GTBank ••4821" });
    expect(body.address).toBe(mAddress(ANCHOR, body.memo as string));
    expect((await post("/sep6/withdraw", ask)).body.memo).toBe(body.memo);
    for (const bad of [{ dest: "123" }, { dest: "12345678901" }, { dest_extra: "My Bank" }, { type: "cash" }])
      expect((await post("/sep6/withdraw", { ...ask, ...bad })).status).toBe(400);
  });

  it("says which bank account an address pays, and nothing about addresses it never gave out", async () => {
    const { post, app } = setup();
    const { body } = await post("/sep6/withdraw", {
      asset_code: "USDC",
      type: "bank_account",
      dest: "0000004821",
      dest_extra: "GTBank",
    });
    const ask = (address: unknown) => app.request(`/sep6/bank_account?address=${address}`);
    expect(await (await ask(body.address)).json()).toEqual({ address: body.address, label: "GTBank ••4821" });
    const others = [mAddress(ANCHOR, 5n), mAddress(Keypair.random().publicKey(), body.memo as string)];
    for (const a of [...others, ANCHOR, POT, "", "__proto__"]) expect((await ask(a)).status, a).toBe(404);
  });

  it("pays a bank transfer into the sibling's own deposit address, once", async () => {
    const { post, sent, app } = setup();
    const w = wAddress(POT, 1);
    const start = await post("/sep6/deposit", {
      asset_code: "USDC",
      account: w,
      amount: "25",
      currency: "GBP",
    });
    expect(start.body).toMatchObject({
      amount_in: "20.00",
      amount_in_asset: "iso4217:GBP",
      amount_out: "25.00",
    });
    const done = await post("/sep6/mock/arrived", { id: start.body.id });
    expect(done.body).toMatchObject({ status: "completed", stellar_transaction_id: "f".repeat(64) });
    expect((await post("/sep6/mock/arrived", { id: start.body.id })).status).toBe(400);
    expect(sent).toEqual([[w, "25.00"]]);
    const t = await (await app.request(`/sep6/transaction?id=${start.body.id}`)).json();
    expect(t.transaction).toMatchObject({ kind: "deposit", status: "completed", to: w });
  });

  it("refuses addresses outside the pot, big amounts and currencies with no safe rate", async () => {
    const { post } = setup();
    const ask = { asset_code: "USDC", account: wAddress(POT, 1), amount: "10", currency: "USD" };
    for (const bad of [
      { account: POT },
      { account: wAddress(POT, 9) },
      { amount: String(PAY_IN.max + 1) },
      { amount: "0.5" },
      { amount: "-1" },
      { asset_code: "EURC" },
    ])
      expect((await post("/sep6/deposit", { ...ask, ...bad })).status).toBe(400);
    expect((await post("/sep6/deposit", { ...ask, currency: "CAD" })).status).toBe(503);
  });

  it("has a daily limit for each pot, and a transfer runs out after an hour", async () => {
    const { post, pass, sent } = setup();
    const ask = { asset_code: "USDC", account: wAddress(POT, 1), amount: "10", currency: "USD" };
    const late = (await post("/sep6/deposit", ask)).body.id;
    pass(3_600_001);
    expect((await post("/sep6/mock/arrived", { id: late })).body.error).toContain("ran out of time");
    const again = async () =>
      (await post("/sep6/mock/arrived", { id: (await post("/sep6/deposit", ask)).body.id })).status;
    for (let i = 0; i < PAY_IN.perPotDay; i++) expect(await again()).toBe(200);
    expect(await again()).toBe(400);
    expect(sent).toHaveLength(PAY_IN.perPotDay);
    pass(86_400_001);
    expect(await again()).toBe(200);
  });

  it("says so when the money couldn't be sent, and doesn't count it as paid", async () => {
    const { post } = setup(async () => {
      throw new Error("network down");
    });
    const { body } = await post("/sep6/deposit", {
      asset_code: "USDC",
      account: wAddress(POT, 2),
      amount: "10",
    });
    expect((await post("/sep6/mock/arrived", { id: body.id })).status).toBe(502);
  });
});
