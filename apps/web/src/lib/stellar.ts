import "./buffer";
import { type Change, Client, type PayOutcome } from "@carepot/pot-client";
import {
  Account,
  Contract,
  type contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { IndexedDBStorage, SmartAccountKit, type StoredCredential } from "smart-account-kit";
import { get, Offline, post, Refused } from "./api";
import { fromBase64url, toBase64url } from "./bytes";
import { config } from "./config";
import { type DemoBody, demoActor, type Family, pause } from "./demo";
import { type Door, readSignIn, writeList } from "./sep45";

// Everything that needs the Stellar SDK or the passkey kit. Pages reach it
// through wallet.ts, which loads it in the background.

const server = new rpc.Server(config.rpcUrl);

/** The transaction that made an account: what the kit checks before it opens one. */
export interface Birth {
  birthWasmHash: string;
  creationTransactionHash: string;
  creationLedger: number;
  birthConstructorArgsHash: string;
}

/** The account's rule for whoever it belongs to: their passkeys, on every phone of theirs, for everything. */
const OWN_RULE = 0;

/** What the kit has to know about a passkey that was added to an account later. */
export const addedTo = (account: string, birth: Birth): Partial<StoredCredential> => ({
  contractId: account,
  isPrimary: false,
  contextRuleId: OWN_RULE,
  associationVerified: true,
  deploymentStatus: "deployed",
  ...birth,
});

/**
 * Where the kit keeps this phone's passkeys. One that this phone has, but not
 * the account it opens (synced from the person's other phone, or left over when
 * the browser was cleared), is looked up at the Carepot server. The kit checks
 * the answer against Stellar, so a wrong one only fails to sign in.
 */
class PasskeyStorage extends IndexedDBStorage {
  override async get(id: string): Promise<StoredCredential | null> {
    const kept = await super.get(id);
    if (kept?.contractId) return kept;
    const known = await get<{ account: string; key: string; first: boolean; birth: Birth }>(
      `/passkeys/${id}`,
    ).catch(() => null);
    if (!known) return kept;
    const { birthConstructorArgsHash: _, ...made } = known.birth;
    return {
      createdAt: Date.now(),
      ...kept,
      credentialId: id,
      publicKey: fromBase64url(known.key),
      // For the passkey an account was made with, the kit works out by itself what that
      // account must be, unless it is handed the hash to compare with. So it isn't.
      ...(known.first ? { contractId: known.account, ...made } : addedTo(known.account, known.birth)),
    } as StoredCredential;
  }
}
export const walletStorage = new PasskeyStorage();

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

/** Sends a demo action and waits for the ledger; returns the hash and the call's return value. */
async function demoAct(
  family: Family,
  as: string,
  body: DemoBody,
): Promise<{ hash: string; value: unknown }> {
  const r = await post<{ data?: { hash?: string } }>("/demo/act", { ...body, ...family, as }).catch((e) => {
    // What the network said comes back word for word (502), for plainError to translate.
    throw e instanceof Refused && e.status === 502 ? new Error(e.message) : e;
  });
  const hash = r.data?.hash;
  if (!hash) throw new Offline();
  for (let i = 0; i < 60; i++) {
    const t = await server.getTransaction(hash).catch(() => null);
    if (t?.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash, value: t.returnValue };
    if (t?.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error("The network refused it.");
    await pause(1000);
  }
  throw new Refused("the network is slow; check the ledger in a minute", 504);
}

/**
 * Builds a pot call, asks for the passkey and submits it through the forwarder.
 * In the visitor's demo family the server signs as the chosen member instead.
 * Throws with the network's message when anything fails (see plainError).
 */
export async function send<T>(
  build: (pot: Client) => Promise<contract.AssembledTransaction<T>>,
  potId: string,
  demo?: DemoBody,
): Promise<Sent<T>> {
  const actor = demoActor();
  if (actor?.pot === potId) {
    if (!demo) throw new Refused("this can't be done in the demo", 400);
    const { as, ...family } = actor;
    const r = await demoAct(family, as, demo);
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

/** Has this person's passkey sign a message for the Carepot server. It moves nothing on Stellar. */
export async function signMessage(message: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message));
  const id = getKit().credentialId;
  const got = (await navigator.credentials.get({
    publicKey: {
      challenge: digest,
      rpId: window.location.hostname,
      userVerification: "required",
      allowCredentials: id ? [{ type: "public-key", id: fromBase64url(id) }] : [],
    },
  })) as PublicKeyCredential | null;
  if (!got) throw new Error("NotAllowedError");
  const { authenticatorData, clientDataJSON, signature } = got.response as AuthenticatorAssertionResponse;
  return {
    authenticatorData: toBase64url(authenticatorData),
    clientDataJSON: toBase64url(clientDataJSON),
    signature: toBase64url(signature),
  };
}

/** Signs an anchor's sign-in with this person's passkey (SEP-45), once it is clear that it is one. */
export async function signSignIn(challenge: string, account: string, door: Door): Promise<string> {
  const { entries, mine } = readSignIn(challenge, account, door, config.passphrase);
  const signed = await getKit().signAuthEntry(entries[mine] as (typeof entries)[number], {
    contextRuleIds: [OWN_RULE],
  });
  return writeList(entries.map((e, i) => (i === mine ? signed : e)));
}

/**
 * Questions for the pot, answered by the network without sending anything. Pots
 * made before v0.4.0 don't know some of them; those answer null.
 */
const orNull = <T>(p: Promise<{ result: T }>): Promise<T | null> => p.then((r) => r.result).catch(() => null);

/** What a spender can still pay alone right now. */
export async function allowance(potId: string, who: string) {
  return (await potClient(potId).allowance({ who })).result;
}

/** How much of the reserve is left this month for emergencies that fewer people than usual agree to. */
export async function emergencyLeft(potId: string) {
  return (await potClient(potId).emergency_left()).result;
}

/** How many people would have to say yes to this emergency. */
export const emergencyNeeds = (potId: string, to: string, amount: bigint) =>
  orNull(potClient(potId).emergency_approvals({ to, amount }));

/** How many yes votes this rule change takes. */
export const votesNeeded = (potId: string, change: Change) =>
  orNull(potClient(potId).votes_needed({ change }));

/**
 * What would happen to this payment if it were sent now: paid at once, or held
 * and why. The pot itself decides, so the answer can't drift from its rules.
 */
export async function previewPayment(
  potId: string,
  p: { spender: string; to: string; amount: bigint; category: string; note: string },
): Promise<PayOutcome> {
  return (await potClient(potId).pay({ ...p, receipt: undefined })).result;
}

/** Where the network's ledger is now: what a permission with an end is counted from. */
export const latestLedger = async () => (await server.getLatestLedger()).sequence;

/** Nobody has the key of this account: questions need a sender, but not a real one. */
const NOBODY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** A token balance read by simulation (no account or signature needed). */
export async function tokenBalance(token: string, who: string): Promise<bigint> {
  const tx = new TransactionBuilder(new Account(NOBODY, "0"), {
    fee: "100",
    networkPassphrase: config.passphrase,
  })
    .addOperation(new Contract(token).call("balance", nativeToScVal(who, { type: "address" })))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result) return 0n;
  return BigInt(scValToNative(sim.result.retval) as bigint);
}
