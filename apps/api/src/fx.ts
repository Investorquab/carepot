import { Account, Contract, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";

/**
 * Display rates: how many units of a currency one US dollar buys.
 * GBP, EUR and CAD come from the Reflector FX oracle on testnet (base USD,
 * 14 decimals). Reflector has no naira feed, so NGN is the Central Bank of
 * Nigeria's official central rate for the US dollar, read from cbn.gov.ng
 * with its date. If that can't be read, an operator-set NGN_PER_USD is used,
 * labelled "display rate".
 * Rates are for showing amounts only; the pot always holds and moves USDC.
 */
export interface Rate {
  perUsd: number;
  source: "base" | "reflector" | "cbn" | "display rate";
  /** Unix seconds of the oracle price, or when the display rate was read. */
  at: number;
  /** For the CBN rate: the date the bank published it (YYYY-MM-DD). */
  asOf?: string;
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
const ORACLE_CURRENCIES = ["GBP", "EUR", "CAD"] as const;
const SIM_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const DECIMALS = 14;

export type PriceReader = (code: string) => Promise<{ price: bigint; timestamp: number } | null>;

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
      .addOperation(contract.call("lastprice", asset))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result) return null;
    const v = scValToNative(sim.result.retval) as { price: bigint; timestamp: bigint } | null;
    return v ? { price: BigInt(v.price), timestamp: Number(v.timestamp) } : null;
  };
}

export class Rates {
  private cache: { at: number; rates: Record<string, Rate> } | null = null;
  private ngn: { at: number; rate: Rate } | null = null;

  constructor(
    private read: PriceReader,
    private ngnPerUsd: number | null,
    private ttlMs = 5 * 60_000,
    private now: () => number = Date.now,
    private readNgn: NgnReader | null = null,
    private ngnTtlMs = 12 * 3600_000,
  ) {}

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
    if (this.ngn) return this.ngn.rate;
    if (this.ngnPerUsd && this.ngnPerUsd > 0)
      return { perUsd: this.ngnPerUsd, source: "display rate", at: Math.floor(this.now() / 1000) };
    return null;
  }

  async get(): Promise<Record<string, Rate>> {
    if (this.cache && this.now() - this.cache.at < this.ttlMs) return this.cache.rates;
    const rates: Record<string, Rate> = {
      USD: { perUsd: 1, source: "base", at: Math.floor(this.now() / 1000) },
    };
    const results = await Promise.allSettled(ORACLE_CURRENCIES.map((c) => this.read(c)));
    results.forEach((r, i) => {
      const code = ORACLE_CURRENCIES[i] as string;
      if (r.status === "fulfilled" && r.value && r.value.price > 0n) {
        // price = USD per one unit of the currency, with 14 decimals
        rates[code] = {
          perUsd: 10 ** DECIMALS / Number(r.value.price),
          source: "reflector",
          at: r.value.timestamp,
        };
      } else if (this.cache?.rates[code]) {
        rates[code] = this.cache.rates[code];
      }
    });
    const ngn = await this.naira();
    if (ngn) rates.NGN = ngn;
    this.cache = { at: this.now(), rates };
    return rates;
  }
}
