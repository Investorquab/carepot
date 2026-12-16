import { describe, expect, it } from "vitest";
import type { Rates } from "../src/lib/api";
import { plainError } from "../src/lib/errors";
import {
  currencyFor,
  nairaSource,
  potCode,
  potCurrency,
  rateSource,
  setPotToken,
  show,
  toPotUnits,
  usableCurrency,
} from "../src/lib/money";

const EURC = "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ";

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
    expect(toPotUnits(5000, "NGN", rates)).toBe(35_790_169n);
    expect(toPotUnits(10, "USD", rates)).toBe(100_000_000n);
    expect(toPotUnits(0, "GBP", rates)).toBe(0n);
    expect(toPotUnits(10, "CAD", rates)).toBe(0n);
  });

  it("names the source of the naira rate", () => {
    expect(nairaSource(rates)).toContain(
      "Central Bank of Nigeria's official rate, ₦1,397.03 per dollar (14 Dec 2026)",
    );
    expect(nairaSource({ NGN: { perUsd: 1500, source: "display rate", at: 0 } })).toContain("display rate");
    expect(nairaSource({})).toBe("");
  });
});

describe("rate sources", () => {
  const guarded: Rates = {
    ...rates,
    GBP: { perUsd: 0.78, source: "reflector", at: 0, checks: ["a", "b"] },
    EUR: {
      perUsd: 0.8,
      source: "reflector",
      at: 0,
      checks: ["a", "b", "Reflector exchange oracle, EURC/USDC"],
    },
  };
  it("says where each rate comes from, and nothing for the pot's own money", () => {
    expect(rateSource("USD", guarded)).toBe("");
    expect(rateSource("GBP", guarded)).toBe(
      "£1 is $1.2821, from the Reflector price oracle on Stellar, checked against its last 30 minutes. A price that is late, or checks more than 2% apart, is not used.",
    );
    expect(rateSource("NGN", guarded)).toContain("Central Bank of Nigeria");
    setPotToken(EURC);
    try {
      expect(rateSource("EUR", guarded)).toBe("");
      expect(rateSource("USD", guarded)).toContain(
        "€1 is $1.25, from the Reflector price oracle on Stellar, checked against its last 30 minutes and the EURC market.",
      );
    } finally {
      setPotToken(undefined);
    }
  });
});

describe("a EURC pot", () => {
  const withEur: Rates = { ...rates, EUR: { perUsd: 0.8, source: "reflector", at: 0 } };
  it("holds euros and shows them first", () => {
    setPotToken(EURC);
    try {
      expect(potCode()).toBe("EURC");
      expect(potCurrency()).toBe("EUR");
      expect(show(100_000_000n, "EUR", undefined)).toBe("€10.00");
      expect(show(80_000_000n, "USD", withEur)).toBe("$10.00");
      expect(show(80_000_000n, "GBP", withEur)).toBe("£7.80");
      expect(show(80_000_000n, "USD", rates)).toBe("€8.00"); // no euro rate: stays in euros
      expect(toPotUnits(10, "EUR", undefined)).toBe(100_000_000n);
      expect(toPotUnits(10, "USD", withEur)).toBe(80_000_000n);
      expect(toPotUnits(10, "USD", rates)).toBe(0n);
      expect(usableCurrency("Houston", rates)).toBe("EUR");
      expect(usableCurrency("Houston", withEur)).toBe("USD");
      expect(usableCurrency("Paris", undefined)).toBe("EUR");
      expect(nairaSource(withEur)).toContain("The pot holds euros (EURC)");
    } finally {
      setPotToken(undefined);
    }
    expect(potCode()).toBe("USDC");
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
