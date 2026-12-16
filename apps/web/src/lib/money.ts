import { type Currency, formatIn, fromUnits } from "@carepot/core";
import type { Rates } from "./api";

/** The currency each family member thinks in, from their city. Unknown cities use US dollars. */
const CITY_CURRENCY: Record<string, Currency> = {
  london: "GBP",
  manchester: "GBP",
  birmingham: "GBP",
  toronto: "CAD",
  calgary: "CAD",
  montreal: "CAD",
  dublin: "EUR",
  berlin: "EUR",
  paris: "EUR",
  lagos: "NGN",
  ibadan: "NGN",
  abuja: "NGN",
  "port harcourt": "NGN",
  enugu: "NGN",
};

export function currencyFor(city: string | undefined): Currency {
  return CITY_CURRENCY[(city ?? "").trim().toLowerCase()] ?? "USD";
}

/** "$12.50" in USDC, or the same amount in another currency when a rate is known. */
export function show(units: string | bigint, currency: Currency, rates: Rates | undefined): string {
  const u = BigInt(units);
  const rate = rates?.[currency];
  if (currency === "USD" || !rate)
    return `$${Number(fromUnits(u)).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
  return formatIn(u, currency, rate.perUsd);
}

export const usd = (units: string | bigint) => show(units, "USD", undefined);

/** Amount typed in `currency` → USDC units, using the display rate. */
export function toUsdcUnits(amount: number, currency: Currency, rates: Rates | undefined): bigint {
  const perUsd = currency === "USD" ? 1 : (rates?.[currency]?.perUsd ?? 0);
  if (!perUsd || !Number.isFinite(amount) || amount <= 0) return 0n;
  return BigInt(Math.round((amount / perUsd) * 1e7));
}

/** The member's own currency when a rate for it is known, else US dollars. */
export function usableCurrency(city: string | undefined, rates: Rates | undefined): Currency {
  const want = currencyFor(city);
  return want === "USD" || rates?.[want] ? want : "USD";
}

/** Where the naira figure comes from, in words: shown wherever naira is shown. */
export function nairaSource(rates: Rates | undefined): string {
  const n = rates?.NGN;
  if (!n) return "";
  const rate = `₦${n.perUsd.toLocaleString("en-GB", { maximumFractionDigits: 2 })} per dollar`;
  if (n.source === "cbn" && n.asOf) {
    const d = new Date(`${n.asOf}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    return `Naira at the Central Bank of Nigeria's official rate, ${rate} (${d}). The pot holds US dollars (USDC).`;
  }
  return `Naira at a display rate of ${rate}. The pot holds US dollars (USDC).`;
}
