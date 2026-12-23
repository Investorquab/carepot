import { MONTHS, permissionUntil, toUnits } from "@carepot/core";
import { type Change, Client } from "@carepot/pot-client";
import { contract, type Keypair, rpc, type xdr } from "@stellar/stellar-sdk";

/**
 * What a visitor may do in their demo family. They act as any of its members
 * without a wallet: the server holds those members' testnet keys, signs the
 * member's authorization for the chosen action and sends it on with the fee
 * paid, exactly like a passkey wallet's request. Only in the family they were
 * given, only family actions, only small amounts, only to the demo's payees or
 * a bank account at the test anchor.
 */

export interface DemoPerson {
  name: string;
  addr: string;
  role: number;
}

/** The people and payees every demo family has. */
export interface DemoInfo {
  members: DemoPerson[];
  payees: { name: string; addr: string }[];
}

/** What the server knows about the visitor's own pot. */
export interface DemoFacts {
  /** Has this receipt photo been sent for the pot? */
  hasReceipt(hash: string): boolean;
  /** Is this address the test anchor's own (a cash-out goes there), or a bank account at it? */
  atAnchor(addr: string): boolean;
}
const NO_FACTS: DemoFacts = { hasReceipt: () => false, atAnchor: () => false };

export const DEMO_METHODS = [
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
] as const;
export type DemoMethod = (typeof DEMO_METHODS)[number];
export const CATEGORIES = ["medicine", "hospital", "food", "bills", "school", "transport", "other"];
export const DEMO_CAP: Record<"contribute" | "pay", bigint> = {
  contribute: toUnits("100"),
  pay: toUnits("50"),
};
const MAX_NOTE = 140;
export const CARE_KINDS = ["visit", "night", "trip", "errand", "other"];
/** Rule changes visitors may put to the demo family's vote, and their bounds. */
export const DEMO_CHANGES = ["trust", "untrust", "payeelim", "limits", "reserve", "emwait"] as const;
/** Waits the demo offers before an unanswered emergency pays itself, in seconds. */
const DEMO_WAITS = [0, 600, 3_600, 6 * 3_600, 24 * 3_600];
const LIMIT_RANGE = [toUnits("5"), toUnits("500")] as const;
const RESERVE_MAX = toUnits("100");

export type DemoCall =
  | { method: "contribute" | "give_monthly"; signer: string; amount: bigint }
  | { method: "stop_monthly"; signer: string }
  | {
      method: "pay";
      signer: string;
      to: string;
      amount: bigint;
      category: string;
      note: string;
      /** sha256 of a receipt photo already sent for the demo pot, as hex. */
      receipt?: string;
    }
  | { method: "approve" | "decline" | "cancel" | "release"; signer: string; billId: bigint }
  | { method: "emergency"; signer: string; to: string; amount: bigint; note: string }
  | { method: "log_care"; signer: string; kind: string; minutes: number; note: string }
  | { method: "propose"; signer: string; change: Change }
  | { method: "vote"; signer: string; id: bigint; yes: boolean };

export type DemoCheck = { ok: true; call: DemoCall } | { ok: false; error: string };

const no = (error: string): DemoCheck => ({ ok: false, error });

function amountOf(v: unknown, cap: bigint): bigint | string {
  if (typeof v !== "string" || !/^\d{1,9}(\.\d{1,7})?$/.test(v)) return "amount must be a number like 12.50";
  const n = toUnits(v);
  if (n <= 0n) return "amount must be more than zero";
  if (n > cap) return `demo amounts are capped at ${cap / 10_000_000n} USDC`;
  return n;
}

/** Checks a demo request against the demo family's roles and the demo caps. */
export function checkDemoAct(body: unknown, demo: DemoInfo, facts: DemoFacts = NO_FACTS): DemoCheck {
  if (!body || typeof body !== "object") return no("expected a JSON body");
  const b = body as Record<string, unknown>;
  const method = b.method;
  if (typeof method !== "string" || !(DEMO_METHODS as readonly string[]).includes(method))
    return no("unknown action");
  const me = demo.members.find((m) => m.addr === b.as);
  if (!me) return no("choose a member of the demo family");

  if (method === "contribute" || method === "give_monthly" || method === "stop_monthly") {
    if (me.role !== 0) return no("only siblings add money in the demo");
    if (method === "stop_monthly") return { ok: true, call: { method, signer: me.addr } };
    const amount = amountOf(b.amount, DEMO_CAP.contribute);
    if (typeof amount === "string") return no(amount);
    return { ok: true, call: { method, signer: me.addr, amount } };
  }
  if (method === "pay") {
    if (me.role === 0) return no("in the demo, Mama or the carer pays bills");
    const amount = amountOf(b.amount, DEMO_CAP.pay);
    if (typeof amount === "string") return no(amount);
    const payee = payeeOf(b.to, demo, facts);
    if (!payee) return no(WHICH_PAYEE);
    if (typeof b.category !== "string" || !CATEGORIES.includes(b.category)) return no("unknown category");
    const note = typeof b.note === "string" ? b.note.trim() : "";
    if (note.length > MAX_NOTE) return no("the note is too long");
    let receipt: string | undefined;
    if (b.receipt !== undefined && b.receipt !== null) {
      if (typeof b.receipt !== "string" || !facts.hasReceipt(b.receipt))
        return no("send the receipt photo first");
      receipt = b.receipt;
    }
    return {
      ok: true,
      call: {
        method,
        signer: me.addr,
        to: payee.addr,
        amount,
        category: b.category,
        note,
        ...(receipt ? { receipt } : {}),
      },
    };
  }
  if (method === "emergency") {
    const amount = amountOf(b.amount, DEMO_CAP.pay);
    if (typeof amount === "string") return no(amount);
    const payee = payeeOf(b.to, demo, facts);
    if (!payee) return no(WHICH_PAYEE);
    const note = noteOf(b.note);
    if (note === null) return no("the note is too long");
    return { ok: true, call: { method, signer: me.addr, to: payee.addr, amount, note } };
  }
  if (method === "log_care") {
    if (me.role === 1) return no("care is logged by the person who gave it");
    if (typeof b.kind !== "string" || !CARE_KINDS.includes(b.kind)) return no("unknown kind of care");
    const minutes = b.minutes;
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
      return no("minutes must be between 1 and 1440");
    const note = noteOf(b.note);
    if (note === null) return no("the note is too long");
    return { ok: true, call: { method, signer: me.addr, kind: b.kind, minutes, note } };
  }
  if (method === "propose") {
    const change = demoChange(b.change, demo, facts);
    if (typeof change === "string") return no(change);
    return { ok: true, call: { method, signer: me.addr, change } };
  }
  if (method === "vote") {
    if (me.role === 1) return no("Mama doesn't vote on her own rules");
    if (typeof b.id !== "string" || !/^\d{1,10}$/.test(b.id)) return no("which proposal?");
    if (typeof b.yes !== "boolean") return no("vote yes or no");
    return { ok: true, call: { method, signer: me.addr, id: BigInt(b.id), yes: b.yes } };
  }
  // approve, decline, cancel, release
  if (typeof b.billId !== "string" || !/^\d{1,10}$/.test(b.billId)) return no("which bill?");
  if ((method === "approve" || method === "decline") && me.role === 1)
    return no("Mama can't approve her own family's holds");
  return {
    ok: true,
    call: {
      method: method as "approve" | "decline" | "cancel" | "release",
      signer: me.addr,
      billId: BigInt(b.billId),
    },
  };
}

const WHICH_PAYEE = "choose one of the demo payees, the test anchor, or a bank account at it";
const MAX_NAME = 40;

/** A demo payee, or someone paid through the test anchor under the name the visitor gave them. */
function payeeOf(addr: unknown, demo: DemoInfo, facts: DemoFacts, name?: unknown) {
  const known = demo.payees.find((p) => p.addr === addr);
  if (known) return known;
  if (typeof addr !== "string" || !facts.atAnchor(addr)) return null;
  const given = typeof name === "string" ? name.trim() : "";
  return { addr, name: given.length > 0 && given.length <= MAX_NAME ? given : "Bank account" };
}

function noteOf(v: unknown): string | null {
  const note = typeof v === "string" ? v.trim() : "";
  return note.length > MAX_NOTE ? null : note;
}

/** A payee's own monthly limit: "0" for none, up to the demo's limit range. */
function payeeLimitOf(v: unknown): bigint | string {
  if (v === undefined || v === "0") return 0n;
  return amountOf(v, LIMIT_RANGE[1]);
}

/** The rule changes the demo allows: trust or untrust a demo payee, Mama's limits, the reserve. */
function demoChange(v: unknown, demo: DemoInfo, facts: DemoFacts): Change | string {
  if (!v || typeof v !== "object") return "which change?";
  const c = v as Record<string, unknown>;
  switch (c.kind) {
    case "trust":
    case "untrust": {
      const payee = payeeOf(c.payee, demo, facts, c.name);
      if (!payee) return WHICH_PAYEE;
      if (c.kind === "untrust") return { tag: "RemovePayee", values: [payee.addr] };
      const limit = payeeLimitOf(c.limit);
      if (typeof limit === "string") return limit;
      return { tag: "TrustPayee", values: [payee.addr, payee.name, limit] };
    }
    case "payeelim": {
      const payee = payeeOf(c.payee, demo, facts);
      if (!payee) return WHICH_PAYEE;
      const limit = payeeLimitOf(c.limit);
      if (typeof limit === "string") return limit;
      return { tag: "SetPayeeLimit", values: [payee.addr, limit] };
    }
    case "emwait": {
      if (typeof c.secs !== "number" || !DEMO_WAITS.includes(c.secs))
        return "choose a wait of off, 10 minutes, 1 hour, 6 hours or 24 hours";
      return { tag: "SetEmergencyWait", values: [BigInt(c.secs)] };
    }
    case "limits": {
      const spender = demo.members.find((m) => m.addr === c.member && m.role !== 0);
      if (!spender) return "limits are set for Mama or the carer";
      const day = amountOf(c.day, LIMIT_RANGE[1]);
      const period = amountOf(c.period, LIMIT_RANGE[1]);
      if (typeof day === "string") return day;
      if (typeof period === "string") return period;
      if (day < LIMIT_RANGE[0] || period < day)
        return "the month limit must be at least the day limit (5 USDC or more)";
      return { tag: "SetLimits", values: [spender.addr, day, period] };
    }
    case "reserve": {
      if (c.amount === "0") return { tag: "SetReserve", values: [0n] };
      const amount = amountOf(c.amount, RESERVE_MAX);
      if (typeof amount === "string") return amount;
      return { tag: "SetReserve", values: [amount] };
    }
    default:
      return "the demo can vote on payees, payee limits, limits, the reserve and the emergency wait";
  }
}

export interface ChainOpts {
  rpcUrl: string;
  passphrase: string;
}

/**
 * Builds the pot call for `call`, signs the member's auth entry with their demo
 * key, and returns the host function and auth as base64 XDR, ready for Channels.
 * Simulation runs without a source account, so the member's authorization comes
 * back as an address credential the member signs, as a wallet would.
 */
export async function signDemoCall(
  pot: string,
  call: DemoCall,
  kp: Keypair,
  o: ChainOpts,
): Promise<{ func: string; auth: string[] }> {
  const client = new Client({ contractId: pot, rpcUrl: o.rpcUrl, networkPassphrase: o.passphrase });
  const latest = async () => (await new rpc.Server(o.rpcUrl).getLatestLedger()).sequence;
  const tx = await buildDemoCall(client, call, latest);
  // A refused simulation has no auth to sign; pass on the network's reason instead.
  if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) throw new Error(tx.simulation.error);
  const { signAuthEntry } = contract.basicNodeSigner(kp, o.passphrase);
  await tx.signAuthEntries({ address: kp.publicKey(), signAuthEntry });
  const op = tx.built?.operations[0] as
    | { type: string; func: xdr.HostFunction; auth?: xdr.SorobanAuthorizationEntry[] }
    | undefined;
  if (op?.type !== "invokeHostFunction") throw new Error("could not build the demo call");
  return { func: op.func.toXDR("base64"), auth: (op.auth ?? []).map((a) => a.toXDR("base64")) };
}

async function buildDemoCall(client: Client, call: DemoCall, latestLedger: () => Promise<number>) {
  switch (call.method) {
    case "contribute":
      return client.contribute({ from: call.signer, amount: call.amount });
    case "give_monthly":
      return client.give_monthly({
        by: call.signer,
        amount: call.amount,
        months: MONTHS,
        until_ledger: permissionUntil(await latestLedger()),
      });
    case "stop_monthly":
      return client.stop_monthly({ by: call.signer });
    case "pay":
      return client.pay({
        spender: call.signer,
        to: call.to,
        amount: call.amount,
        category: call.category,
        note: call.note,
        receipt: call.receipt ? Buffer.from(call.receipt, "hex") : undefined,
      });
    case "approve":
      return client.approve({ approver: call.signer, bill_id: call.billId });
    case "decline":
      return client.decline({ by: call.signer, bill_id: call.billId });
    case "cancel":
      return client.cancel({ by: call.signer, bill_id: call.billId });
    case "release":
      return client.release({ by: call.signer, bill_id: call.billId });
    case "emergency":
      return client.emergency({ requester: call.signer, to: call.to, amount: call.amount, note: call.note });
    case "log_care":
      return client.log_care({ by: call.signer, kind: call.kind, minutes: call.minutes, note: call.note });
    case "propose":
      return client.propose({ by: call.signer, change: call.change });
    case "vote":
      return client.vote({ by: call.signer, id: call.id, yes: call.yes });
  }
}
