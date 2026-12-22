import { createHash, randomUUID } from "node:crypto";
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";

/**
 * Lost-phone recovery for a family member's passkey account.
 *
 * The member's account (an OpenZeppelin smart account) holds one extra rule per
 * pair of siblings: both siblings' helper keys must sign before the account may
 * change its own signers. A new phone makes a passkey and posts a request here:
 * add the new passkey to the account's main rule, then remove the lost one.
 * Each helper signs on their own phone and posts their signatures. Once both
 * helpers of one pair have signed, this server submits the calls (fees paid by
 * the sponsor). It holds no keys: it only checks what it is given and
 * passes it on, and the account itself checks every signature.
 */

export const MAX_REMOVES = 3;
export const MAX_RULES = 45;
/** Open requests one sender (by IP) may have for an account, so a stranger can't lock it. */
const MAX_OPEN_PER_SENDER = 3;
/** Open requests an account may have in all. */
const MAX_OPEN_PER_ACCOUNT = 20;
/** About two days of ledgers: how long helpers have to sign. */
export const MAX_EXPIRY_LEDGERS = 34_560;
const MIN_EXPIRY_LEDGERS = 720;

export interface RecoveryRule {
  id: number;
  keys: string[];
}

export interface RecoveryRequest {
  id: string;
  pot: string;
  account: string;
  /** Shown on the new phone and to helpers, to compare over a call. */
  code: string;
  /** Host functions in order: add the new passkey, then remove each lost signer. */
  funcs: string[];
  /** The account's (unsigned) authorization for each call. */
  entries: string[];
  expiration: number;
  rules: RecoveryRule[];
  /** helper key -> rule id -> one nested signature entry per call. */
  helps: Record<string, Record<string, string[]>>;
  /** How many calls are done. */
  done: number;
  hashes: string[];
  status: "open" | "recovered" | "expired";
  /** sha256 of the sender's IP; never shown. */
  from?: string;
  error: string | null;
  createdAt: number;
}

export interface NewRecoveryBody {
  account: string;
  funcs: string[];
  entries: string[];
  expiration: number;
  rules: RecoveryRule[];
}

type Check<T> = { ok: true; value: T } | { ok: false; error: string };
const no = <T>(error: string): Check<T> => ({ ok: false, error });

function invoke(f: xdr.HostFunction): xdr.InvokeContractArgs | null {
  return f.type === "hostFunctionTypeInvokeContract" ? f.invokeContract : null;
}

function addressCreds(e: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials | null {
  const c = e.credentials;
  if (c.type === "sorobanCredentialsAddress") return c.address;
  if (c.type === "sorobanCredentialsAddressV2") return c.addressV2;
  return null;
}

const addrOf = (a: xdr.ScAddress) => {
  try {
    return Address.fromScAddress(a).toString();
  } catch {
    return null;
  }
};
const u32 = (v: xdr.ScVal | undefined) => (v?.type === "scvU32" ? v.u32 : null);

/** The new passkey a request adds: External(verifier, key bytes), or null if it isn't one. */
function webauthnSigner(v: xdr.ScVal | undefined, verifier: string): Buffer | null {
  if (v?.type !== "scvVec" || !v.vec || v.vec.length !== 3) return null;
  const [tag, ver, key] = v.vec as [xdr.ScVal, xdr.ScVal, xdr.ScVal];
  if (tag.type !== "scvSymbol" || tag.sym.toString() !== "External") return null;
  if (ver.type !== "scvAddress" || addrOf(ver.address) !== verifier) return null;
  if (key.type !== "scvBytes") return null;
  const bytes = Buffer.from(key.bytes.toBytes());
  // A 65-byte uncompressed P-256 key, then the credential id.
  return bytes.length > 65 && bytes.length <= 65 + 1024 && bytes[0] === 4 ? bytes : null;
}

/** Six digits from the new passkey, to read out to a helper over the phone. */
export const checkCode = (key: Buffer) => {
  const n = createHash("sha256").update(key).digest().readUInt32BE(0) % 1_000_000;
  return n
    .toString()
    .padStart(6, "0")
    .replace(/(\d{3})(\d{3})/, "$1 $2");
};

/**
 * Checks a new recovery request against the pot and the account's rules of
 * play: the first call adds a passkey to the account's main rule (0), and the
 * rest only remove signers from it. Nothing else may be asked.
 */
export function checkNewRequest(
  body: unknown,
  opts: { isMember(addr: string): boolean; verifier: string; ledger: number },
): Check<NewRecoveryBody & { code: string }> {
  if (!body || typeof body !== "object") return no("expected a JSON object");
  const b = body as Record<string, unknown>;
  const { account, funcs, entries, expiration, rules } = b;
  if (typeof account !== "string" || !StrKey.isValidContract(account))
    return no("account must be a passkey account");
  if (!opts.isMember(account)) return no("not a member of this pot");
  if (!Array.isArray(funcs) || !Array.isArray(entries) || funcs.length !== entries.length)
    return no("expected funcs and entries");
  if (funcs.length < 2 || funcs.length > 1 + MAX_REMOVES)
    return no("expected one new passkey and the lost one");
  if (
    typeof expiration !== "number" ||
    !Number.isInteger(expiration) ||
    expiration < opts.ledger + MIN_EXPIRY_LEDGERS ||
    expiration > opts.ledger + MAX_EXPIRY_LEDGERS
  )
    return no("bad expiration");
  if (!Array.isArray(rules) || rules.length === 0 || rules.length > MAX_RULES)
    return no("expected helper rules");
  for (const r of rules) {
    if (!r || typeof r !== "object") return no("bad rule");
    const { id, keys } = r as Record<string, unknown>;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 1_000_000) return no("bad rule id");
    if (
      !Array.isArray(keys) ||
      keys.length !== 2 ||
      !keys.every((k) => StrKey.isValidEd25519PublicKey(String(k)))
    )
      return no("a helper rule names two helper keys");
  }

  let code = "";
  for (let i = 0; i < funcs.length; i++) {
    let f: xdr.HostFunction;
    let e: xdr.SorobanAuthorizationEntry;
    try {
      f = xdr.HostFunction.fromXDR(String(funcs[i]), "base64");
      e = xdr.SorobanAuthorizationEntry.fromXDR(String(entries[i]), "base64");
    } catch {
      return no("bad call");
    }
    const call = invoke(f);
    if (!call || addrOf(call.contractAddress) !== account) return no("calls must be on the account itself");
    const fn = call.functionName.toString();
    const args = call.args;
    if (u32(args[0]) !== 0) return no("only the account's main rule can change");
    if (i === 0) {
      const key = fn === "add_signer" && args.length === 2 ? webauthnSigner(args[1], opts.verifier) : null;
      if (!key) return no("the first call must add a passkey");
      code = checkCode(key);
    } else if (fn !== "remove_signer" || args.length !== 2 || u32(args[1]) === null) {
      return no("the other calls may only remove a signer");
    }
    // The account's authorization: for exactly this call, unsigned, nothing nested.
    const creds = addressCreds(e);
    if (!creds || addrOf(creds.address) !== account) return no("authorization is not the account's");
    if (creds.signature.type !== "scvVoid") return no("authorization must be unsigned");
    const root = e.rootInvocation;
    if (
      root.subInvocations.length !== 0 ||
      root.function.type !== "sorobanAuthorizedFunctionTypeContractFn" ||
      root.function.contractFn.toXDR("base64") !== call.toXDR("base64")
    )
      return no("authorization does not match the call");
  }
  return {
    ok: true,
    value: {
      account,
      funcs: funcs.map(String),
      entries: entries.map(String),
      expiration,
      rules: (rules as RecoveryRule[]).map((r) => ({ id: r.id, keys: r.keys.map(String) })),
      code,
    },
  };
}

/**
 * Checks one helper's signatures: for each rule naming their key, one entry
 * per call, each a nested authorization of the account's `__check_auth`.
 */
export function checkHelp(
  body: unknown,
  req: RecoveryRequest,
  helperKeys: Set<string>,
): Check<{
  helper: string;
  sigs: Record<string, string[]>;
}> {
  if (!body || typeof body !== "object") return no("expected a JSON object");
  const { helper, sigs } = body as Record<string, unknown>;
  if (typeof helper !== "string" || !helperKeys.has(helper)) return no("not a helper in this family");
  if (!sigs || typeof sigs !== "object") return no("expected signatures");
  const out: Record<string, string[]> = {};
  for (const [rid, list] of Object.entries(sigs as Record<string, unknown>)) {
    const rule = req.rules.find((r) => String(r.id) === rid);
    if (!rule?.keys.includes(helper)) return no("you are not a helper in that rule");
    if (!Array.isArray(list) || list.length !== req.funcs.length) return no("one signature per call");
    for (const raw of list) {
      let e: xdr.SorobanAuthorizationEntry;
      try {
        e = xdr.SorobanAuthorizationEntry.fromXDR(String(raw), "base64");
      } catch {
        return no("bad signature entry");
      }
      const creds = addressCreds(e);
      const f = e.rootInvocation.function;
      if (
        !creds ||
        addrOf(creds.address) !== helper ||
        creds.signatureExpirationLedger !== req.expiration ||
        f.type !== "sorobanAuthorizedFunctionTypeContractFn" ||
        addrOf(f.contractFn.contractAddress) !== req.account ||
        f.contractFn.functionName.toString() !== "__check_auth"
      )
        return no("signature is not for this request");
    }
    out[rid] = list.map(String);
  }
  if (Object.keys(out).length === 0) return no("no signatures");
  return { ok: true, value: { helper, sigs: out } };
}

/** The account's own payload: which rule, and its delegated signers (empty bytes). */
function payload(ruleId: number, keys: string[]): xdr.ScVal {
  const sorted = [...keys].sort((a, b) =>
    Buffer.compare(StrKey.decodeEd25519PublicKey(a), StrKey.decodeEd25519PublicKey(b)),
  );
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("context_rule_ids"),
      val: xdr.ScVal.scvVec([xdr.ScVal.scvU32(ruleId)]),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signers"),
      val: xdr.ScVal.scvMap(
        sorted.map(
          (k) =>
            new xdr.ScMapEntry({
              key: xdr.ScVal.scvVec([
                xdr.ScVal.scvSymbol("Delegated"),
                xdr.ScVal.scvAddress(Address.fromString(k).toScAddress()),
              ]),
              val: xdr.ScVal.scvBytes(Buffer.alloc(0)),
            }),
        ),
      ),
    }),
  ]);
}

function signedAccountEntry(raw: string, expiration: number, ruleId: number, keys: string[]): string {
  const e = xdr.SorobanAuthorizationEntry.fromXDR(raw, "base64");
  const cur = addressCreds(e);
  if (!cur) throw new Error("bad entry");
  const next = new xdr.SorobanAddressCredentials({
    address: cur.address,
    nonce: cur.nonce,
    signatureExpirationLedger: expiration,
    signature: payload(ruleId, keys),
  });
  const credentials =
    e.credentials.type === "sorobanCredentialsAddressV2"
      ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(next)
      : xdr.SorobanCredentials.sorobanCredentialsAddress(next);
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: e.rootInvocation }).toXDR("base64");
}

/** A rule whose helpers have all signed, if any. */
export function readyRule(req: RecoveryRequest): RecoveryRule | null {
  return req.rules.find((r) => r.keys.every((k) => req.helps[k]?.[String(r.id)])) ?? null;
}

/** The transactions to send for a ready rule, from the first call not yet done. */
export function assemble(req: RecoveryRequest, rule: RecoveryRule): { func: string; auth: string[] }[] {
  const out: { func: string; auth: string[] }[] = [];
  for (let i = req.done; i < req.funcs.length; i++) {
    const helpers = rule.keys.map((k) => req.helps[k]?.[String(rule.id)]?.[i]);
    const func = req.funcs[i];
    const entry = req.entries[i];
    if (!func || !entry || helpers.some((h) => !h)) throw new Error("missing a signature");
    out.push({
      func,
      auth: [signedAccountEntry(entry, req.expiration, rule.id, rule.keys), ...(helpers as string[])],
    });
  }
  return out;
}

/**
 * Where a passkey account was born: public facts a new phone needs so the
 * wallet kit can check the account against its creation transaction. The kit
 * verifies every field on chain, so a wrong record only fails to sign in.
 */
export interface Birth {
  birthWasmHash: string;
  creationTransactionHash: string;
  creationLedger: number;
  birthConstructorArgsHash: string;
}

const HEX32 = /^[0-9a-f]{64}$/;
export function checkBirth(v: unknown): Birth | null {
  if (!v || typeof v !== "object") return null;
  const b = v as Record<string, unknown>;
  const { birthWasmHash, creationTransactionHash, creationLedger, birthConstructorArgsHash } = b;
  if (
    typeof birthWasmHash !== "string" ||
    !HEX32.test(birthWasmHash) ||
    typeof creationTransactionHash !== "string" ||
    !HEX32.test(creationTransactionHash) ||
    typeof birthConstructorArgsHash !== "string" ||
    !HEX32.test(birthConstructorArgsHash) ||
    typeof creationLedger !== "number" ||
    !Number.isSafeInteger(creationLedger) ||
    creationLedger < 1
  )
    return null;
  return { birthWasmHash, creationTransactionHash, creationLedger, birthConstructorArgsHash };
}

/** Recovery requests kept in the API's database. */
export class RecoveryBoard {
  constructor(private db: import("node:sqlite").DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS recovery (
      id TEXT PRIMARY KEY,
      pot TEXT NOT NULL,
      account TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS recovery_pot ON recovery (pot, created_at);
    CREATE TABLE IF NOT EXISTS births (
      account TEXT NOT NULL,
      body TEXT NOT NULL,
      added_at INTEGER NOT NULL,
      PRIMARY KEY (account, body)
    );`);
  }

  /** Keeps up to five distinct birth records per account (a wrong one can't crowd out the right one). */
  addBirth(account: string, birth: Birth, now: number): boolean {
    const body = JSON.stringify(birth);
    const n = (
      this.db.prepare("SELECT COUNT(*) AS n FROM births WHERE account = ?").get(account) as { n: number }
    ).n;
    const exists = this.db.prepare("SELECT 1 FROM births WHERE account = ? AND body = ?").get(account, body);
    if (exists) return true;
    if (n >= 5) return false;
    this.db.prepare("INSERT INTO births (account, body, added_at) VALUES (?, ?, ?)").run(account, body, now);
    return true;
  }

  births(account: string): Birth[] {
    const rows = this.db
      .prepare("SELECT body FROM births WHERE account = ? ORDER BY added_at")
      .all(account) as { body: string }[];
    return rows.map((r) => JSON.parse(r.body) as Birth);
  }

  open(
    pot: string,
    body: NewRecoveryBody & { code: string },
    now: number,
    sender = "",
    ledger = 0,
  ): { ok: true; req: RecoveryRequest } | { ok: false; error: string } {
    const from = createHash("sha256").update(sender).digest("hex");
    // Requests past their expiry don't count, even if nobody has looked at them yet.
    const open = this.list(pot).filter(
      (r) => r.account === body.account && r.status === "open" && r.expiration >= ledger,
    );
    if (
      open.filter((r) => r.from === from).length >= MAX_OPEN_PER_SENDER ||
      open.length >= MAX_OPEN_PER_ACCOUNT
    )
      return { ok: false, error: "too many open requests for this account" };
    const req: RecoveryRequest = {
      id: randomUUID(),
      pot,
      ...body,
      helps: {},
      done: 0,
      hashes: [],
      status: "open",
      error: null,
      createdAt: now,
      from,
    };
    this.db
      .prepare("INSERT INTO recovery (id, pot, account, created_at, body) VALUES (?, ?, ?, ?, ?)")
      .run(req.id, pot, req.account, now, JSON.stringify(req));
    return { ok: true, req };
  }

  get(pot: string, id: string): RecoveryRequest | null {
    const r = this.db.prepare("SELECT body FROM recovery WHERE pot = ? AND id = ?").get(pot, id) as
      | { body: string }
      | undefined;
    return r ? (JSON.parse(r.body) as RecoveryRequest) : null;
  }

  save(req: RecoveryRequest): void {
    this.db.prepare("UPDATE recovery SET body = ? WHERE id = ?").run(JSON.stringify(req), req.id);
  }

  /** The latest requests for a pot, newest first. */
  list(pot: string, limit = 20): RecoveryRequest[] {
    const rows = this.db
      .prepare("SELECT body FROM recovery WHERE pot = ? ORDER BY created_at DESC LIMIT ?")
      .all(pot, limit) as { body: string }[];
    return rows.map((r) => JSON.parse(r.body) as RecoveryRequest);
  }
}

/** What anyone may see of a request: no signatures. */
export const publicView = (r: RecoveryRequest) => ({
  id: r.id,
  account: r.account,
  code: r.code,
  funcs: r.funcs,
  entries: r.entries,
  expiration: r.expiration,
  rules: r.rules,
  helped: Object.keys(r.helps),
  done: r.done,
  hashes: r.hashes,
  status: r.status,
  error: r.error,
  createdAt: r.createdAt,
});
