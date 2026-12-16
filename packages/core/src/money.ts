/** Stellar assets (USDC included) use 7 decimals. */
export const DECIMALS = 7;
const SCALE = 10n ** BigInt(DECIMALS);

/** "12.5" -> 125000000n. Rejects more than 7 decimals, signs, and junk. */
export function toUnits(text: string): bigint {
  const t = text.trim().replace(/,/g, "");
  const m = /^(\d+)(?:\.(\d{0,7}))?$/.exec(t);
  if (!m) throw new Error(`not an amount: ${text}`);
  const whole = BigInt(m[1] ?? "0");
  const frac = BigInt((m[2] ?? "").padEnd(DECIMALS, "0"));
  return whole * SCALE + frac;
}

/** 125000000n -> "12.50" (2 decimals by default, rounded half up). */
export function fromUnits(units: bigint, decimals = 2): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const step = 10n ** BigInt(DECIMALS - decimals);
  const rounded = (abs + step / 2n) / step;
  const s = rounded.toString().padStart(decimals + 1, "0");
  const out = decimals === 0 ? s : `${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
  return neg ? `-${out}` : out;
}

export type Currency = "USD" | "GBP" | "CAD" | "EUR" | "NGN";

export const CURRENCY: Record<Currency, { symbol: string; label: string }> = {
  USD: { symbol: "$", label: "US dollars" },
  GBP: { symbol: "£", label: "pounds" },
  CAD: { symbol: "C$", label: "Canadian dollars" },
  EUR: { symbol: "€", label: "euros" },
  NGN: { symbol: "₦", label: "naira" },
};

/**
 * Formats a USDC amount in another currency. `perUsd` is units of that
 * currency per 1 USD (e.g. 0.79 for GBP). Naira gets no decimals.
 */
export function formatIn(units: bigint, currency: Currency, perUsd: number): string {
  const usd = Number(units) / Number(SCALE);
  const value = usd * perUsd;
  const digits = currency === "NGN" ? 0 : 2;
  const n = value.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${CURRENCY[currency].symbol}${n}`;
}
