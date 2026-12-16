// Lost-phone recovery, on the phones involved:
//  - a sibling becomes a helper: a plain Stellar key made and kept on their
//    phone, named on the pot with their passkey;
//  - a member lets helpers restore their account: one rule per pair of
//    helpers on their own passkey account;
//  - a new phone asks for help: it makes a passkey and posts a request;
//  - two helpers each check the request and sign it on their own phone.
import { Keypair, Operation, rpc, xdr } from "@stellar/stellar-sdk";
import {
  type ContextRule,
  createCallContractContext,
  createDelegatedSigner,
  createWebAuthnSigner,
} from "smart-account-kit";
import { Client as AccountClient } from "smart-account-kit-bindings";
import { config } from "./config";
import { describeEntry, entryAccount, recoveryRuleName, signAsHelper } from "./recoveryAuth";
import { getKit, send, walletStorage } from "./wallet";

export interface Helper {
  member: string;
  key: string;
}

export interface RecoveryRequestView {
  id: string;
  account: string;
  code: string;
  funcs: string[];
  entries: string[];
  expiration: number;
  rules: { id: number; keys: string[] }[];
  helped: string[];
  done: number;
  hashes: string[];
  status: "open" | "recovered" | "expired";
  error: string | null;
  createdAt: number;
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${config.apiUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `The Carepot server answered ${r.status}`);
  return j;
}

export const recoveryApi = {
  board: (pot: string) =>
    call<{ helpers: Helper[]; requests: RecoveryRequestView[] }>(`/pots/${pot}/recovery`),
};

// ------------------------------------------------------------------ helpers

const helperSlot = (pot: string, member: string) => `carepot.helper.${pot}.${member}`;

/** This phone's helper key for `member` in `pot`, if it has one. */
export function helperKeypair(pot: string, member: string): Keypair | null {
  const s = localStorage.getItem(helperSlot(pot, member));
  try {
    return s ? Keypair.fromSecret(s) : null;
  } catch {
    return null;
  }
}

/**
 * Makes a helper key on this phone and names it on the pot (signed with the
 * sibling's passkey). On testnet the key's account is opened by friendbot,
 * because a Stellar key must exist on the ledger to sign.
 */
export async function becomeHelper(pot: string, member: string): Promise<string> {
  const kp = Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error("Could not open the helper key on testnet. Try again in a minute.");
  // Kept before the call, so a key the pot names is never lost from this phone.
  const pending = `${helperSlot(pot, member)}.pending`;
  localStorage.setItem(pending, kp.secret());
  const sent = await send((c) => c.set_helper_key({ by: member, key: kp.publicKey() }), pot);
  localStorage.setItem(helperSlot(pot, member), kp.secret());
  localStorage.removeItem(pending);
  return sent.hash;
}

// -------------------------------------------------------- account rules

const accountClient = (account: string) =>
  new AccountClient({ contractId: account, rpcUrl: config.rpcUrl, networkPassphrase: config.passphrase });

/** The account's rules, read from the chain (ids can have gaps once rules are removed). */
export async function accountRules(account: string): Promise<ContextRule[]> {
  const a = accountClient(account);
  const count = (await a.get_context_rules_count()).result;
  const out: ContextRule[] = [];
  for (let id = 0; out.length < count && id < count + 20; id++) {
    try {
      const tx = await a.get_context_rule({ context_rule_id: id });
      if (tx.result) out.push(tx.result as ContextRule);
    } catch {
      // A removed rule.
    }
  }
  return out;
}

/** Rules that let exactly two helper keys act for the account itself. */
export function pairRules(account: string, rules: ContextRule[]): { id: number; keys: string[] }[] {
  return rules.flatMap((r) => {
    const t = r.context_type as { tag: string; values?: unknown[] };
    const selfOnly = t.tag === "CallContract" && String(t.values?.[0]) === account;
    const keys = r.signers.flatMap((s) =>
      s.tag === "Delegated" && String(s.values[0]).startsWith("G") ? [String(s.values[0])] : [],
    );
    return selfOnly && r.policies.length === 0 && r.signers.length === 2 && keys.length === 2
      ? [{ id: r.id, keys }]
      : [];
  });
}

const pairKey = (keys: string[]) => [...keys].sort().join("+");

/** Which pairs of the family's helpers (other than you) can restore your account. */
export function pairsFor(me: string, helpers: Helper[]): Helper[][] {
  const others = helpers.filter((h) => h.member !== me);
  const out: Helper[][] = [];
  for (let i = 0; i < others.length; i++)
    for (let j = i + 1; j < others.length; j++) out.push([others[i] as Helper, others[j] as Helper]);
  return out;
}

/**
 * Brings the signed-in account's recovery rules in line with the family's
 * helpers: adds a rule for each pair that lacks one, removes rules for keys
 * that are no longer helpers. Each change asks for the passkey once.
 */
export async function protectAccount(
  pot: string,
  me: string,
  helpers: Helper[],
  nameOf: (addr: string) => string,
  onStep?: (text: string) => void,
): Promise<string[]> {
  const kit = getKit();
  const have = pairRules(me, await accountRules(me));
  const want = pairsFor(me, helpers);
  const wanted = new Set(want.map((p) => pairKey(p.map((h) => h.key))));
  // Where this account was born, so a new phone can sign in to it later.
  const mine = (await kit.credentials.getForWallet()).find(
    (c) =>
      c.contractId === me &&
      c.birthWasmHash &&
      c.creationTransactionHash &&
      c.creationLedger &&
      c.birthConstructorArgsHash,
  );
  if (mine)
    await call(`/pots/${pot}/recovery/birth`, {
      account: me,
      birth: {
        birthWasmHash: mine.birthWasmHash,
        creationTransactionHash: mine.creationTransactionHash,
        creationLedger: mine.creationLedger,
        birthConstructorArgsHash: mine.birthConstructorArgsHash,
      },
    });
  const hashes: string[] = [];
  for (const r of have) {
    if (wanted.has(pairKey(r.keys))) continue;
    onStep?.("Removing a helper pair that changed");
    const res = await kit.signAndSubmitAdmin(await kit.rules.remove(r.id));
    if (!res.success) throw res.error ?? new Error("not submitted");
    hashes.push(res.hash);
  }
  const existing = new Set(have.map((r) => pairKey(r.keys)));
  for (const pair of want) {
    if (existing.has(pairKey(pair.map((h) => h.key)))) continue;
    const [a, b] = pair as [Helper, Helper];
    onStep?.(`Letting ${nameOf(a.member)} and ${nameOf(b.member)} help`);
    const tx = await kit.rules.add(
      createCallContractContext(me),
      recoveryRuleName(nameOf(a.member), nameOf(b.member)),
      [createDelegatedSigner(a.key), createDelegatedSigner(b.key)],
      new Map(),
    );
    const res = await kit.signAndSubmitAdmin(tx);
    if (!res.success) throw res.error ?? new Error("not submitted");
    hashes.push(res.hash);
  }
  return hashes;
}

// -------------------------------------------------------------- new phone

const pendingSlot = "carepot.recovering";

export interface PendingRecovery {
  pot: string;
  account: string;
  requestId: string;
  credentialId: string;
  code: string;
}

export const pendingRecovery = (): PendingRecovery | null => {
  try {
    return JSON.parse(localStorage.getItem(pendingSlot) ?? "null") as PendingRecovery | null;
  } catch {
    return null;
  }
};
export const clearPendingRecovery = () => localStorage.removeItem(pendingSlot);

function hostCall(contract: string, fn: string, args: xdr.ScVal[]): xdr.HostFunction {
  const op = Operation.invokeContractFunction({ contract, function: fn, args }) as unknown as {
    body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } };
  };
  return op.body.invokeHostFunctionOp.hostFunction;
}

function randomNonce(): xdr.Int64 {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return xdr.Int64.fromString(new DataView(b.buffer).getBigInt64(0, false).toString());
}

/** The account's authorization for `func`, shaped like the one simulation gave for adding. */
function entryLike(
  template: xdr.SorobanAuthorizationEntry,
  func: xdr.HostFunction,
): xdr.SorobanAuthorizationEntry {
  const c = template.credentials;
  const cur =
    c.type === "sorobanCredentialsAddressV2"
      ? c.addressV2
      : c.type === "sorobanCredentialsAddress"
        ? c.address
        : null;
  if (!cur || func.type !== "hostFunctionTypeInvokeContract") throw new Error("unexpected authorization");
  const creds = new xdr.SorobanAddressCredentials({
    address: cur.address,
    nonce: randomNonce(),
    signatureExpirationLedger: 0,
    signature: xdr.ScVal.scvVoid(),
  });
  return new xdr.SorobanAuthorizationEntry({
    credentials:
      c.type === "sorobanCredentialsAddressV2"
        ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(creds)
        : xdr.SorobanCredentials.sorobanCredentialsAddress(creds),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(func.invokeContract),
      subInvocations: [],
    }),
  });
}

/**
 * On the new phone: make a passkey, then ask the family's helpers to add it
 * to `account` and remove the signer that was on the lost phone.
 */
export async function askForHelp(pot: string, account: string, name: string): Promise<PendingRecovery> {
  const rules = await accountRules(account);
  const pairs = pairRules(account, rules);
  if (pairs.length === 0)
    throw new Error(`${name}'s account has no helpers set up, so the family can't restore it.`);
  const main = rules.find((r) => r.id === 0);
  if (!main || main.signer_ids.length === 0) throw new Error("Could not read this account.");

  const kit = getKit();
  const cred = await kit.credentials.create({ nickname: `${name} (new phone)`, appName: "Carepot" });
  const signer = createWebAuthnSigner(config.webauthnVerifier, cred.publicKey, cred.credentialId);

  // Simulate adding the passkey, to get the account's authorization in the
  // exact shape the network wants.
  const a = accountClient(account);
  const added = await a.add_signer({ context_rule_id: 0, signer });
  const auth = (added.simulationData?.result?.auth ?? []) as xdr.SorobanAuthorizationEntry[];
  const addEntry = auth.find((e) => entryAccount(e) === account);
  const addFunc = (added.built?.operations[0] as unknown as { func: xdr.HostFunction } | undefined)?.func;
  if (!addEntry || !addFunc) throw new Error("Could not prepare the request.");

  const funcs = [addFunc];
  const entries = [addEntry];
  for (const id of main.signer_ids) {
    const f = hostCall(account, "remove_signer", [xdr.ScVal.scvU32(0), xdr.ScVal.scvU32(id)]);
    funcs.push(f);
    entries.push(entryLike(addEntry, f));
  }
  const ledger = (await new rpc.Server(config.rpcUrl).getLatestLedger()).sequence;
  const req = await call<RecoveryRequestView>(`/pots/${pot}/recovery`, {
    account,
    funcs: funcs.map((f) => f.toXDR("base64")),
    entries: entries.map((e) => e.toXDR("base64")),
    expiration: ledger + 17_280,
    rules: pairs,
  });
  const pending = { pot, account, requestId: req.id, credentialId: cred.credentialId, code: req.code };
  localStorage.setItem(pendingSlot, JSON.stringify(pending));
  return pending;
}

interface Birth {
  birthWasmHash: string;
  creationTransactionHash: string;
  creationLedger: number;
  birthConstructorArgsHash: string;
}

/**
 * Once the helpers have restored the account: sign in with the new passkey.
 * The kit only signs in to an account it can trace to its creation, so the
 * new passkey is kept as a second passkey of that account, with where the
 * account was born; the kit checks that record against the chain.
 */
export async function finishRecovery(p: PendingRecovery): Promise<string> {
  const births = await call<Birth[]>(`/pots/${p.pot}/recovery/birth/${p.account}`);
  if (births.length === 0)
    throw new Error("This account's setup record is missing. Ask the family for help.");
  let last: unknown = null;
  for (const b of births) {
    await walletStorage.update(p.credentialId, {
      contractId: p.account,
      isPrimary: false,
      contextRuleId: 0,
      associationVerified: true,
      deploymentStatus: "deployed",
      ...b,
    });
    try {
      const r = await getKit().connectWallet({ credentialId: p.credentialId, contractId: p.account });
      if (r) {
        clearPendingRecovery();
        return r.contractId;
      }
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new Error("Could not sign in with the new passkey.");
}

// ----------------------------------------------------------------- helping

/** Six digits from the new passkey (the same sum the server shows). */
export async function codeOf(req: RecoveryRequestView): Promise<string> {
  const f = xdr.HostFunction.fromXDR(req.funcs[0] as string, "base64");
  if (f.type !== "hostFunctionTypeInvokeContract") throw new Error("not a call");
  const signer = f.invokeContract.args[1];
  const key = signer?.type === "scvVec" ? signer.vec?.[2] : undefined;
  if (key?.type !== "scvBytes") throw new Error("not a passkey");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", key.bytes.toBytes() as BufferSource));
  const n = new DataView(digest.buffer).getUint32(0, false) % 1_000_000;
  return n
    .toString()
    .padStart(6, "0")
    .replace(/(\d{3})(\d{3})/, "$1 $2");
}

/**
 * Checks what the request asks of the account (only add a passkey and remove
 * signers from its main rule), then signs it with this phone's helper key for
 * every helper pair the key is in.
 */
export async function helpWith(
  pot: string,
  member: string,
  req: RecoveryRequestView,
): Promise<RecoveryRequestView> {
  const kp = helperKeypair(pot, member);
  if (!kp) throw new Error("This phone has no helper key for you.");
  const entries = req.entries.map((e) => xdr.SorobanAuthorizationEntry.fromXDR(e, "base64"));
  entries.forEach((e, i) => {
    const d = describeEntry(e);
    const ok =
      entryAccount(e) === req.account &&
      d.contract === req.account &&
      d.nested === 0 &&
      (i === 0 ? d.fn === "add_signer" : d.fn === "remove_signer") &&
      d.args[0]?.type === "scvU32" &&
      d.args[0].u32 === 0;
    if (!ok) throw new Error("This request asks for something other than a new phone. Don't help with it.");
  });
  const mine = req.rules.filter((r) => r.keys.includes(kp.publicKey()));
  if (mine.length === 0) throw new Error("Your helper key isn't set up on this account yet.");
  const sigs: Record<string, string[]> = {};
  for (const r of mine)
    sigs[r.id] = entries.map((e) =>
      signAsHelper(config.passphrase, e, req.expiration, r.id, kp).toXDR("base64"),
    );
  return call<RecoveryRequestView>(`/pots/${pot}/recovery/${req.id}/help`, { helper: kp.publicKey(), sigs });
}
