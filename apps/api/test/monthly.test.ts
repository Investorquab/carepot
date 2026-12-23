import { afterEach, describe, expect, it, vi } from "vitest";
import type { PotRecord } from "../src/db.js";
import { Collector, type Monthly } from "../src/monthly.js";
import { member, potInfo } from "./helpers.js";

const DUE = 1_800_000_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const [tunde, kemi] = [member("Tunde"), member("Kemi")];

/** A pot with these monthly payments, and accounts that hold `money`. */
function family(monthly: Monthly[], money: Record<string, bigint>) {
  let t = DUE * 1000;
  // What the pot itself says, and what the server last read of it.
  const onChain = monthly.map((m) => ({ ...m }));
  let pot: PotRecord = { ...potInfo, monthly };
  const log: string[] = [];
  const name = (a: string) => pot.members.find((m) => m.addr === a)?.name;
  const chain = {
    /** What the network says when somebody's payment is asked for, if not yes. */
    says: {} as Record<string, string | undefined>,
    collect: async (_: string, from: string) => {
      const m = onChain.find((x) => x.by === from);
      if (chain.says[from] || !m) throw new Error(chain.says[from] ?? "nobody");
      m.left--;
      m.next += 30 * 86_400;
      log.push(`took ${name(from)}`);
    },
  };
  const collector = new Collector({
    pots: () => [pot],
    holds: async (token, who) => (token === pot.token ? (money[who] ?? 0n) : 0n),
    collect: (id, from) => chain.collect(id, from),
    refresh: async () => {
      log.push("read again");
      pot = { ...pot, monthly: structuredClone(onChain) };
    },
    missed: async (_, m, has) => log.push(`${name(m.by)} is told: ${has ?? "not allowed"}`),
    now: () => t,
  });
  const round = async () => {
    await collector.round();
    return log.splice(0);
  };
  return { round, chain, onChain, money, pass: (ms: number) => (t += ms) };
}
const from = (by: string, over: Partial<Monthly> = {}): Monthly => ({
  by,
  amount: "50",
  left: 2,
  next: DUE,
  ...over,
});

describe("monthly payments that are due", () => {
  afterEach(() => vi.restoreAllMocks());

  it("takes each one once in its month, until it has run out", async () => {
    const f = family([from(tunde), from(kemi, { next: DUE + 60 })], { [tunde]: 500n, [kemi]: 500n });
    expect(await f.round()).toEqual(["took Tunde", "read again"]);
    expect(await f.round()).toEqual([]);
    f.pass(MINUTE);
    expect(await f.round()).toEqual(["took Kemi", "read again"]);
    f.pass(29 * DAY);
    expect(await f.round()).toEqual([]);
    f.pass(DAY);
    expect((await f.round()).filter((s) => s.startsWith("took"))).toEqual(["took Tunde", "took Kemi"]);
    f.pass(60 * DAY);
    expect(await f.round()).toEqual([]);
  });

  it("tells the giver once when their account is short, and goes on by itself later", async () => {
    const f = family([from(tunde), from(kemi)], { [tunde]: 49n, [kemi]: 50n });
    expect(await f.round()).toEqual(["Tunde is told: 49", "took Kemi", "read again"]);
    f.pass(10 * MINUTE);
    expect(await f.round()).toEqual([]);
    f.money[tunde] = 50n;
    f.pass(9 * MINUTE);
    expect(await f.round()).toEqual([]);
    f.pass(MINUTE);
    expect(await f.round()).toEqual(["took Tunde", "read again"]);
    // The next month that is short is told again.
    f.money[tunde] = 0n;
    f.pass(30 * DAY);
    expect(await f.round()).toEqual(["Tunde is told: 0", "took Kemi", "read again"]);
  });

  it("tells the giver when the token no longer lets the pot take it", async () => {
    const f = family([from(tunde)], { [tunde]: 500n });
    f.chain.says[tunde] = "HostError: Error(Contract, #9)";
    expect(await f.round()).toEqual(["Tunde is told: not allowed"]);
    f.pass(10 * MINUTE);
    expect(await f.round()).toEqual([]);
  });

  it("only reads the pot again when somebody else has taken it already", async () => {
    const f = family([from(tunde)], { [tunde]: 500n });
    f.chain.says[tunde] = "HostError: Error(Contract, #47)";
    Object.assign(f.onChain[0] ?? {}, { left: 1, next: DUE + 30 * 86_400 });
    expect(await f.round()).toEqual(["read again"]);
    expect(await f.round()).toEqual([]);
  });

  it("waits ten minutes after any other trouble, without holding up the others", async () => {
    const f = family([from(tunde), from(kemi)], { [tunde]: 500n, [kemi]: 500n });
    const complaint = vi.spyOn(console, "error").mockImplementation(() => {});
    f.chain.says[tunde] = "the network is busy";
    expect(await f.round()).toEqual(["took Kemi", "read again"]);
    expect(complaint).toHaveBeenCalledOnce();
    f.chain.says[tunde] = undefined;
    f.pass(9 * MINUTE);
    expect(await f.round()).toEqual([]);
    f.pass(MINUTE);
    expect(await f.round()).toEqual(["took Tunde", "read again"]);
  });
});
