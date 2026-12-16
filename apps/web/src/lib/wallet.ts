import { Client } from "@carepot/pot-client";
import type { contract } from "@stellar/stellar-sdk";
import { IndexedDBStorage, SmartAccountKit } from "smart-account-kit";
import { config } from "./config";

/**
 * Each family member signs with a passkey on their own phone (an OpenZeppelin
 * smart account). Fees are paid through the Carepot server's forwarder, so
 * nobody needs XLM.
 */
let kit: SmartAccountKit | null = null;

export function getKit(): SmartAccountKit {
  kit ??= new SmartAccountKit({
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.passphrase,
    accountWasmHash: config.accountWasmHash,
    webauthnVerifierAddress: config.webauthnVerifier,
    relayerUrl: `${config.apiUrl}/relay`,
    storage: new IndexedDBStorage(),
    rpId: window.location.hostname,
    rpName: "Carepot",
  });
  return kit;
}

/** The wallet address of whoever is signed in on this device, or null. */
export async function restore(): Promise<string | null> {
  try {
    const r = await getKit().connectWallet();
    return r?.contractId ?? null;
  } catch {
    return null;
  }
}

export async function createAccount(name: string): Promise<string> {
  const r = await getKit().createWallet("Carepot", name, { autoSubmit: true });
  if (r.submitResult && !r.submitResult.success)
    throw r.submitResult.error ?? new Error("could not create the account");
  return r.contractId;
}

export async function signIn(): Promise<string> {
  const r = await getKit().connectWallet({ prompt: true });
  if (!r) throw new Error("No Carepot passkey found on this device.");
  return r.contractId;
}

export async function signOut(): Promise<void> {
  await getKit().disconnect();
}

export function potClient(potId: string): Client {
  return new Client({ contractId: potId, rpcUrl: config.rpcUrl, networkPassphrase: config.passphrase });
}

export interface Sent<T> {
  hash: string;
  result: T;
}

/**
 * Builds a pot call, asks for the passkey and submits it through the forwarder.
 * Throws with the network's message when anything fails (see plainError).
 */
export async function send<T>(
  build: (pot: Client) => Promise<contract.AssembledTransaction<T>>,
  potId: string,
): Promise<Sent<T>> {
  const tx = await build(potClient(potId));
  const r = await getKit().signAndSubmit(tx);
  if (!r.success) throw r.error ?? new Error("not submitted");
  return { hash: r.hash, result: tx.result };
}

/** Reads (no signature): what a spender can still pay alone right now. */
export async function allowance(potId: string, who: string) {
  return (await potClient(potId).allowance({ who })).result;
}

export async function potBalance(potId: string) {
  return (await potClient(potId).balance()).result;
}
