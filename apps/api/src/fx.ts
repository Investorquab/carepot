import { Account, Contract, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";

/**
 * Display rates: how many units of a currency one US dollar buys.
 * GBP, EUR and CAD come from the Reflector FX oracle on testnet (base USD,
 * 14 decimals). Reflector has no naira feed, so NGN is the Central Bank of
 * Nigeria's official central rate for the US dollar, read from cbn.gov.ng
 * with its date. If that can't be read, an operator-set NGN_PER_USD is used,
 * labelled "display rate".
 * Rates are for showing amounts and turning a typed amount into pot units;
 * the pot always holds and moves USDC or EURC.
 *
 * Price guard: an oracle rate is served only when every fresh check agrees.
 * The checks are the oracle's latest price, the median of its last 30 minutes,
 * and for the euro the EURC/USDC market price from Reflector's exchange
 * oracle. A price more than 15 minutes old is not a check. The rate is the
 * median of the checks; if any check is more than 2% from it, or none is
 * fresh, the currency is left out and the app shows the pot's own money.
 */
export interface Rate {
  perUsd: number;
  source: "base" | "reflector" | "cbn" | "display rate";
  /** Unix seconds of the oracle price, or when the display rate was read. */
  at: number;
  /** For the CBN rate: the date the bank published it (YYYY-MM-DD). */
  asOf?: string;
  /** For oracle rates: the checks that agreed, in words. */
  checks?: string[];
}

export type NgnReader = () => Promise<{ perUsd: number; date: string } | null>;

export const CBN_RATES_URL = "https://www.cbn.gov.ng/api/GetAllExchangeRates";

/** The CBN's latest central rate for the US dollar (naira per dollar). */
export function cbnReader(fetcher: typeof fetch = fetch, url = CBN_RATES_URL): NgnReader {
  return async () => {
    const r = await fetcher(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) return null;
    return latestUsd((await r.json()) as unknown);
  };
}

export function latestUsd(rows: unknown): { perUsd: number; date: string } | null {
  if (!Array.isArray(rows)) return null;
  let best: { perUsd: number; date: string } | null = null;
  for (const row of rows as Record<string, unknown>[]) {
    if (
      String(row.currency ?? "")
        .trim()
        .toUpperCase() !== "US DOLLAR"
    )
      continue;
    const date = String(row.ratedate ?? "");
    const perUsd = Number(row.centralrate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(perUsd > 0)) continue;
    if (!best || date > best.date) best = { perUsd, date };
  }
  return best;
}

export const REFLECTOR_FX_TESTNET = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
/** Reflector's exchange-price oracle on testnet: has EURC and USDC in US dollars. */
export const REFLECTOR_CEX_TESTNET = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const ORACLE_CURRENCIES = ["GBP", "EUR", "CAD"] as const;
const SIM_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const DECIMALS = 14;
/** Oldest price the guard accepts: three oracle rounds of five minutes. */
export const MAX_AGE_S = 15 * 60;
/** Most a check may differ from the median before the rate is withheld. */
export const MAX_SPREAD = 0.02;
const HISTORY = 6;
export const MAX_CBN_AGE_S = 10 * 86_400;

/** One oracle price: US dollars per unit, with 14 decimals. */
export interface Quote {
  price: bigint;
  timestamp: number;
}
/** An oracle's recent prices for a symbol, newest first (null if it has none). */
export type PriceReader = (code: string) => Promise<Quote[] | null>;

export function reflectorReader(
  server: rpc.Server,
  passphrase: string,
  oracle = REFLECTOR_FX_TESTNET,
): PriceReader {
  const contract = new Contract(oracle);
  return async (code) => {
    const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(code)]);
    const tx = new TransactionBuilder(new Account(SIM_SOURCE, "0"), {
      fee: "100",
      networkPassphrase: passphrase,
    })
      .addOperation(contract.call("prices", asset, xdr.ScVal.scvU32(HISTORY)))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result) return null;
    const v = scValToNative(sim.result.retval) as { price: bigint; timestamp: bigint }[] | null;
    return v?.length ? v.map((q) => ({ price: BigInt(q.price), timestamp: Number(q.timestamp) })) : null;
  };
}

const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? (a[m] as number) : ((a[m - 1] as number) + (a[m] as number)) / 2;
};
const usd = (q: Quote) => Number(q.price) / 10 ** DECIMALS;

/**
 * The guarded rate for one currency, or why it is withheld.
 * `fx` is the FX oracle's history for it; `market` (euro only) the exchange
 * oracle's EURC and USDC histories, whose ratio is a second view of the euro.
 */
export function guardRate(
  fx: Quote[] | null,
  market: { coin: Quote[] | null; usdc: Quote[] | null } | null,
  nowS: number,
): { rate: Rate } | { refused: string } {
  const fresh = (q: Quote | undefined): q is Quote => !!q && q.price > 0n && nowS - q.timestamp <= MAX_AGE_S;
  const checks: { what: string; value: number; at: number }[] = [];
  const latest = fx?.[0];
  if (!fresh(latest)) return { refused: latest ? "stale" : "no price" };
  checks.push({ what: "Reflector FX oracle, latest", value: usd(latest), at: latest.timestamp });
  const recent = (fx ?? []).filter((q) => q.price > 0n && nowS - q.timestamp <= 2 * MAX_AGE_S);
  if (recent.length >= 3)
    checks.push({ what: "its median over 30 minutes", value: median(recent.map(usd)), at: latest.timestamp });
  const coin = market?.coin?.[0];
  const dollar = market?.usdc?.[0];
  if (fresh(coin) && fresh(dollar))
    checks.push({
      what: "Reflector exchange oracle, EURC/USDC",
      value: usd(coin) / usd(dollar),
      at: Math.min(coin.timestamp, dollar.timestamp),
    });
  const mid = median(checks.map((c) => c.value));
  const off = checks.find((c) => Math.abs(c.value - mid) / mid > MAX_SPREAD);
  if (off) return { refused: `${off.what} is ${((Math.abs(off.value - mid) / mid) * 100).toFixed(1)}% off` };
  return {
    rate: {
      perUsd: 1 / mid,
      source: "reflector",
      at: latest.timestamp,
      checks: checks.map((c) => c.what),
    },
  };
}

/** How soon to ask again when a rate is missing. */
const RETRY_MS = 20_000;

export class Rates {
  private cache: { at: number; rates: Record<string, Rate>; keep: number } | null = null;
  private reading: Promise<Record<string, Rate>> | null = null;
  private ngn: { at: number; rate: Rate } | null = null;

  constructor(
    private read: PriceReader,
    private ngnPerUsd: number | null,
    private ttlMs = 5 * 60_000,
    private now: () => number = Date.now,
    private readNgn: NgnReader | null = null,
    private ngnTtlMs = 12 * 3600_000,
    private market: PriceReader | null = null,
    private log: (msg: string) => void = () => {},
  ) {}

  /** Why each oracle currency was last withheld, if it was. */
  withheld: Record<string, string> = {};

  private async naira(): Promise<Rate | null> {
    if (this.readNgn && (!this.ngn || this.now() - this.ngn.at >= this.ngnTtlMs)) {
      try {
        const v = await this.readNgn();
        if (v)
          this.ngn = {
            at: this.now(),
            rate: {
              perUsd: v.perUsd,
              source: "cbn",
              at: Math.floor(Date.parse(v.date) / 1000),
              asOf: v.date,
            },
          };
      } catch {
        // keep the last CBN rate if we had one
      }
    }
    // The CBN publishes on working days; a rate more than ten days old is not used.
    if (this.ngn && this.now() / 1000 - this.ngn.rate.at <= MAX_CBN_AGE_S) return this.ngn.rate;
    if (this.ngnPerUsd && this.ngnPerUsd > 0)
      return { perUsd: this.ngnPerUsd, source: "display rate", at: Math.floor(this.now() / 1000) };
    return null;
  }

  /** The rates we have, read again when they are old. People who ask at the same moment share one reading. */
  async get(): Promise<Record<string, Rate>> {
    if (this.cache && this.now() - this.cache.at < this.cache.keep) return this.cache.rates;
    this.reading ??= this.readAll().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async readAll(): Promise<Record<string, Rate>> {
    const rates: Record<string, Rate> = {
      USD: { perUsd: 1, source: "base", at: Math.floor(this.now() / 1000) },
    };
    const read = (r: PriceReader | null, code: string) =>
      r ? r(code).catch(() => null) : Promise.resolve(null);
    const [fx, coin, usdc] = await Promise.all([
      Promise.all(ORACLE_CURRENCIES.map((c) => read(this.read, c))),
      read(this.market, "EURC"),
      read(this.market, "USDC"),
    ]);
    const nowS = Math.floor(this.now() / 1000);
    this.withheld = {};
    ORACLE_CURRENCIES.forEach((code, i) => {
      const g = guardRate(fx[i] ?? null, code === "EUR" ? { coin, usdc } : null, nowS);
      if ("rate" in g) {
        rates[code] = g.rate;
        return;
      }
      // Keep the last guarded rate while it is still fresh; otherwise leave the currency out.
      const last = this.cache?.rates[code];
      if (last && nowS - last.at <= MAX_AGE_S) rates[code] = last;
      else {
        this.withheld[code] = g.refused;
        this.log(`price guard: ${code} withheld (${g.refused})`);
      }
    });
    const ngn = await this.naira();
    if (ngn) rates.NGN = ngn;
    // A currency that couldn't be read just now is asked for again soon, not in five minutes.
    const missing = Object.keys(this.withheld).length > 0 || (!ngn && !!this.readNgn);
    this.cache = { at: this.now(), rates, keep: missing ? Math.min(RETRY_MS, this.ttlMs) : this.ttlMs };
    return rates;
  }
}
