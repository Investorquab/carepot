import type { Currency } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { BILL, type BillView, HOLD, type MemberView, type PotView, type Rates, ROLE } from "../lib/api";
import { ago, categoryLabel } from "../lib/hooks";
import { show } from "../lib/money";
import { waitText } from "../lib/rules";
import { emergencyLeft, send } from "../lib/wallet";
import type { Outcome } from "./Action";
import { Receipt } from "./Receipt";

const WHY: Record<number, string> = {
  [HOLD.OverDayLimit]: "It's over today's limit.",
  [HOLD.OverPeriodLimit]: "It's over this month's limit.",
  [HOLD.ToMember]: "It pays a family member, so the others decide.",
  [HOLD.NewPayee]: "It pays someone the family hasn't trusted yet.",
  [HOLD.UsesReserve]: "It would dip into the emergency reserve.",
  [HOLD.Emergency]: "Emergency. One yes from anyone else pays it at once.",
};
/** An emergency to a payee the family hasn't trusted, bigger than the reserve has left for one-yes emergencies. */
const BIG_EMERGENCY = (n: number) =>
  `Emergency to someone the family hasn't trusted, bigger than the reserve allows on one yes, so it needs ${n} approvals.`;
const STATUS = ["Waiting for the family", "Paid", "Declined", "Cancelled"];

export function BillCard({
  bill,
  pot,
  me,
  name,
  currency,
  rates,
  run,
  busy,
}: {
  bill: BillView;
  pot: PotView;
  me: MemberView | null;
  name: (a: string) => string;
  currency: Currency;
  rates: Rates | undefined;
  /** From the page's useAction, so the result sheet outlives this card once the bill settles. */
  run: (title: string, fn: () => Promise<Outcome>) => void;
  busy: boolean;
}) {
  const held = bill.status === BILL.Held;
  const emergency = bill.reason === HOLD.Emergency;
  const trusted = (pot.payees ?? []).some((p) => p.addr === bill.to);
  // An emergency pays on the first yes when it goes to a trusted payee, or fits
  // what the reserve has left this period for one-yes emergencies; otherwise
  // it needs the family's usual approvals.
  const left = useQuery({
    queryKey: ["emergency-left", pot.id],
    queryFn: () => emergencyLeft(pot.id),
    enabled: held && emergency && !trusted,
  });
  const quick = emergency && (trusted || (left.data !== undefined && BigInt(bill.amount) <= left.data));
  const needed = quick ? 1 : pot.config.approvalsNeeded;
  const canDecide =
    held &&
    me &&
    me.role !== ROLE.Parent &&
    me.addr !== bill.requester &&
    me.addr !== bill.to &&
    !bill.approvals.includes(me.addr);
  const canCancel = held && me?.addr === bill.requester;
  // An emergency to a trusted payee that nobody answers pays itself after the family's wait.
  const wait = pot.config.emergencyWait ?? 0;
  const selfPays = held && emergency && wait > 0 && trusted;
  const dueAt = bill.createdAt + wait;
  const due = selfPays && Date.now() / 1000 >= dueAt;
  const paidItself =
    bill.status === BILL.Paid && emergency && bill.approvals.length === 0 && bill.settledAt >= dueAt;
  const id = BigInt(bill.id);
  const amount = show(bill.amount, currency, rates);

  const approve = () =>
    run("Approving", async () => {
      const r = await send((p) => p.approve({ approver: me?.addr ?? "", bill_id: id }), pot.id, {
        method: "approve",
        billId: bill.id,
      });
      const paid = r.result === BILL.Paid;
      return {
        title: paid ? "Approved and paid" : "Approved",
        detail: paid
          ? `${amount} went to ${name(bill.to)}.`
          : `It needs ${needed - bill.approvals.length - 1} more approval.`,
        hash: r.hash,
      };
    });
  const decline = () =>
    run("Declining", async () => {
      const r = await send((p) => p.decline({ by: me?.addr ?? "", bill_id: id }), pot.id, {
        method: "decline",
        billId: bill.id,
      });
      return {
        title: "Declined",
        detail: `${name(bill.requester)} will see that the family said no.`,
        hash: r.hash,
        tone: "held",
      };
    });
  const release = () =>
    run("Sending the emergency payment", async () => {
      const r = await send((p) => p.release({ by: me?.addr ?? "", bill_id: id }), pot.id, {
        method: "release",
        billId: bill.id,
      });
      return {
        title: "Paid",
        detail: `Nobody answered in ${waitText(wait)}, so ${amount} went to ${name(bill.to)} from the reserve, as the family agreed.`,
        hash: r.hash,
      };
    });
  const cancel = () =>
    run("Cancelling", async () => {
      const r = await send((p) => p.cancel({ by: me?.addr ?? "", bill_id: id }), pot.id, {
        method: "cancel",
        billId: bill.id,
      });
      return { title: "Cancelled", hash: r.hash, tone: "held" };
    });

  return (
    <article
      className={`bill stack ${held ? "held" : ""} ${held && emergency ? "urgent" : ""}`}
      aria-labelledby={`bill-${bill.id}`}
    >
      <div className="spread">
        <span className={`tag ${["held", "paid", "declined", "cancelled"][bill.status]}`}>
          {held && emergency ? "Emergency" : STATUS[bill.status]}
        </span>
        <span className="muted small">
          Bill {bill.id} · {ago(bill.createdAt)}
        </span>
      </div>
      <div>
        <div id={`bill-${bill.id}`} className="big num">
          {amount}
        </div>
        <p>
          <b>{name(bill.requester)}</b> wants to pay <b>{name(bill.to)}</b> for{" "}
          {categoryLabel(bill.category).toLowerCase()}.
        </p>
        {bill.note && <p className="muted">“{bill.note}”</p>}
        {bill.receipt && <Receipt pot={pot.id} hash={bill.receipt} />}
      </div>
      {held && (
        <p>
          {emergency && !quick && left.data !== undefined && pot.config.approvalsNeeded > 1
            ? BIG_EMERGENCY(pot.config.approvalsNeeded)
            : (WHY[bill.reason] ?? "The family has been asked.")}
        </p>
      )}
      {selfPays && (
        <p className="small" data-testid="self-pays">
          {due
            ? `Nobody answered in ${waitText(wait)}. Anyone in the family can now send it from the reserve.`
            : `If nobody approves or declines it by ${new Date(dueAt * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}, it pays itself from the reserve.`}
        </p>
      )}
      {paidItself && (
        <p className="small muted">Nobody answered in time, so it paid itself, as the family agreed.</p>
      )}
      {held && (
        <p className="small muted">
          {bill.approvals.length} of {needed} approval{needed === 1 ? "" : "s"}
          {bill.approvals.length ? `: ${bill.approvals.map(name).join(", ")}` : ""}
        </p>
      )}
      {canDecide && (
        <div className="bill-actions">
          <button type="button" className="btn ok" onClick={approve} disabled={busy}>
            Approve
          </button>
          <button type="button" className="btn secondary" onClick={decline} disabled={busy}>
            Decline
          </button>
        </div>
      )}
      {due && me && (
        <button type="button" className="btn urgent block" onClick={release} disabled={busy}>
          Send it now
        </button>
      )}
      {canCancel && (
        <button type="button" className="btn secondary" onClick={cancel} disabled={busy}>
          Cancel this request
        </button>
      )}
    </article>
  );
}
