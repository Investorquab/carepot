import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Client } from "@carepot/pot-client";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { ChannelsClient } from "@openzeppelin/relayer-plugin-channels";
import type { Context } from "hono";
import { type BillView, createApp } from "./app.js";
import { server, TESTNET } from "./chain.js";
import { Store } from "./db.js";
import { Limiter } from "./forwarder.js";
import { cbnReader, Rates, reflectorReader } from "./fx.js";
import { pollOnce, registerPot, rpcChain } from "./indexer.js";

/** Settings, all from the environment. Secrets (the Channels key) are never logged. */
export function readConfig(env = process.env) {
  const list = (v: string | undefined) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    port: Number(env.PORT ?? 8787),
    dbPath: env.DB_PATH ?? "data/carepot.sqlite",
    channelsUrl: env.CHANNELS_URL ?? "https://channels.openzeppelin.com/testnet",
    channelsKey: env.CHANNELS_API_KEY ?? "",
    accountWasmHash:
      env.ACCOUNT_WASM_HASH ?? "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
    potWasmHashes: list(env.POT_WASM_HASHES),
    ngnPerUsd: env.NGN_PER_USD ? Number(env.NGN_PER_USD) : null,
    /** Read the naira rate from the Central Bank of Nigeria (set CBN_RATES=0 to turn off). */
    cbnRates: env.CBN_RATES !== "0",
    allowedOrigins: list(env.ALLOWED_ORIGINS ?? "http://localhost:5173"),
    trustProxy: env.TRUST_PROXY === "1",
    pollMs: Number(env.POLL_MS ?? 5000),
    maxPots: Number(env.MAX_POTS ?? 50),
    seedPots: list(env.SEED_POTS),
  };
}

export type Config = ReturnType<typeof readConfig>;

function readBills(pot: string, fromId: bigint, limit: number): Promise<BillView[]> {
  const client = new Client({
    contractId: pot,
    rpcUrl: TESTNET.rpcUrl,
    networkPassphrase: TESTNET.passphrase,
  });
  return client.bills({ from_id: fromId, limit }).then((r) =>
    r.result.map((b) => ({
      id: b.id.toString(),
      requester: b.requester,
      to: b.to,
      amount: b.amount.toString(),
      category: b.category,
      note: b.note,
      receipt: b.receipt ? Buffer.from(b.receipt).toString("hex") : null,
      status: b.status,
      reason: b.reason,
      approvals: b.approvals,
      createdAt: Number(b.created_at),
      settledAt: Number(b.settled_at),
    })),
  );
}

export async function start(cfg: Config) {
  if (cfg.dbPath !== ":memory:") mkdirSync(dirname(cfg.dbPath), { recursive: true });
  const store = new Store(cfg.dbPath);
  const chain = rpcChain(server, TESTNET.rpcUrl, TESTNET.passphrase);
  if (!cfg.channelsKey) throw new Error("CHANNELS_API_KEY is not set");
  const channels = new ChannelsClient({ baseUrl: cfg.channelsUrl, apiKey: cfg.channelsKey });

  const ipOf = (c: Context) => {
    if (cfg.trustProxy) {
      const fwd = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
      if (fwd) return fwd;
    }
    return getConnInfo(c).remote.address ?? "unknown";
  };

  const app = createApp({
    store,
    chain,
    rates: new Rates(
      reflectorReader(server, TESTNET.passphrase),
      cfg.ngnPerUsd,
      5 * 60_000,
      Date.now,
      cfg.cbnRates ? cbnReader() : null,
    ),
    bills: readBills,
    submit: async (func, auth) => {
      const r = await channels.submitSorobanTransaction({ func, auth });
      return {
        hash: r.hash ?? undefined,
        status: r.status ?? undefined,
        transactionId: r.transactionId ?? undefined,
      };
    },
    accountWasmHash: cfg.accountWasmHash,
    potWasmHashes: cfg.potWasmHashes,
    relayLimiter: new Limiter(20, 2000),
    writeLimiter: new Limiter(5, 200),
    maxPots: cfg.maxPots,
    allowedOrigins: cfg.allowedOrigins,
    ipOf,
    now: Date.now,
  });

  // Pots to index from the start, as "id" or "id:fromLedger" (the demo family).
  for (const entry of cfg.seedPots) {
    const [id, from] = entry.split(":");
    if (!id || store.pot(id)) continue;
    try {
      await registerPot(store, chain, id, cfg.potWasmHashes, from ? Number(from) : undefined);
      console.log(`[api] indexing pot ${id}`);
    } catch (e) {
      console.error(`[api] could not add pot ${id}:`, (e as Error).message);
    }
  }

  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      try {
        const n = await pollOnce(store, chain);
        if (n) console.log(`[indexer] ${n} new events`);
      } catch (e) {
        console.error("[indexer]", (e as Error).message);
      }
      await new Promise((r) => setTimeout(r, cfg.pollMs));
    }
  };
  void loop();

  const http = serve({ fetch: app.fetch, port: cfg.port });
  console.log(`[api] listening on ${cfg.port}`);
  return {
    store,
    app,
    stop: () => {
      stopped = true;
      http.close();
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await start(readConfig());
}
