import { createHash } from "node:crypto";
import {
  type Bill,
  type Change,
  Client,
  type Config,
  HoldReason,
  type MemberInput,
  type Payee,
} from "@carepot/pot-client";
import { Address, type Keypair, nativeToScVal, Operation, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { BillView, ProposalView } from "./app.js";
import { retry, server, TESTNET, waitFor } from "./chain.js";
import type { Done, Payers } from "./payers.js";

/** Reads straight from a pot contract, by simulation. */
export const potClient = (pot: string) =>
  new Client({ contractId: pot, rpcUrl: TESTNET.rpcUrl, networkPassphrase: TESTNET.passphrase });

export interface PotArgs {
  token: string;
  config: Config;
  members: MemberInput[];
  payees: Payee[];
}

/** The longest the network keeps an entry without it being used: 180 days of ledgers. */
const MAX_TTL = 3_110_399;

/**
 * Makes sure the network has the pot code `hash`, uploading `wasm()` if not, and
 * that it stays there for as long as the network allows. Returns true if it was
 * uploaded.
 */
export async function putCode(
  payers: Payers,
  hash: string,
  wasm: () => Buffer | null | undefined,
): Promise<boolean> {
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") }));
  const found = await retry(() => server.getLedgerEntries(key));
  if (found.entries.length) return false;
  const code = wasm();
  if (!code) throw new Error(`the network doesn't have the pot code ${hash || "(none set)"}`);
  if (createHash("sha256").update(code).digest("hex") !== hash) throw new Error("this isn't that pot code");
  await payers.send(Operation.uploadContractWasm({ wasm: code }));
  await payers.send(Operation.extendFootprintTtl({ extendTo: MAX_TTL }), [], [key]);
  return true;
}

/**
 * Creates a pot from code the network already has. Whoever pays the fee is
 * named as its creator, which means nothing afterwards: a pot has no owner.
 */
export async function createPot(payers: Payers, wasmHash: string, args: PotArgs) {
  // The spec is the same for every pot; the address here is only a placeholder.
  const { spec } = potClient(args.token);
  const done = await payers.send((payer) =>
    Operation.createCustomContract({
      address: Address.fromString(payer),
      wasmHash: Buffer.from(wasmHash, "hex"),
      constructorArgs: spec.funcArgsToScVals("__constructor", args),
    }),
  );
  if (!done.value) throw new Error("the network gave no address for the new pot");
  return { pot: String(scValToNative(done.value)), fromLedger: done.ledger, hash: done.hash };
}

/** Calls a pot as one of its members, whose key this server holds (the demo families). */
export function callPot(
  payers: Payers,
  pot: string,
  member: Keypair,
  fn: string,
  args: Record<string, unknown>,
): Promise<Done> {
  const { spec } = potClient(pot);
  return payers.send(
    Operation.invokeContractFunction({ contract: pot, function: fn, args: spec.funcArgsToScVals(fn, args) }),
    [member],
  );
}

/**
 * Keeps all a pot has on the network for as long as the network allows, about 180
 * days, without anybody using it. `txs` are its transactions: what they touched is
 * what there is to keep. It costs rent and needs no member's signature. Returns
 * the ledger until which everything is there.
 */
export async function keepPot(payers: Payers, pot: string, token: string, txs: string[]): Promise<number> {
  const keys = new Map<string, xdr.LedgerKey>();
  const itsBalance = nativeToScVal(["Balance", pot], { type: ["symbol", "address"] }).toXDR("base64");
  for (const hash of txs) {
    const { envelopeXdr } = await waitFor(hash);
    const ext = envelopeXdr.type === "envelopeTypeTx" ? envelopeXdr.v1.tx.ext : null;
    if (ext?.type !== "sorobanData") continue;
    const { readOnly, readWrite } = ext.sorobanData.resources.footprint;
    for (const key of [...readOnly, ...readWrite]) {
      if (key.type === "contractData") {
        const at = Address.fromScAddress(key.contractData.contract).toString();
        const money = at === token && key.contractData.key.toXDR("base64") === itsBalance;
        if ((at !== pot && !money) || key.contractData.durability.name !== "persistent") continue;
      } else if (key.type !== "contractCode") continue;
      keys.set(key.toXDR("base64"), key);
    }
  }
  // Calls also look for things that aren't there, such as a limit nobody set.
  const read = (ks: xdr.LedgerKey[]) => retry(() => server.getLedgerEntries(...ks));
  const there = (await read([...keys.values()])).entries.map((e) => e.key);
  await payers.send(Operation.extendFootprintTtl({ extendTo: MAX_TTL }), [], there);
  return Math.min(...(await read(there)).entries.map((e) => e.liveUntilLedgerSeq ?? 0));
}

/** The parts of the pot client these reads use. */
export type PotReader = Pick<
  Client,
  "info" | "bills" | "proposals" | "emergency_approvals" | "emergency_left" | "votes_needed"
>;

type Info = Awaited<ReturnType<Client["info"]>>["result"];
const ROLE_PARENT = 1;
const HELD = 0;
const OPEN = 0;

const majority = (info: Info) =>
  Math.floor(info.members.filter((m) => m.role !== ROLE_PARENT).length / 2) + 1;

/**
 * How many people must say yes to a held bill. For an emergency the contract
 * works it out, because it depends on what is left of the payee's own limit and
 * of the reserve. Pots made before v0.4.0 can't be asked: they pay an emergency
 * on one yes when the payee is trusted or the amount fits in the reserve.
 */
export async function billNeeds(pot: PotReader, info: Info, b: Pick<Bill, "reason" | "to" | "amount">) {
  const usual = info.config.approvals_needed;
  if (b.reason !== HoldReason.Emergency || usual === 1) return usual;
  try {
    return (await pot.emergency_approvals({ to: b.to, amount: b.amount })).result;
  } catch {
    if (info.payees.some((p) => p.addr === b.to)) return 1;
    const left = await pot
      .emergency_left()
      .then((r) => r.result)
      .catch(() => 0n);
    return b.amount <= left ? 1 : usual;
  }
}

/** How many yes votes a rule change needs. Before v0.4.0 it was always a majority. */
export async function changeNeeds(pot: PotReader, info: Info, change: Change): Promise<number> {
  try {
    return (await pot.votes_needed({ change })).result;
  } catch {
    return majority(info);
  }
}

/** Up to `limit` bills from `fromId` on, or the latest ones when it is null. */
export async function readBills(
  pot: string,
  fromId: bigint | null,
  limit: number,
  client: PotReader = potClient(pot),
): Promise<BillView[]> {
  const info = (await client.info()).result;
  const next = info.next_bill_id;
  const from = fromId ?? (next > BigInt(limit) ? next - BigInt(limit) : 1n);
  const { result } = await client.bills({ from_id: from, limit });
  return Promise.all(
    result.map(async (b) => ({
      id: b.id.toString(),
      requester: b.requester,
      to: b.to,
      amount: b.amount.toString(),
      category: b.category,
      note: b.note,
      receipt: b.receipt ? Buffer.from(b.receipt).toString("hex") : null,
      status: b.status,
      reason: b.reason,
      approvals: b.approvals,
      needs: b.status === HELD ? await billNeeds(client, info, b) : null,
      createdAt: Number(b.created_at),
      settledAt: Number(b.settled_at),
    })),
  );
}

export function changeView(c: Change): ProposalView["change"] {
  switch (c.tag) {
    case "SetLimits":
      return {
        kind: "limits",
        member: c.values[0],
        day: c.values[1].toString(),
        period: c.values[2].toString(),
      };
    case "SetWeight":
      return { kind: "weight", member: c.values[0], weight: c.values[1] };
    case "TrustPayee":
      return { kind: "trust", payee: c.values[0], name: c.values[1], limit: c.values[2].toString() };
    case "SetPayeeLimit":
      return { kind: "payeelim", payee: c.values[0], limit: c.values[1].toString() };
    case "SetEmergencyWait":
      return { kind: "emwait", secs: Number(c.values[0]) };
    case "RemovePayee":
      return { kind: "untrust", payee: c.values[0] };
    case "SetReserve":
      return { kind: "reserve", amount: c.values[0].toString() };
    case "SetApprovals":
      return { kind: "approvals", n: c.values[0] };
    case "AddMember":
      return { kind: "add", member: c.values[0].addr, name: c.values[0].name, role: c.values[0].role };
    case "RemoveMember":
      return { kind: "remove", member: c.values[0] };
  }
}

/** The last 20 proposals, newest last. */
export async function readProposals(
  pot: string,
  client: PotReader = potClient(pot),
): Promise<ProposalView[]> {
  const info = (await client.info()).result;
  const next = info.next_proposal_id;
  if (next <= 1n) return [];
  const { result } = await client.proposals({ from_id: next > 20n ? next - 20n : 1n, limit: 20 });
  return Promise.all(
    result.map(async (p) => ({
      id: p.id.toString(),
      by: p.by,
      change: changeView(p.change),
      yes: p.yes,
      no: p.no,
      needs: p.status === OPEN ? await changeNeeds(client, info, p.change) : null,
      status: p.status,
      createdAt: Number(p.created_at),
      closesAt: Number(p.closes_at),
      settledAt: Number(p.settled_at),
    })),
  );
}

/**
 * Answers repeats of the same question from the first answer for `ms`, and lets
 * people who ask at the same moment share one answer. Every open phone in a
 * family asks every few seconds; the network needs to hear it once.
 */
export function shared<A extends unknown[], T>(
  fn: (...a: A) => Promise<T>,
  ms: number,
  now: () => number = Date.now,
): ((...a: A) => Promise<T>) & { forget(): void } {
  const kept = new Map<string, { at: number; answer: Promise<T> }>();
  const ask = (...a: A) => {
    const key = a.map(String).join(" ");
    const k = kept.get(key);
    if (k && now() - k.at < ms) return k.answer;
    if (kept.size > 1000) for (const [x, v] of kept) if (now() - v.at >= ms) kept.delete(x);
    const answer = fn(...a);
    kept.set(key, { at: now(), answer });
    answer.catch(() => kept.delete(key));
    return answer;
  };
  /** Something changed: the next question goes to the network. */
  return Object.assign(ask, { forget: () => kept.clear() });
}
