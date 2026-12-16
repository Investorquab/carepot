import { describe, expect, it } from "vitest";
import { fairShare } from "../src/share.js";

const U = 10_000_000n; // one USDC in units

describe("fairShare", () => {
  const sibs = [
    { addr: "tunde", weight: 3 },
    { addr: "bisi", weight: 3 },
    { addr: "kemi", weight: 2 },
    { addr: "mama", weight: 0 },
  ];

  it("compares what each gave with their agreed part", () => {
    const rows = fairShare(
      sibs,
      new Map([
        ["tunde", 30n * U],
        ["bisi", 20n * U],
        ["kemi", 15n * U],
      ]),
    );
    expect(rows.map((r) => r.addr)).toEqual(["tunde", "bisi", "kemi"]);
    // total 65, weights 3/3/2 of 8: fair parts 24.375, 24.375, 16.25
    expect(rows[0]?.fair).toBe(243_750_000n);
    expect(rows[0]?.diff).toBe(56_250_000n);
    expect(rows[1]?.diff).toBe(-43_750_000n);
    expect(rows[2]?.diff).toBe(-12_500_000n);
    expect(rows.map((r) => r.agreedBps)).toEqual([3750, 3750, 2500]);
    expect(rows[0]?.givenBps).toBe(4615);
  });

  it("handles an empty pot and members who gave nothing", () => {
    const rows = fairShare(sibs, new Map());
    expect(rows.every((r) => r.given === 0n && r.fair === 0n && r.diff === 0n && r.givenBps === 0)).toBe(
      true,
    );
  });

  it("equal weights split evenly", () => {
    const rows = fairShare(
      [
        { addr: "a", weight: 1 },
        { addr: "b", weight: 1 },
      ],
      new Map([["a", 10n * U]]),
    );
    expect(rows[0]?.diff).toBe(5n * U);
    expect(rows[1]?.diff).toBe(-5n * U);
  });
});
