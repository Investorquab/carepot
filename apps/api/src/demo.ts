import { readFileSync } from "node:fs";
import { toUnits } from "@carepot/core";
import { Client } from "@carepot/pot-client";
import { contract, Keypair, StrKey, type xdr } from "@stellar/stellar-sdk";

/**
 * The demo family. Judges and visitors act as any member of one testnet pot
 * without a wallet: the server holds the demo members' testnet keys, signs the
 * member's authorization for the chosen action and sends it through OZ Channels
 * (fees sponsored), exactly like a passkey wallet's request. Only that one pot,
 * only family actions, only small amounts, only to the demo payees.
 */

export interface DemoSecrets {
  pot: string;
  fromLedger?: number;
  members: { name: string; secret: string }[];
  payees: { name: string; secret: string }[];
}

export interface DemoPerson {
  name: string;
  addr: string;
  role: number;
}

export interface DemoInfo {
  pot: string;
  members: DemoPerson[];
  payees: { name: string; addr: string }[];
}

export const DEMO_METHODS = ["contribute", "pay", "approve", "decline", "cancel"] as const;
export type DemoMethod = (typeof DEMO_METHODS)[number];
export const CATEGORIES = ["medicine", "hospital", "food", "bills", "school", "transport", "other"];
export const DEMO_CAP: Record<"contribute" | "pay", bigint> = {
  contribute: toUnits("25"),
  pay: toUnits("50"),
};
const MAX_NOTE = 140;

export type DemoCall =
  | { method: "contribute"; signer: string; amount: bigint }
  | { method: "pay"; signer: string; to: string; amount: bigint; category: string; note: string }
  | { method: "approve" | "decline" | "cancel"; signer: string; billId: bigint };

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
export function checkDemoAct(body: unknown, demo: DemoInfo): DemoCheck {
  if (!body || typeof body !== "object") return no("expected a JSON body");
  const b = body as Record<string, unknown>;
  const method = b.method;
  if (typeof method !== "string" || !(DEMO_METHODS as readonly string[]).includes(method))
    return no("unknown action");
  const me = demo.members.find((m) => m.addr === b.as);
  if (!me) return no("choose a member of the demo family");

  if (method === "contribute") {
    if (me.role !== 0) return no("only siblings add money in the demo");
    const amount = amountOf(b.amount, DEMO_CAP.contribute);
    if (typeof amount === "string") return no(amount);
    return { ok: true, call: { method, signer: me.addr, amount } };
  }
  if (method === "pay") {
    if (me.role === 0) return no("in the demo, Mama or the carer pays bills");
    const amount = amountOf(b.amount, DEMO_CAP.pay);
    if (typeof amount === "string") return no(amount);
    const payee = demo.payees.find((p) => p.addr === b.to);
    if (!payee) return no("choose one of the demo payees");
    if (typeof b.category !== "string" || !CATEGORIES.includes(b.category)) return no("unknown category");
    const note = typeof b.note === "string" ? b.note.trim() : "";
    if (note.length > MAX_NOTE) return no("the note is too long");
    return {
      ok: true,
      call: { method, signer: me.addr, to: payee.addr, amount, category: b.category, note },
    };
  }
  // approve, decline, cancel
  if (typeof b.billId !== "string" || !/^\d{1,10}$/.test(b.billId)) return no("which bill?");
  if (method !== "cancel" && me.role === 1) return no("Mama can't approve her own family's holds");
  return {
    ok: true,
    call: { method: method as "approve" | "decline" | "cancel", signer: me.addr, billId: BigInt(b.billId) },
  };
}

export interface LoadedDemo {
  info: DemoInfo;
  keys: Map<string, Keypair>;
}

/** Reads the demo key file and the members' roles from the pot. Never logs a secret. */
export async function loadDemo(
  path: string,
  roles: (pot: string) => Promise<{ addr: string; role: number }[]>,
): Promise<LoadedDemo & { fromLedger?: number }> {
  const s = JSON.parse(readFileSync(path, "utf8")) as DemoSecrets;
  if (!StrKey.isValidContract(s.pot)) throw new Error("demo file: bad pot id");
  const keys = new Map<string, Keypair>();
  const onChain = await roles(s.pot);
  const members: DemoPerson[] = s.members.map((m) => {
    const kp = Keypair.fromSecret(m.secret);
    keys.set(kp.publicKey(), kp);
    const role = onChain.find((x) => x.addr === kp.publicKey())?.role;
    if (role === undefined) throw new Error(`demo file: ${m.name} is not in the pot`);
    return { name: m.name, addr: kp.publicKey(), role };
  });
  const payees = s.payees.map((p) => ({ name: p.name, addr: Keypair.fromSecret(p.secret).publicKey() }));
  return { info: { pot: s.pot, members, payees }, keys, fromLedger: s.fromLedger };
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
  const tx =
    call.method === "contribute"
      ? await client.contribute({ from: call.signer, amount: call.amount })
      : call.method === "pay"
        ? await client.pay({
            spender: call.signer,
            to: call.to,
            amount: call.amount,
            category: call.category,
            note: call.note,
            receipt: undefined,
          })
        : call.method === "approve"
          ? await client.approve({ approver: call.signer, bill_id: call.billId })
          : call.method === "decline"
            ? await client.decline({ by: call.signer, bill_id: call.billId })
            : await client.cancel({ by: call.signer, bill_id: call.billId });

  const { signAuthEntry } = contract.basicNodeSigner(kp, o.passphrase);
  await tx.signAuthEntries({ address: kp.publicKey(), signAuthEntry });
  const op = tx.built?.operations[0] as
    | { type: string; func: xdr.HostFunction; auth?: xdr.SorobanAuthorizationEntry[] }
    | undefined;
  if (op?.type !== "invokeHostFunction") throw new Error("could not build the demo call");
  return { func: op.func.toXDR("base64"), auth: (op.auth ?? []).map((a) => a.toXDR("base64")) };
}
