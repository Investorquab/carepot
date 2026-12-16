import { toUnits } from "@carepot/core";
import { describe, expect, it } from "vitest";
import type { DemoInfo } from "../src/demo.js";
import { planKeeper } from "../src/keeper.js";

const demo: DemoInfo = {
  pot: "CDC7R7G5ICSBXVBGP5WHSO5YVQ4EUNDHFUSHALMBG2JW6KZR5WBNURIU",
  members: [
    { name: "Tunde", addr: "GT", role: 0 },
    { name: "Bisi", addr: "GB", role: 0 },
    { name: "Mama", addr: "GM", role: 1 },
  ],
  payees: [
    { name: "Ring Road Clinic", addr: "GC" },
    { name: "Bodija market stall", addr: "GK" },
  ],
};
const base = {
  balance: toUnits("200"),
  held: 1,
  parentDayLeft: toUnits("15"),
  siblings: [
    { addr: "GT", usdc: toUnits("100") },
    { addr: "GB", usdc: toUnits("120") },
  ],
  day: "2026-12-16",
  lastRoutine: "2026-12-16",
};

describe("demo keeper", () => {
  it("does nothing when the pot is healthy, a bill is held and today's food run is done", () => {
    expect(planKeeper(base, demo)).toEqual({ calls: [], refill: [], routine: false });
  });

  it("does the daily food run within Mama's limit", () => {
    const p = planKeeper({ ...base, lastRoutine: "2026-12-15" }, demo);
    expect(p.routine).toBe(true);
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0]).toMatchObject({ method: "pay", signer: "GM", to: "GK", category: "food" });
  });

  it("raises a held bill over Mama's day limit when none is waiting", () => {
    const p = planKeeper({ ...base, held: 0 }, demo);
    expect(p.calls).toEqual([
      {
        method: "pay",
        signer: "GM",
        to: "GC",
        amount: toUnits("25"),
        category: "hospital",
        note: "Clinic check-up and blood test",
      },
    ]);
  });

  it("tops up a low pot from the sibling with the most, and refills low siblings", () => {
    const p = planKeeper(
      {
        ...base,
        balance: toUnits("10"),
        siblings: [
          { addr: "GT", usdc: toUnits("20") },
          { addr: "GB", usdc: toUnits("80") },
        ],
      },
      demo,
    );
    expect(p.calls[0]).toEqual({ method: "contribute", signer: "GB", amount: toUnits("25") });
    expect(p.refill).toEqual(["GT"]);
  });

  it("never asks for more than the pot holds", () => {
    const p = planKeeper({ ...base, balance: toUnits("3"), held: 0, lastRoutine: null, siblings: [] }, demo);
    expect(p.calls).toEqual([]);
  });
});
