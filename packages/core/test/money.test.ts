import { describe, expect, it } from "vitest";
import { formatIn, fromUnits, toUnits } from "../src/index.js";

describe("amounts", () => {
  it("parses decimal text into 7-decimal units", () => {
    expect(toUnits("12.5")).toBe(125_000_000n);
    expect(toUnits("1,000")).toBe(10_000_000_000n);
    expect(toUnits("0.0000001")).toBe(1n);
    for (const bad of ["", "-1", "1.00000001", "abc", "1e3", "1.2.3"]) expect(() => toUnits(bad)).toThrow();
  });

  it("formats units back", () => {
    expect(fromUnits(125_000_000n)).toBe("12.50");
    expect(fromUnits(1n, 7)).toBe("0.0000001");
    expect(fromUnits(4_999_999n)).toBe("0.50");
    expect(fromUnits(-125_000_000n, 0)).toBe("-13");
  });

  it("shows money in each sibling's currency", () => {
    expect(formatIn(1_000_000_000n, "GBP", 0.79)).toBe("£79.00");
    expect(formatIn(1_000_000_000n, "CAD", 1.38)).toBe("C$138.00");
    expect(formatIn(1_000_000_000n, "NGN", 1530)).toBe("₦153,000");
  });
});
