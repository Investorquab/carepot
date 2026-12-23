import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  depositFromEvent,
  isContractId,
  isPayee,
  mAddress,
  parseMAddress,
  parseWAddress,
  type RawEvent,
  wAddress,
} from "../src/index.js";

// Real events recorded from testnet in spike 1 (scripts/record-fixtures.mjs).
const events: RawEvent[] = JSON.parse(
  readFileSync(new URL("./fixtures/sac-events.json", import.meta.url), "utf8"),
);
const POT = "CBJ3SZFIZLEVD6ZHHJ6YZ6IO5PPU3GVX3HGWXZBZ7G5HOC4GSRSJEMGP";

describe("W addresses", () => {
  it("matches the addresses used on testnet in spike 1", () => {
    expect(wAddress(POT, 1)).toBe("WBJ3SZFIZLEVD6ZHHJ6YZ6IO5PPU3GVX3HGWXZBZ7G5HOC4GSRSJEAAAAAAAAAAAAGIA4");
    expect(wAddress(POT, 2n)).toBe("WBJ3SZFIZLEVD6ZHHJ6YZ6IO5PPU3GVX3HGWXZBZ7G5HOC4GSRSJEAAAAAAAAAAAALZT4");
  });

  it("round-trips", () => {
    const w = wAddress(POT, 0xdead_beefn);
    expect(parseWAddress(w)).toEqual({ contractId: POT, muxId: 0xdead_beefn });
  });

  it("rejects bad input", () => {
    expect(() => wAddress(POT, -1)).toThrow();
    expect(() => parseWAddress(POT)).toThrow();
    expect(isContractId(POT)).toBe(true);
    expect(isContractId("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5")).toBe(false);
    expect(isContractId("nonsense")).toBe(false);
  });
});

describe("M addresses", () => {
  const ANCHOR = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

  it("round-trips the largest and smallest ids, and gives each id its own address", () => {
    for (const id of [0n, 1n, 0xffff_ffff_ffff_ffffn])
      expect(parseMAddress(mAddress(ANCHOR, id))).toEqual({ account: ANCHOR, id });
    expect(mAddress(ANCHOR, "7")).not.toBe(mAddress(ANCHOR, "8"));
    expect(() => mAddress(ANCHOR, -1n)).toThrow();
    expect(() => parseMAddress(ANCHOR)).toThrow();
  });

  it("knows what a pot can pay: accounts, contracts and M addresses, but not W addresses", () => {
    expect([ANCHOR, POT, mAddress(ANCHOR, 5n)].every(isPayee)).toBe(true);
    for (const bad of [wAddress(POT, 1), "", "GABC", null, 5]) expect(isPayee(bad)).toBe(false);
  });
});

describe("deposits from real transfer events", () => {
  const found = events.map((e) => depositFromEvent(e, POT)).filter((d) => d !== null);

  it("credits each deposit to the right member id", () => {
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({
      txHash: "4ab878bef4dc784bdd79def451db401e59496542e3451e1922e3a8819b01200b",
      amount: 100_000_000n,
      muxId: 1n,
      pot: POT,
    });
    expect(found[1]).toMatchObject({
      txHash: "ef49bfcbf3406c191e99256251cb9bbd2a5330332492067d6ba4c030eeef5e4c",
      amount: 250_000_000n,
      muxId: 2n,
    });
    expect(found[0]?.from).toMatch(/^G[A-Z2-7]{55}$/);
  });

  it("ignores transfers to anyone else", () => {
    const others = events.slice(2);
    expect(others.length).toBeGreaterThan(0);
    for (const e of others) expect(depositFromEvent(e, POT)).toBeNull();
  });

  it("treats a plain amount value as an unmuxed deposit", () => {
    // Same event, value replaced by a bare i128 (what a transfer to the C address emits).
    const plainValue = "AAAACgAAAAAAAAAAAAAAAAX14QA="; // i128 100000000
    const e = { ...(events[0] as RawEvent), value: plainValue };
    expect(depositFromEvent(e, POT)).toMatchObject({ amount: 100_000_000n, muxId: null });
  });
});
