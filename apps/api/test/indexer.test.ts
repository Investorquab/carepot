import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { EURC_SAC, XLM_SAC } from "../src/chain.js";
import { Store } from "../src/db.js";
import { type ChainReader, pollPot, readMonthly, registerPot, Watcher } from "../src/indexer.js";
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

/** Reads every pot once, and says how many rows were new. */
async function pollOnce(s: Store, chain: ChainReader, pageSize?: number) {
  let n = 0;
  for (const pot of s.pots()) n += (await pollPot(s, chain, pot, pageSize)).length;
  return n;
}

describe("indexer", () => {
  it("registers only contracts running the pot wasm", async () => {
    const s = new Store();
    const chain = fakeChain(100);
    await expect(registerPot(s, chain, "COTHER", ["aa"])).rejects.toThrow("not a Carepot pot");
    await registerPot(s, chain, potInfo.id, ["aa"], 6264111);
    expect(s.pots()[0]).toMatchObject({ id: potInfo.id, nextLedger: 6264111 });
  });

  it("registers pots that hold USDC or EURC, and nothing else", async () => {
    const s = new Store();
    const holding = (token: string) => ({ ...fakeChain(100), potInfo: async () => ({ ...potInfo, token }) });
    await expect(registerPot(s, holding(XLM_SAC), potInfo.id, ["aa"])).rejects.toThrow("not a Carepot pot");
    expect(s.pots()).toHaveLength(0);
    await registerPot(s, holding(EURC_SAC), potInfo.id, ["aa"], 1);
    expect(s.pots()[0]?.token).toBe("CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ");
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

describe("indexer when the pot's own record changes", () => {
  const sym = (s: string) => xdr.ScVal.scvSymbol(s);
  const event = (topic: xdr.ScVal[], data: Record<string, xdr.ScVal>) => ({
    ...(potEvents[6] as (typeof potEvents)[number]),
    id: "new-1",
    topic: topic.map((v) => v.toXDR("base64")),
    value: xdr.ScVal.scvMap(
      Object.entries(data).map(([key, val]) => new xdr.ScMapEntry({ key: sym(key), val })),
    ).toXDR("base64"),
  });

  it("reads the monthly payments of a pot that can have them", async () => {
    const pot = (monthly: () => Promise<unknown>) => readMonthly({ monthly } as never);
    const says = (message: string) => async () => {
      throw new Error(message);
    };
    const one = { by: "GKEMI", amount: 7n, left: 5, next: 1_800_000_000n };
    expect(await pot(async () => ({ result: [one] }))).toEqual([
      { by: "GKEMI", amount: "7", left: 5, next: 1_800_000_000 },
    ]);
    // What testnet answers for a pot made before v0.5.0.
    const older = 'Transaction simulation failed: "HostError: Error(WasmVm, MissingValue)"';
    expect(await pot(says(older))).toBeUndefined();
    await expect(pot(says("fetch failed"))).rejects.toThrow("fetch failed");
  });

  it("reads the pot again when a monthly payment was set, stopped or taken, and only then", async () => {
    const kemi = nativeToScVal(potInfo.members[2]?.addr, { type: "address" });
    const amount = nativeToScVal(7n, { type: "i128" });
    const flag = (v: boolean) => xdr.ScVal.scvBool(v);
    const monthly = [{ by: potInfo.members[2]?.addr ?? "", amount: "7", left: 5, next: 1 }];
    const recordAfter = async (e: ReturnType<typeof event>) => {
      const s = new Store();
      const chain = fakeChain(100);
      await registerPot(s, chain, potInfo.id, ["aa"], 6264111);
      chain.potInfo = async () => ({ ...potInfo, monthly });
      chain.events = async () => ({ events: [e], latestLedger: 6264200, cursor: undefined });
      await pollOnce(s, chain);
      return s.pots()[0]?.monthly;
    };
    expect(await recordAfter(event([sym("monthly"), kemi], { amount, months: xdr.ScVal.scvU32(0) }))).toEqual(
      monthly,
    );
    const gave = (byItself: boolean) =>
      event([sym("contributed"), kemi], { amount, monthly: flag(byItself) });
    expect(await recordAfter(gave(true))).toEqual(monthly);
    expect(await recordAfter(gave(false))).toBeUndefined();
  });

  it("reads the pot's rules again when a change passes", async () => {
    const s = new Store();
    const chain = fakeChain(100);
    await registerPot(s, chain, potInfo.id, ["aa"], 6264111);
    const decided = event([sym("decided"), nativeToScVal(1, { type: "u64" })], {
      kind: sym("trust"),
      passed: xdr.ScVal.scvBool(true),
    });
    const trusted = { ...potInfo, payees: [{ addr: "GPHARMACY", name: "Oja Pharmacy" }] };
    chain.potInfo = async () => trusted;
    chain.events = async () => ({ events: [decided], latestLedger: 6264200, cursor: undefined });
    await pollOnce(s, chain);
    expect(s.pots()[0]?.payees).toEqual(trusted.payees);
    expect(s.pots()[0]?.nextLedger).toBeGreaterThanOrEqual(6264111);
  });
});

describe("reading pots in proportion to who is looking", () => {
  const HOUR = 3_600_000;
  const ONE = potInfo.id;
  const TWO = "CBZZTKYF6Q44FWQ24ZU7KFXADDSM7XSJH7E7RDYV3GGFKZOUD6NZOWBN";
  function watching() {
    let t = 100 * HOUR;
    const s = new Store();
    const reads: string[] = [];
    const chain: ChainReader = {
      ...fakeChain(100),
      events: async (req) => {
        reads.push(String(req.filters?.[0]?.contractIds?.[0]));
        return { events: [], latestLedger: 6264200 };
      },
    };
    s.addPot(potInfo, 1);
    s.addPot({ ...potInfo, id: TWO }, 1);
    const ringing = new Set<string>();
    const w = new Watcher(s, chain, 5000, () => t, {
      on: (id) => (ringing.has(id) ? [id] : []),
      heard: async () => {},
    });
    const count = () => reads.splice(0).length;
    return { w, count, reads, ringing, pass: (ms: number) => (t += ms) };
  }

  it("reads an open pot every round and the others every three hours", async () => {
    const { w, count, reads, pass } = watching();
    await w.round();
    expect(count()).toBe(2); // everything once, to catch up
    pass(5000);
    await w.round();
    expect(count()).toBe(0);
    await w.look(ONE);
    pass(5000);
    await w.round();
    expect(reads.splice(0)).toEqual([ONE]);
    pass(5 * 60_000);
    await w.round();
    expect(count()).toBe(0); // nobody has looked for five minutes
    pass(3 * HOUR);
    await w.round();
    expect(count()).toBe(2);
  });

  it("never misses a round for a pot with a phone that rings", async () => {
    const { w, count, reads, ringing, pass } = watching();
    await w.round();
    count();
    ringing.add(TWO);
    for (let i = 0; i < 3; i++) {
      pass(5000);
      await w.round();
    }
    expect(reads).toEqual([TWO, TWO, TWO]);
  });

  it("passes on what is new, once", async () => {
    const s = new Store();
    const heard: string[][] = [];
    s.addPot(potInfo, 6264111);
    const w = new Watcher(s, fakeChain(100), 5000, Date.now, {
      on: () => [],
      heard: async (pot, news) => void heard.push([pot.id, ...news.map((a) => a.kind)]),
    });
    await w.look(ONE);
    await w.round();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toHaveLength(10);
    expect(heard[0]?.[0]).toBe(ONE);
  });

  it("reads a quiet pot before its next visitor gets an answer, and once for all who ask", async () => {
    const { w, count, pass } = watching();
    await w.round();
    count();
    pass(HOUR);
    await Promise.all([w.look(TWO), w.look(TWO), w.look(TWO)]);
    expect(count()).toBe(1);
    await w.look(TWO); // read a moment ago
    await w.look("CUNKNOWN");
    expect(count()).toBe(0);
  });
});
