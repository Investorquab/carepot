import { describe, expect, it } from "vitest";
import { Store } from "../src/db.js";
import { type ChainReader, pollOnce, registerPot } from "../src/indexer.js";
import { potEvents, potInfo } from "./helpers.js";

function fakeChain(pageSize: number): ChainReader & { requests: unknown[] } {
  const requests: unknown[] = [];
  return {
    requests,
    potInfo: async () => potInfo,
    wasmHash: async (id) => (id === potInfo.id ? "aa" : "bb"),
    latestLedger: async () => 6264200,
    async events(req) {
      requests.push(req);
      const start = "cursor" in req && req.cursor ? Number(req.cursor) : 0;
      const page = potEvents.slice(start, start + pageSize);
      const next = start + page.length;
      return {
        events: page,
        latestLedger: 6264200,
        cursor: next < potEvents.length ? String(next) : undefined,
      };
    },
  };
}

describe("indexer", () => {
  it("registers only contracts running the pot wasm", async () => {
    const s = new Store();
    const chain = fakeChain(100);
    await expect(registerPot(s, chain, "COTHER", ["aa"])).rejects.toThrow("not a Carepot pot");
    await registerPot(s, chain, potInfo.id, ["aa"], 6264111);
    expect(s.pots()[0]).toMatchObject({ id: potInfo.id, nextLedger: 6264111 });
  });

  it("follows pages and records the pot's events", async () => {
    const s = new Store();
    const chain = fakeChain(4);
    await registerPot(s, chain, potInfo.id, ["aa"], 6264111);
    expect(await pollOnce(s, chain, 4)).toBe(9); // 11 events, 2 are money leaving the pot
    expect(chain.requests).toHaveLength(3);
    expect(s.totals(potInfo.id).inTotal).toBe(650_000_000n);
    expect(await pollOnce(s, chain, 4)).toBe(0);
  });
});

describe("indexer when it falls behind", () => {
  it("skips to the latest ledger when the RPC no longer has the old events", async () => {
    const s = new Store();
    const chain = fakeChain(100);
    chain.events = async () => {
      throw new Error("startLedger must be within the ledger range: 6200000 - 6264200");
    };
    await registerPot(s, chain, potInfo.id, ["aa"], 1);
    expect(await pollOnce(s, chain)).toBe(0);
    expect(s.pots()[0]?.nextLedger).toBe(6264200);
  });
});
