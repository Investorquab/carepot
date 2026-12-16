import { Account, Contract, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";

/**
 * Display rates: how many units of a currency one US dollar buys.
 * GBP, EUR and CAD come from the Reflector FX oracle on testnet (base USD,
 * 14 decimals). Reflector has no naira feed, so NGN is a display rate set by
 * whoever runs the server (NGN_PER_USD), and the app labels it as such.
 * Rates are for showing amounts only; the pot always holds and moves USDC.
 */
export interface Rate {
  perUsd: number;
  source: "base" | "reflector" | "display rate";
  /** Unix seconds of the oracle price, or when the display rate was read. */
  at: number;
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

  constructor(
    private read: PriceReader,
    private ngnPerUsd: number | null,
    private ttlMs = 5 * 60_000,
    private now: () => number = Date.now,
  ) {}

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
    if (this.ngnPerUsd && this.ngnPerUsd > 0)
      rates.NGN = { perUsd: this.ngnPerUsd, source: "display rate", at: Math.floor(this.now() / 1000) };
    this.cache = { at: this.now(), rates };
    return rates;
  }
}
