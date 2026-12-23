import { Address, xdr } from "@stellar/stellar-sdk";

/**
 * The sponsored-fee forwarder. Wallets send a host function and its signed
 * auth entries; we check them and pass them to OZ Channels, which pays the fee.
 * Only three things are sponsored:
 *  - creating a passkey smart account from the approved account wasm,
 *  - calling a family action on a pot this server indexes, and
 *  - a pot member's account managing its own signers and rules (to set up
 *    lost-phone recovery), where the only other signatures allowed are
 *    helpers vouching for that same account.
 * Everything else is refused, so the fee budget can't be spent on other contracts.
 */
export const POT_FUNCTIONS = new Set([
  "contribute",
  "give_monthly",
  "stop_monthly",
  "pay",
  "approve",
  "decline",
  "cancel",
  "emergency",
  "release",
  "log_care",
  "propose",
  "vote",
  "set_helper_key",
]);
/** What a member's own account may be sponsored to do to itself. */
export const ACCOUNT_FUNCTIONS = new Set([
  "add_context_rule",
  "remove_context_rule",
  "add_signer",
  "remove_signer",
]);
const MAX_AUTH = 4;
const MAX_FUNC_BYTES = 16 * 1024;

export interface RelayRules {
  /** Is this a pot the server indexes? */
  isPot(id: string): boolean;
  /** Is this account a member of a pot the server indexes? */
  isMember(addr: string): boolean;
  /** Hex sha256 of the smart account wasm wallets may be created from. */
  accountWasmHash: string;
}

export type RelayCheck =
  | {
      ok: true;
      kind: "create-wallet" | "pot-call" | "account-call";
      target: string | null;
      fn: string | null;
    }
  | { ok: false; error: string };

const refuse = (error: string): RelayCheck => ({ ok: false, error });

function contractOf(a: xdr.ScAddress): string | null {
  try {
    const s = Address.fromScAddress(a).toString();
    return s.startsWith("C") ? s : null;
  } catch {
    return null;
  }
}

type Call = { kind: "create-wallet"; wasm: string } | { kind: "pot-call"; contract: string; fn: string };

function describeCreate(args: xdr.CreateContractArgs | xdr.CreateContractArgsV2): Call | null {
  const exe = args.executable;
  if (exe.type !== "contractExecutableWasm") return null;
  return { kind: "create-wallet", wasm: Buffer.from(exe.wasmHash.toBytes()).toString("hex") };
}

function describeInvoke(c: xdr.InvokeContractArgs): Call | null {
  const contract = contractOf(c.contractAddress);
  return contract ? { kind: "pot-call", contract, fn: c.functionName.toString() } : null;
}

function describeHostFn(f: xdr.HostFunction): Call | null {
  switch (f.type) {
    case "hostFunctionTypeInvokeContract":
      return describeInvoke(f.invokeContract);
    case "hostFunctionTypeCreateContract":
      return describeCreate(f.createContract);
    case "hostFunctionTypeCreateContractV2":
      return describeCreate(f.createContractV2);
    default:
      return null;
  }
}

function describeAuthFn(f: xdr.SorobanAuthorizedFunction): Call | null {
  switch (f.type) {
    case "sorobanAuthorizedFunctionTypeContractFn":
      return describeInvoke(f.contractFn);
    case "sorobanAuthorizedFunctionTypeCreateContractHostFn":
      return describeCreate(f.createContractHostFn);
    case "sorobanAuthorizedFunctionTypeCreateContractV2HostFn":
      return describeCreate(f.createContractV2HostFn);
    default:
      return null;
  }
}

const same = (a: Call, b: Call) =>
  a.kind === b.kind &&
  (a.kind === "create-wallet"
    ? a.wasm === (b as typeof a).wasm
    : a.contract === (b as typeof a).contract && a.fn === (b as typeof a).fn);

/** Checks a relay request body without touching the network. */
export function checkRelay(body: unknown, rules: RelayRules): RelayCheck {
  if (!body || typeof body !== "object") return refuse("expected a JSON object");
  const b = body as Record<string, unknown>;
  if ("xdr" in b) return refuse("signed transactions are not sponsored; send func and auth");
  if (typeof b.func !== "string" || !Array.isArray(b.auth)) return refuse("expected func and auth");
  if (b.func.length > MAX_FUNC_BYTES) return refuse("func too large");
  if (b.auth.length === 0 || b.auth.length > MAX_AUTH)
    return refuse(`expected 1 to ${MAX_AUTH} auth entries`);

  let call: Call | null;
  try {
    call = describeHostFn(xdr.HostFunction.fromXDR(b.func, "base64"));
  } catch {
    return refuse("func is not a host function");
  }
  if (!call) return refuse("this kind of call is not sponsored");
  if (call.kind === "create-wallet" && call.wasm !== rules.accountWasmHash)
    return refuse("only Carepot passkey wallets are sponsored");
  let kind: "create-wallet" | "pot-call" | "account-call" = call.kind;
  if (call.kind === "pot-call") {
    if (rules.isPot(call.contract)) {
      if (!POT_FUNCTIONS.has(call.fn)) return refuse(`${call.fn} is not sponsored`);
    } else if (rules.isMember(call.contract)) {
      if (!ACCOUNT_FUNCTIONS.has(call.fn)) return refuse(`${call.fn} is not sponsored`);
      kind = "account-call";
    } else {
      return refuse("not a Carepot pot");
    }
  }

  for (const raw of b.auth) {
    if (typeof raw !== "string") return refuse("auth entries must be base64 strings");
    let entry: xdr.SorobanAuthorizationEntry;
    try {
      entry = xdr.SorobanAuthorizationEntry.fromXDR(raw, "base64");
    } catch {
      return refuse("bad auth entry");
    }
    // Source-account credentials would make the sponsor's own account sign.
    if (entry.credentials.type === "sorobanCredentialsSourceAccount")
      return refuse("auth entries must be signed by an address");
    const root = describeAuthFn(entry.rootInvocation.function);
    if (!root) return refuse("auth entry does not match the call");
    // A helper's nested signature vouches for the same account's own check.
    const vouches =
      kind === "account-call" &&
      call.kind === "pot-call" &&
      root.kind === "pot-call" &&
      root.contract === call.contract &&
      root.fn === "__check_auth";
    if (!vouches && !same(root, call)) return refuse("auth entry does not match the call");
  }
  return call.kind === "create-wallet"
    ? { ok: true, kind: call.kind, target: null, fn: null }
    : { ok: true, kind, target: call.contract, fn: call.fn };
}

/**
 * A small fixed-window limiter per key (client IP), a daily cap per key, and a
 * daily cap for everyone. The per-key daily cap (a tenth of the total by default)
 * keeps one client from spending everyone's budget for the day.
 */
export class Limiter {
  private hits = new Map<string, { start: number; n: number; dayN: number }>();
  private day = { start: 0, n: 0 };
  private perKeyDay: number;

  constructor(
    private perMinute: number,
    private perDay: number,
    private now: () => number = Date.now,
    perKeyDay?: number,
  ) {
    this.perKeyDay = perKeyDay ?? Math.max(perMinute, Math.ceil(perDay / 10));
  }

  take(key: string): boolean {
    const t = this.now();
    if (t - this.day.start >= 86_400_000) {
      this.day = { start: t, n: 0 };
      this.hits.clear();
    }
    if (this.day.n >= this.perDay) return false;
    const h = this.hits.get(key);
    if (h && h.dayN >= this.perKeyDay) return false;
    if (!h) {
      if (this.hits.size > 10_000) return false;
      this.hits.set(key, { start: t, n: 1, dayN: 1 });
    } else if (t - h.start >= 60_000) {
      h.start = t;
      h.n = 1;
      h.dayN++;
    } else if (h.n >= this.perMinute) {
      return false;
    } else {
      h.n++;
      h.dayN++;
    }
    this.day.n++;
    return true;
  }
}
