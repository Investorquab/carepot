import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { buyUsdcFor, classic, friendbot, horizon, retry, USDC } from "./chain.js";
import { WHO, type Who } from "./families.js";

/**
 * The server's own testnet accounts: the ones that pay fees, the people of the
 * demo families and the test anchor. They are made on the first start, funded
 * by Friendbot, and kept next to the database (readable by the server only).
 * They hold test money and nothing else.
 */
export interface OwnKeys {
  payers: Keypair[];
  people: Record<Who, Keypair>;
  taxi: Keypair;
  anchor: Keypair;
}

const PAYERS = 6;

/** Reads the keys in `dir`, making the ones that are missing. With no directory they last until the server stops. */
export function ownKeys(dir: string | null): OwnKeys {
  const anchor = keyFile(dir, "anchor-key.json", () => ({ secret: Keypair.random().secret() }));
  const own = keyFile(dir, "testnet-keys.json", () => ({
    payers: Array.from({ length: PAYERS }, () => Keypair.random().secret()),
    people: Object.fromEntries(WHO.map((w) => [w, Keypair.random().secret()])) as Record<Who, string>,
    taxi: Keypair.random().secret(),
  }));
  return {
    payers: own.payers.map((s) => Keypair.fromSecret(s)),
    people: Object.fromEntries(WHO.map((w) => [w, Keypair.fromSecret(own.people[w])])) as Record<
      Who,
      Keypair
    >,
    taxi: Keypair.fromSecret(own.taxi),
    anchor: Keypair.fromSecret(anchor.secret),
  };
}

function keyFile<T>(dir: string | null, name: string, make: () => T): T {
  if (!dir) return make();
  const file = join(dir, name);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as T;
  const made = make();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(made, null, 2)}\n`, { mode: 0o600 });
  return made;
}

/** Makes sure an account exists on testnet and can hold these assets. Safe to repeat. */
export async function open(kp: Keypair, trust: Asset[] = []): Promise<void> {
  const load = () => horizon.loadAccount(kp.publicKey());
  const found = await retry(load).catch((e: { response?: { status?: number } }) => {
    if (e.response?.status === 404) return null;
    throw e;
  });
  if (!found) await friendbot(kp.publicKey());
  const has = (a: Asset) =>
    found?.balances.some((b) => "asset_code" in b && b.asset_code === a.code && b.asset_issuer === a.issuer);
  const missing = trust.filter((a) => !has(a));
  if (missing.length)
    await classic(
      kp,
      missing.map((asset) => Operation.changeTrust({ asset })),
    );
}

export async function usdcOf(addr: string): Promise<number> {
  const a = await retry(() => horizon.loadAccount(addr));
  const b = a.balances.find(
    (x) => "asset_code" in x && x.asset_code === USDC.code && x.asset_issuer === USDC.issuer,
  );
  return Number(b?.balance ?? 0);
}

/** Buys more test USDC for an account that has less than `least`. */
export async function topUp(addr: string, least: number, buy: string): Promise<void> {
  if ((await usdcOf(addr)) < least) await buyUsdcFor(addr, buy);
}

/** Runs `fn` once, however many ask; if it fails, the next one to ask tries again. */
export function once(fn: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  return () => {
    running ??= fn().catch((e) => {
      running = null;
      throw e;
    });
    return running;
  };
}
