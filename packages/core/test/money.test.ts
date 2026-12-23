import { describe, expect, it } from "vitest";
import { currencyFor, formatIn, fromUnits, showIn, toUnits } from "../src/index.js";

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

  it("picks each member's money from their city, or dollars", () => {
    expect(currencyFor("London")).toBe("GBP");
    expect(currencyFor(" ibadan ")).toBe("NGN");
    expect(currencyFor("Houston")).toBe("USD");
    expect(currencyFor(undefined)).toBe("USD");
  });

  it("shows a dollar or a euro pot's money in anyone's, and in its own when a rate is missing", () => {
    const perUsd = { GBP: 0.78, EUR: 0.88 };
    expect(showIn(100_000_000n, "USD", "GBP", perUsd)).toBe("£7.80");
    expect(showIn(100_000_000n, "EUR", "EUR", {})).toBe("€10.00");
    expect(showIn(100_000_000n, "EUR", "USD", perUsd)).toBe("$11.36");
    expect(showIn(100_000_000n, "EUR", "GBP", perUsd)).toBe("£8.86");
    expect(showIn(0n, "USD", "GBP", perUsd)).toBe("£0.00");
    expect(showIn(100_000_000n, "USD", "NGN", perUsd)).toBe("$10.00");
    expect(showIn(100_000_000n, "EUR", "GBP", { GBP: 0.78 })).toBe("€10.00");
  });
});
