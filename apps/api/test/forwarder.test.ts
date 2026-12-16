import { Operation, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { checkRelay, Limiter } from "../src/forwarder.js";
import { relay } from "./helpers.js";

const rules = { isPot: (id: string) => id === relay.pot, accountWasmHash: relay.accountWasmHash };
const [createWallet, pay1, pay2] = relay.relayed as [
  (typeof relay.relayed)[0],
  (typeof relay.relayed)[0],
  (typeof relay.relayed)[0],
];

const funcFor = (contract: string, fn: string) => {
  const op = Operation.invokeContractFunction({ contract, function: fn, args: [] }) as unknown as {
    body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } };
  };
  return op.body.invokeHostFunctionOp.hostFunction.toXDR("base64");
};

describe("checkRelay with the requests a real passkey wallet sent", () => {
  it("sponsors creating the wallet and paying from the pot", () => {
    expect(checkRelay(createWallet, rules)).toEqual({
      ok: true,
      kind: "create-wallet",
      target: null,
      fn: null,
    });
    expect(checkRelay(pay1, rules)).toEqual({ ok: true, kind: "pot-call", target: relay.pot, fn: "pay" });
    expect(checkRelay(pay2, rules)).toMatchObject({ ok: true, fn: "pay" });
  });

  it("refuses calls to a pot this server does not index", () => {
    expect(checkRelay(pay1, { ...rules, isPot: () => false })).toEqual({
      ok: false,
      error: "not a Carepot pot",
    });
  });

  it("refuses wallets made from other code", () => {
    expect(checkRelay(createWallet, { ...rules, accountWasmHash: "00".repeat(32) })).toMatchObject({
      ok: false,
    });
  });

  it("refuses pot functions outside the family actions", () => {
    const r = checkRelay({ func: funcFor(relay.pot, "upgrade"), auth: pay1.auth }, rules);
    expect(r).toEqual({ ok: false, error: "upgrade is not sponsored" });
  });

  it("refuses other contracts, such as a token transfer", () => {
    const usdc = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    expect(checkRelay({ func: funcFor(usdc, "transfer"), auth: pay1.auth }, rules)).toEqual({
      ok: false,
      error: "not a Carepot pot",
    });
  });

  it("refuses auth entries that sign for something else", () => {
    expect(checkRelay({ func: pay1.func, auth: createWallet.auth }, rules)).toEqual({
      ok: false,
      error: "auth entry does not match the call",
    });
  });

  it("refuses source-account credentials, which would make the sponsor sign", () => {
    const real = xdr.SorobanAuthorizationEntry.fromXDR(pay1.auth[0] as string, "base64");
    const forged = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: real.rootInvocation,
    });
    expect(checkRelay({ func: pay1.func, auth: [forged.toXDR("base64")] }, rules)).toEqual({
      ok: false,
      error: "auth entries must be signed by an address",
    });
  });

  it("refuses signed transactions and malformed bodies", () => {
    expect(checkRelay({ xdr: "AAAA" }, rules)).toMatchObject({ ok: false });
    expect(checkRelay(null, rules)).toMatchObject({ ok: false });
    expect(checkRelay({ func: 1, auth: [] }, rules)).toMatchObject({ ok: false });
    expect(checkRelay({ func: pay1.func, auth: [] }, rules)).toMatchObject({ ok: false });
    expect(checkRelay({ func: "not xdr", auth: pay1.auth }, rules)).toEqual({
      ok: false,
      error: "func is not a host function",
    });
    expect(checkRelay({ func: pay1.func, auth: ["bad"] }, rules)).toEqual({
      ok: false,
      error: "bad auth entry",
    });
    expect(checkRelay({ func: pay1.func, auth: Array(5).fill(pay1.auth[0]) }, rules)).toMatchObject({
      ok: false,
    });
  });
});

describe("Limiter", () => {
  it("limits each client per minute and everyone per day", () => {
    let t = 0;
    const l = new Limiter(2, 3, () => t);
    expect([l.take("a"), l.take("a"), l.take("a")]).toEqual([true, true, false]);
    expect(l.take("b")).toBe(true);
    expect(l.take("c")).toBe(false); // daily cap of 3 reached
    t = 86_400_000;
    expect(l.take("a")).toBe(true);
  });
});
