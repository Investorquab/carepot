import { StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";

/**
 * W address (CAP-84, Protocol 30): a contract address plus a 64-bit id.
 * Each family member gets one on the pot; a deposit to it is a normal
 * token transfer whose event carries the id as `to_muxed_id`.
 */
export function wAddress(contractId: string, muxId: bigint | number): string {
  const id = BigInt(muxId);
  if (id < 0n || id > 0xffff_ffff_ffff_ffffn) throw new RangeError("mux id out of range");
  const raw = Buffer.alloc(40);
  raw.set(StrKey.decodeContract(contractId), 0);
  raw.writeBigUInt64BE(id, 32);
  return StrKey.encodeMuxedContract(raw);
}

export function parseWAddress(w: string): { contractId: string; muxId: bigint } {
  if (!StrKey.isValidMuxedContract(w)) throw new Error("not a W address");
  const raw = Buffer.from(StrKey.decodeMuxedContract(w));
  return { contractId: StrKey.encodeContract(raw.subarray(0, 32)), muxId: raw.readBigUInt64BE(32) };
}

/**
 * M address (SEP-23): the same idea for an ordinary account. An anchor hands
 * one out per bank account it pays, so a pot can tell its payees apart.
 */
export function mAddress(account: string, id: bigint | string): string {
  const n = BigInt(id);
  if (n < 0n || n > 0xffff_ffff_ffff_ffffn) throw new RangeError("mux id out of range");
  const raw = Buffer.alloc(40);
  raw.set(StrKey.decodeEd25519PublicKey(account), 0);
  raw.writeBigUInt64BE(n, 32);
  return StrKey.encodeMed25519PublicKey(raw);
}

export function parseMAddress(m: string): { account: string; id: bigint } {
  if (!StrKey.isValidMed25519PublicKey(m)) throw new Error("not an M address");
  const raw = Buffer.from(StrKey.decodeMed25519PublicKey(m));
  return { account: StrKey.encodeEd25519PublicKey(raw.subarray(0, 32)), id: raw.readBigUInt64BE(32) };
}

/** Can a pot pay this address? An account, a contract, or an account with an id (a bank account at an anchor). */
export function isPayee(s: unknown): s is string {
  return (
    typeof s === "string" &&
    (StrKey.isValidEd25519PublicKey(s) || StrKey.isValidContract(s) || StrKey.isValidMed25519PublicKey(s))
  );
}

/** An RPC event as returned by getEvents (base64 XDR fields). */
export interface RawEvent {
  type: string;
  ledger: number;
  ledgerClosedAt: string;
  contractId: string;
  id: string;
  txHash: string;
  topic: string[];
  value: string;
}

export interface Deposit {
  eventId: string;
  txHash: string;
  ledger: number;
  closedAt: string;
  token: string;
  from: string;
  pot: string;
  amount: bigint;
  /** The W id, or null when sent to the pot's plain C address. */
  muxId: bigint | null;
}

const decode = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64"));

/**
 * Turns a SAC `transfer` event into a deposit if it pays `potId`, else null.
 * SAC transfer topics: ["transfer", from, to, asset]; the value is either the
 * amount (i128) or, for muxed destinations, a map { amount, to_muxed_id }.
 */
export function depositFromEvent(e: RawEvent, potId: string): Deposit | null {
  if (e.type !== "contract" || e.topic.length < 3) return null;
  const [name, from, to] = e.topic.map(decode);
  if (name !== "transfer" || to !== potId) return null;
  const value = decode(e.value);
  let amount: bigint;
  let muxId: bigint | null = null;
  if (typeof value === "bigint") {
    amount = value;
  } else if (value && typeof value === "object" && "amount" in value) {
    amount = BigInt(value.amount);
    if (value.to_muxed_id !== undefined && value.to_muxed_id !== null) muxId = BigInt(value.to_muxed_id);
  } else {
    return null;
  }
  return {
    eventId: e.id,
    txHash: e.txHash,
    ledger: e.ledger,
    closedAt: e.ledgerClosedAt,
    token: e.contractId,
    from: String(from),
    pot: potId,
    amount,
    muxId,
  };
}

export function isContractId(s: string): boolean {
  return StrKey.isValidContract(s);
}
