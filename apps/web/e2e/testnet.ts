// Accounts, test money and pots on Stellar testnet for the end-to-end runs.
// Every key is new, lives in memory and holds test money only.
import { readFileSync } from "node:fs";
import { toUnits } from "@carepot/core";
import { type MemberInput, type Payee, Role } from "@carepot/pot-client";
import { type Asset, Keypair } from "@stellar/stellar-sdk";
import { once, open } from "../../api/src/accounts.js";
import { buyUsdcFor, transfer, USDC, USDC_SAC } from "../../api/src/chain.js";
import { Payers } from "../../api/src/payers.js";
import { callPot, createPot, potClient, putCode } from "../../api/src/pots.js";
import { readReleases, wasmPath } from "../../api/src/releases.js";

const keys = Array.from({ length: 3 }, () => Keypair.random());
const payers = new Payers(
  keys,
  once(async () => {
    await Promise.all(keys.map((k) => open(k)));
  }),
);

/** A new plain Stellar account that can hold `trust`, with some test USDC if asked. */
export async function account(o: { usdc?: string; trust?: Asset[] } = {}): Promise<Keypair> {
  const kp = Keypair.random();
  await open(kp, o.trust ?? [USDC]);
  if (o.usdc) await buyUsdcFor(kp.publicKey(), o.usdc);
  return kp;
}

/** Sends a token (test USDC unless told otherwise) from a plain account to any address. */
export const sendTo = (from: Keypair, to: string, amount: string, token = USDC_SAC) =>
  payers.send(transfer(token, from.publicKey(), to, amount), [from]);

/** Calls a pot as a member with a plain account. */
export const call = (pot: string, who: Keypair, fn: string, args: Record<string, unknown>) =>
  callPot(payers, pot, who, fn, args);

const person =
  (role: Role) =>
  (
    addr: string,
    name: string,
    city: string,
    o: { share?: number; day?: string; month?: string } = {},
  ): MemberInput => ({
    addr,
    name,
    city,
    role,
    weight: o.share ?? (role === Role.Sibling ? 1 : 0),
    day_limit: toUnits(o.day ?? "0"),
    period_limit: toUnits(o.month ?? "0"),
  });
export const sibling = person(Role.Sibling);
export const parent = person(Role.Parent);
export const carer = person(Role.Carer);
export const trusted = (addr: string, name: string, limit = "0"): Payee => ({
  addr,
  name,
  limit: toUnits(limit),
});

/** Makes a pot from the newest release in contracts/releases, with one approval and no reserve. */
export async function makePot(o: {
  members: MemberInput[];
  payees: Payee[];
  token?: string;
  /** How long this family's day and month last, in seconds, for a run that can't wait 30 days. */
  month?: bigint;
}) {
  const release = readReleases().pot[0];
  const file = release && wasmPath(release);
  if (!release || !file) throw new Error("contracts/releases has no pot code");
  await putCode(payers, release.wasm, () => readFileSync(file));
  const made = await createPot(payers, release.wasm, {
    token: o.token ?? USDC_SAC,
    config: {
      name: "Adeyemi family",
      day_secs: o.month ?? 86_400n,
      period_secs: o.month ?? 2_592_000n,
      approvals_needed: 1,
      reserve: 0n,
      emergency_wait: 0n,
    },
    members: o.members,
    payees: o.payees,
  });
  return { ...made, client: potClient(made.pot) };
}
