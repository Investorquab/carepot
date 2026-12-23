import { CURRENCY, type Currency, formatIn } from "@carepot/core";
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

/**
 * What a pot holds: Circle's USDC (dollars) or EURC (euros). The contract works
 * with either; the family picks one when the pot is made.
 */
export const POT_TOKENS: Record<string, { code: "USDC" | "EURC"; base: "USD" | "EUR"; name: string }> = {
  CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA: { code: "USDC", base: "USD", name: "US dollars" },
  CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ: { code: "EURC", base: "EUR", name: "euros" },
};

let potToken =
  POT_TOKENS.CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA as (typeof POT_TOKENS)[string];
/** Set by usePot: the pot on screen and the money it holds. */
export function setPotToken(token: string | undefined): void {
  potToken =
    (token && POT_TOKENS[token]) ||
    (POT_TOKENS.CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA as typeof potToken);
}
/** The pot's own money: "USD" for a USDC pot, "EUR" for a EURC pot. */
export const potCurrency = (): Currency => potToken.base;
/** "USDC" or "EURC". */
export const potCode = (): string => potToken.code;
export const potMoneyName = (): string => potToken.name;

/** Pot units (USDC or EURC) as US dollars, or null without a euro rate. */
function asUsd(u: bigint, rates: Rates | undefined): bigint | null {
  if (potToken.base === "USD") return u;
  const eur = rates?.EUR?.perUsd;
  return eur ? BigInt(Math.round(Number(u) / eur)) : null;
}

/**
 * An amount of the pot's money shown in `currency`: "$12.50", "€11.40",
 * "£9.80". Without a rate it falls back to the pot's own money.
 */
export function show(units: string | bigint, currency: Currency, rates: Rates | undefined): string {
  const u = BigInt(units);
  if (currency === potToken.base) return formatIn(u, currency, 1);
  const usdUnits = asUsd(u, rates);
  if (usdUnits === null) return formatIn(u, potToken.base, 1);
  if (currency === "USD") return formatIn(usdUnits, "USD", 1);
  const rate = rates?.[currency];
  if (!rate) return formatIn(u, potToken.base, 1);
  return formatIn(usdUnits, currency, rate.perUsd);
}

export const usd = (units: string | bigint) => show(units, "USD", undefined);

/** Amount typed in `currency` → units of the pot's money, using the display rate. */
export function toPotUnits(amount: number, currency: Currency, rates: Rates | undefined): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n;
  if (currency === potToken.base) return BigInt(Math.round(amount * 1e7));
  const perUsd = currency === "USD" ? 1 : (rates?.[currency]?.perUsd ?? 0);
  if (!perUsd) return 0n;
  const dollars = amount / perUsd;
  const eur = rates?.EUR?.perUsd ?? 0;
  if (potToken.base === "EUR" && !eur) return 0n;
  const inPot = potToken.base === "USD" ? dollars : dollars * eur;
  return BigInt(Math.round(inPot * 1e7));
}

/** An amount of dollars or euros from a link ("5"), as someone who thinks in `currency` would type it. */
export function displayAmount(text: string | null, currency: Currency, rates: Rates | undefined): string {
  const n = Number(text);
  if (!text || !Number.isFinite(n) || n <= 0) return "";
  if (currency === potToken.base) return String(n);
  const perPot = Number(toPotUnits(1, currency, rates)) / 1e7;
  if (!perPot) return "";
  return (n / perPot).toFixed(currency === "NGN" ? 0 : 2);
}

/** The member's own currency when a rate for it is known, else US dollars. */
export function usableCurrency(city: string | undefined, rates: Rates | undefined): Currency {
  const want = currencyFor(city);
  const base = potToken.base;
  if (want === base) return want;
  // Showing anything but the pot's own money needs a rate; a euro pot also needs the euro rate.
  const bridge = base === "USD" || Boolean(rates?.EUR);
  if (want === "USD") return bridge ? want : base;
  return rates?.[want] && bridge ? want : base;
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
    return `Naira at the Central Bank of Nigeria's official rate, ${rate} (${d}). The pot holds ${potToken.name} (${potToken.code}).`;
  }
  return `Naira at a display rate of ${rate}. The pot holds ${potToken.name} (${potToken.code}).`;
}

/** Where an oracle rate comes from, in words. */
function oracleLine(code: "GBP" | "EUR" | "CAD", rates: Rates | undefined): string {
  const r = rates?.[code];
  if (r?.source !== "reflector") return "";
  const market = r.checks?.some((c) => c.includes("EURC")) ? " and the EURC market" : "";
  const usdPer = (1 / r.perUsd).toLocaleString("en-GB", { maximumFractionDigits: 4 });
  return `${CURRENCY[code].symbol}1 is $${usdPer}, from the Reflector price oracle on Stellar, checked against its last 30 minutes${market}.`;
}

/**
 * Where the rate behind an amount comes from, for someone who thinks in
 * `currency`. Empty when no rate is involved (they use the pot's own money).
 */
export function rateSource(currency: Currency, rates: Rates | undefined): string {
  if (currency === potToken.base) return "";
  const parts: string[] = [];
  if (potToken.base === "EUR") parts.push(oracleLine("EUR", rates));
  if (currency === "GBP" || currency === "CAD" || currency === "EUR") parts.push(oracleLine(currency, rates));
  if (currency === "NGN") parts.push(nairaSource(rates));
  const said = parts.filter(Boolean);
  if (!said.length) return "";
  if (said.some((p) => p.includes("Reflector")))
    said.push("A price that is late, or checks more than 2% apart, is not used.");
  return said.join(" ");
}
