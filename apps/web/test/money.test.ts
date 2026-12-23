import { describe, expect, it } from "vitest";
import type { Rates } from "../src/lib/api";
import {
  displayAmount,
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
  it("uses each member's currency when its rate is known, or dollars", () => {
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

  it("shows a shop's bill in naira as the payer would type it", () => {
    expect(displayAmount("8000", "NGN", rates, "NGN")).toBe("8000");
    expect(displayAmount("8000", "GBP", rates, "NGN")).toBe("4.47");
    expect(displayAmount("8000", "USD", rates, "NGN")).toBe("5.73");
    // Without a rate there is nothing safe to fill in.
    expect(displayAmount("8000", "USD", {}, "NGN")).toBe("");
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

describe("an amount in a link", () => {
  it("is filled in as the person reading it would type it", () => {
    expect(displayAmount("5", "NGN", rates)).toBe("6985");
    expect(displayAmount("12.5", "GBP", rates)).toBe("9.75");
    expect(displayAmount("12.5", "USD", rates)).toBe("12.5");
    // Typing it back gives the same money, to within a naira.
    expect(Number(toPotUnits(6985, "NGN", rates)) / 1e7).toBeCloseTo(5, 3);
  });

  it("is left empty without a rate, or when it isn't an amount", () => {
    expect(displayAmount("5", "CAD", rates)).toBe("");
    for (const t of [null, "", "0", "-3", "five", "1e999"]) expect(displayAmount(t, "USD", rates)).toBe("");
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
      expect(usableCurrency(undefined, withEur)).toBe("EUR"); // somebody who isn't in the family
      expect(usableCurrency("Paris", undefined)).toBe("EUR");
      expect(nairaSource(withEur)).toContain("The pot holds euros (EURC)");
    } finally {
      setPotToken(undefined);
    }
    expect(potCode()).toBe("USDC");
  });
});
