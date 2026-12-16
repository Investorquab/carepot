import { describe, expect, it } from "vitest";
import type { Rates } from "../src/lib/api";
import { plainError } from "../src/lib/errors";
import { currencyFor, nairaSource, show, toUsdcUnits, usableCurrency } from "../src/lib/money";

const rates: Rates = {
  USD: { perUsd: 1, source: "base", at: 0 },
  GBP: { perUsd: 0.78, source: "reflector", at: 0 },
  NGN: { perUsd: 1397.0317, source: "cbn", at: 0, asOf: "2026-12-14" },
};

describe("money", () => {
  it("picks each member's currency from their city, or dollars", () => {
    expect(currencyFor("London")).toBe("GBP");
    expect(currencyFor(" ibadan ")).toBe("NGN");
    expect(currencyFor("Houston")).toBe("USD");
    expect(usableCurrency("Toronto", rates)).toBe("USD"); // no CAD rate known
    expect(usableCurrency("Lagos", rates)).toBe("NGN");
  });

  it("shows USDC amounts in dollars, pounds and naira", () => {
    expect(show(100_000_000n, "USD", rates)).toBe("$10.00");
    expect(show("100000000", "GBP", rates)).toBe("£7.80");
    expect(show(100_000_000n, "NGN", rates)).toBe("₦13,970");
  });

  it("turns an amount typed in a local currency into USDC units", () => {
    expect(toUsdcUnits(5000, "NGN", rates)).toBe(35_790_169n);
    expect(toUsdcUnits(10, "USD", rates)).toBe(100_000_000n);
    expect(toUsdcUnits(0, "GBP", rates)).toBe(0n);
    expect(toUsdcUnits(10, "CAD", rates)).toBe(0n);
  });

  it("names the source of the naira rate", () => {
    expect(nairaSource(rates)).toContain(
      "Central Bank of Nigeria's official rate, ₦1,397.03 per dollar (14 Dec 2026)",
    );
    expect(nairaSource({ NGN: { perUsd: 1500, source: "display rate", at: 0 } })).toContain("display rate");
    expect(nairaSource({})).toBe("");
  });
});

describe("plainError", () => {
  it("explains contract refusals in plain words", () => {
    expect(plainError(new Error("HostError: Error(Contract, #24)"))).toMatch(/isn't enough in the pot/);
    expect(plainError(new Error("Error(Contract, #27)"))).toMatch(/can't approve your own bill/);
    expect(
      plainError(new Error("NotAllowedError: The operation either timed out or was not allowed")),
    ).toMatch(/passkey/);
    expect(plainError("weird")).toMatch(/nothing was sent/);
  });
});
