import { depositFromEvent, type RawEvent } from "@carepot/core";
import { scValToNative, xdr } from "@stellar/stellar-sdk";

/** One row of a pot's activity, decoded from a chain event. */
export interface Activity {
  eventId: string;
  pot: string;
  ledger: number;
  at: string;
  tx: string;
  kind: "deposit" | "contributed" | "paid" | "held" | "approved" | "declined" | "cancelled";
  /** deposit: sender; contributed: member; paid/held: requester; others: who acted. */
  actor: string;
  muxId: bigint | null;
  to: string | null;
  amount: bigint | null;
  billId: bigint | null;
  category: string | null;
  /** held: hold reason; paid: whether it needed approval; approved: approvals so far. */
  detail: number | boolean | null;
}

const decode = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64"));
const POT_EVENTS = new Set(["contributed", "paid", "held", "approved", "declined", "cancelled"]);

/**
 * Decodes an event that concerns `pot`: a transfer of the pot's own token into
 * it, or one of the pot's own events. Anything else (other tokens, other
 * contracts copying the pot's topics, money leaving the pot) returns null.
 * Money out is recorded from the pot's `paid` event, which carries the category.
 */
export function activityFromEvent(e: RawEvent, pot: string, token: string): Activity | null {
  const base = { eventId: e.id, pot, ledger: e.ledger, at: e.ledgerClosedAt, tx: e.txHash };
  const none = { muxId: null, to: null, amount: null, billId: null, category: null, detail: null };
  if (e.contractId === token) {
    const d = depositFromEvent(e, pot);
    if (!d) return null;
    return { ...base, ...none, kind: "deposit", actor: d.from, muxId: d.muxId, amount: d.amount };
  }
  if (e.contractId !== pot || e.type !== "contract" || e.topic.length < 2) return null;
  const topics = e.topic.map(decode);
  const name = topics[0];
  if (typeof name !== "string" || !POT_EVENTS.has(name)) return null;
  const v = decode(e.value) as Record<string, unknown>;
  const big = (x: unknown) => (x === undefined || x === null ? null : BigInt(x as bigint));
  switch (name) {
    case "contributed":
      return { ...base, ...none, kind: name, actor: String(topics[1]), amount: big(v.amount) };
    case "paid":
    case "held":
      return {
        ...base,
        kind: name,
        actor: String(topics[2]),
        muxId: null,
        to: String(v.to),
        amount: big(v.amount),
        billId: big(topics[1]),
        category: String(v.category),
        detail: name === "paid" ? Boolean(v.approved) : Number(v.reason),
      };
    case "approved":
      return {
        ...base,
        ...none,
        kind: name,
        actor: String(topics[2]),
        billId: big(topics[1]),
        detail: Number(v.approvals),
      };
    default:
      return {
        ...base,
        ...none,
        kind: name as Activity["kind"],
        actor: String(topics[2]),
        billId: big(topics[1]),
      };
  }
}
