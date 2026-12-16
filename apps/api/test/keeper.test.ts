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
  held: [{ id: 9n, requester: "GM" }],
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

  it("attaches the day's made-up receipt to the food run", () => {
    const foodReceipts = Array.from({ length: 7 }, (_, i) => String(i).repeat(64));
    const p = planKeeper({ ...base, lastRoutine: "2026-12-15", foodReceipts }, demo);
    expect(p.calls[0]).toMatchObject({ method: "pay", receipt: expect.stringMatching(/^\d{64}$/) });
  });

  it("has the carer log a visit with the food run", () => {
    const withCarer = { ...demo, members: [...demo.members, { name: "Dayo", addr: "GD", role: 2 }] };
    const p = planKeeper({ ...base, lastRoutine: "2026-12-15" }, withCarer);
    expect(p.calls[1]).toMatchObject({ method: "log_care", signer: "GD", kind: "visit" });
  });

  it("raises a held bill over Mama's day limit when none is waiting", () => {
    const p = planKeeper({ ...base, held: [] }, demo);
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

  it("withdraws the oldest held bills when more than three wait", () => {
    const held = [1n, 2n, 3n, 4n, 5n].map((id) => ({ id, requester: id === 2n ? "GD" : "GM" }));
    expect(planKeeper({ ...base, held }, demo).calls).toEqual([
      { method: "cancel", signer: "GM", billId: 1n },
      { method: "cancel", signer: "GD", billId: 2n },
    ]);
  });

  it("never asks for more than the pot holds", () => {
    const p = planKeeper({ ...base, balance: toUnits("3"), held: [], lastRoutine: null, siblings: [] }, demo);
    expect(p.calls).toEqual([]);
  });
});
