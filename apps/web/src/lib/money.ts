import { CURRENCY, type Currency, currencyFor, type PerUsd, showIn } from "@carepot/core";
import type { Rates } from "./api";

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

/**
 * An amount of the pot's money shown in `currency`: "$12.50", "€11.40",
 * "£9.80". Without a rate it falls back to the pot's own money.
 */
export function show(units: string | bigint, currency: Currency, rates: Rates | undefined): string {
  const perUsd: PerUsd = {};
  for (const [code, rate] of Object.entries(rates ?? {})) perUsd[code as Currency] = rate.perUsd;
  return showIn(BigInt(units), potToken.base, currency, perUsd);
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

/**
 * An amount from a link ("5"), as someone who thinks in `currency` would type it.
 * It is in the pot's money, or in naira from a shop's bill.
 */
export function displayAmount(
  text: string | null,
  currency: Currency,
  rates: Rates | undefined,
  from: Currency = potToken.base,
): string {
  const n = Number(text);
  if (!text || !Number.isFinite(n) || n <= 0) return "";
  if (currency === from) return String(n);
  const one = Number(toPotUnits(1, currency, rates));
  const all = Number(toPotUnits(n, from, rates));
  if (!one || !all) return "";
  return (all / one).toFixed(currency === "NGN" ? 0 : 2);
}

/** The member's own currency when a rate for it is known. Somebody just looking sees the pot's own money. */
export function usableCurrency(city: string | undefined, rates: Rates | undefined): Currency {
  const base = potToken.base;
  const want = city ? currencyFor(city) : base;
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

/** A share of the cost, as people say it: 2500 is "25%", 3750 is "37.5%". */
export const percent = (bps: number) => `${Number((bps / 100).toFixed(1))}%`;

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
