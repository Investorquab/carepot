import { Client } from "@carepot/pot-client";
import type { contract } from "@stellar/stellar-sdk";
import { IndexedDBStorage, SmartAccountKit } from "smart-account-kit";
import { config } from "./config";
import { type DemoBody, demoAct } from "./demo";

/**
 * Each family member signs with a passkey on their own phone (an OpenZeppelin
 * smart account). Fees are paid through the Carepot server's forwarder, so
 * nobody needs XLM.
 */
let kit: SmartAccountKit | null = null;
/** Where the kit keeps this phone's passkeys (also used to set up a recovered phone). */
export const walletStorage = new IndexedDBStorage();

export function getKit(): SmartAccountKit {
  kit ??= new SmartAccountKit({
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.passphrase,
    accountWasmHash: config.accountWasmHash,
    webauthnVerifierAddress: config.webauthnVerifier,
    relayerUrl: `${config.apiUrl}/relay`,
    storage: walletStorage,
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

/** Set by the session while a demo member is chosen in this tab. */
let demoActor: { pot: string; as: string } | null = null;
export const setDemoActor = (v: { pot: string; as: string } | null) => {
  demoActor = v;
};

/**
 * Builds a pot call, asks for the passkey and submits it through the forwarder.
 * In demo mode (on the demo pot) the server signs as the chosen demo member instead.
 * Throws with the network's message when anything fails (see plainError).
 */
export async function send<T>(
  build: (pot: Client) => Promise<contract.AssembledTransaction<T>>,
  potId: string,
  demo?: DemoBody,
): Promise<Sent<T>> {
  if (demoActor && demoActor.pot === potId) {
    if (!demo) throw new Error("This can't be done in the demo.");
    const r = await demoAct(demoActor.as, demo);
    const value = r.value
      ? potClient(potId).spec.funcResToNative(
          demo.method,
          r.value as Parameters<Client["spec"]["funcResToNative"]>[1],
        )
      : undefined;
    return { hash: r.hash, result: value as T };
  }
  const tx = await build(potClient(potId));
  const r = await getKit().signAndSubmit(tx);
  if (!r.success) throw r.error ?? new Error("not submitted");
  return { hash: r.hash, result: tx.result };
}

/** Reads (no signature): what a spender can still pay alone right now. */
export async function allowance(potId: string, who: string) {
  return (await potClient(potId).allowance({ who })).result;
}

/** Reads: how much emergency money this period can still go on one yes to an untrusted payee. */
export async function emergencyLeft(potId: string) {
  return (await potClient(potId).emergency_left()).result;
}

export async function potBalance(potId: string) {
  return (await potClient(potId).balance()).result;
}
