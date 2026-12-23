import type { Currency } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { api, BILL, type BillView, HOLD, type MemberView, type PotView, type Rates, ROLE } from "../lib/api";
import { ago, categoryLabel, deciders, orList } from "../lib/hooks";
import { show } from "../lib/money";
import { nameInNote, type Payee, payeeOf, short } from "../lib/payees";
import { waitText } from "../lib/rules";
import { billRequest, whatsappLink } from "../lib/share";
import { emergencyLeft, send } from "../lib/wallet";
import type { Outcome } from "./Action";
import { Receipt } from "./Receipt";

const WHY: Record<number, string> = {
  [HOLD.OverDayLimit]: "It's over today's limit.",
  [HOLD.OverPeriodLimit]: "It's over this month's limit.",
  [HOLD.ToMember]: "It pays a family member, so the others decide.",
  [HOLD.NewPayee]: "It pays someone the family hasn't trusted yet.",
  [HOLD.UsesReserve]: "It would dip into the emergency reserve.",
  [HOLD.Emergency]: "It's an emergency.",
};
const STATUS = ["Waiting for the family", "Paid", "Declined", "Cancelled"];

/** Where the money goes, and whose word it is that they are who they are. */
function PayeeLine({ payee, asker }: { payee: Payee; asker: string }) {
  const where = payee.bank ?? short(payee.addr);
  if (payee.lookalike)
    return (
      <p className="note error" data-testid="lookalike">
        Careful: this is not the {payee.lookalike} your family trusts. {asker} typed that name, and the money
        would go to another account ({where}).
      </p>
    );
  return (
    <p className="small muted" data-testid="payee-line">
      {payee.trusted ? (
        <>{payee.bank ? `Into ${payee.bank}. ` : ""}The family trusts them.</>
      ) : payee.claimed ? (
        <>
          New to this pot, paid at {where}. The name is {asker}'s; ask if you don't know them.
        </>
      ) : (
        <>Paid at {where}.</>
      )}
    </p>
  );
}

export function BillCard({
  bill,
  pot,
  bills,
  me,
  name,
  currency,
  rates,
  run,
  busy,
}: {
  bill: BillView;
  pot: PotView;
  bills: BillView[] | undefined;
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
  const payee = payeeOf(pot, bills, bill.to);
  const asker = name(bill.requester);
  // The pot itself works out how many people have to say yes.
  const needed = bill.needs ?? pot.config.approvalsNeeded;
  const canDecide =
    held &&
    me &&
    me.role !== ROLE.Parent &&
    me.addr !== bill.requester &&
    me.addr !== bill.to &&
    !bill.approvals.includes(me.addr);
  const canCancel = held && me?.addr === bill.requester;
  // An emergency to a trusted payee that nobody answers pays itself after the
  // family's wait, out of what is left of the reserve this month.
  const wait = pot.config.emergencyWait ?? 0;
  const mayRelease = held && emergency && wait > 0 && payee.trusted;
  const left = useQuery({
    queryKey: ["emergency-left", pot.id],
    queryFn: () => emergencyLeft(pot.id),
    enabled: mayRelease,
  });
  const selfPays = mayRelease && left.data !== undefined && BigInt(bill.amount) <= left.data;
  const dueAt = bill.createdAt + wait;
  const due = selfPays && Date.now() / 1000 >= dueAt;
  const paidItself =
    bill.status === BILL.Paid && emergency && bill.approvals.length === 0 && bill.settledAt >= dueAt;
  // What the test bank sent on, once it has seen the payment.
  const payouts = useQuery({
    queryKey: ["payouts", pot.id],
    queryFn: () => api.payouts(pot.id),
    enabled: bill.status === BILL.Paid && !!payee.bank,
    refetchInterval: (q) => (q.state.data?.some((x) => x.billId === bill.id) ? false : 4000),
  });
  const payout = payouts.data?.find((x) => x.billId === bill.id);
  const id = BigInt(bill.id);
  const amount = show(bill.amount, currency, rates);
  const others = deciders(pot, bill.requester)
    .filter((m) => m.addr !== bill.to && !bill.approvals.includes(m.addr))
    .map((m) => m.name);
  // "Oja Pharmacy, blood pressure drugs": the name is already in the sentence above it.
  const what =
    nameInNote(bill.note) === payee.name
      ? bill.note.slice(payee.name.length).replace(/^[\s,]+/, "")
      : bill.note;

  const approve = () =>
    run("Approving", async () => {
      const r = await send((p) => p.approve({ approver: me?.addr ?? "", bill_id: id }), pot.id, {
        method: "approve",
        billId: bill.id,
      });
      const paid = r.result === BILL.Paid;
      const more = Math.max(1, needed - bill.approvals.length - 1);
      return {
        title: paid ? "Approved and paid" : "Approved",
        detail: paid
          ? `${amount} went to ${payee.name}.`
          : `It needs ${more} more approval${more === 1 ? "" : "s"}.`,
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
        detail: `${asker} will see that the family said no.`,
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
        detail: `Nobody answered in ${waitText(wait)}, so ${amount} went to ${payee.name} from the reserve, as the family agreed.`,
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
      <div className="stack-sm">
        <div id={`bill-${bill.id}`} className="big num">
          {amount}
        </div>
        <p>
          <b>{asker}</b> {held ? "wants to pay" : bill.status === BILL.Paid ? "paid" : "wanted to pay"}{" "}
          <b>{payee.name}</b> for {categoryLabel(bill.category).toLowerCase()}.
        </p>
        {what && <p className="muted">“{what}”</p>}
        <PayeeLine payee={payee} asker={asker} />
        {bill.receipt && <Receipt pot={pot.id} hash={bill.receipt} />}
      </div>
      {payout && (
        <p className="note ok" data-testid="payout">
          ₦{payout.ngn.toLocaleString("en-NG")} sent on to {payout.label}, reference {payout.ref}.{" "}
          <span style={{ fontWeight: 400 }}>Test bank: no real naira.</span>
        </p>
      )}
      {held && (
        <p data-testid="needs">
          {WHY[bill.reason] ?? "The family has been asked."}{" "}
          {needed === 1
            ? canDecide
              ? "Your yes pays it at once."
              : `One yes from ${orList(others)} pays it at once.`
            : `It needs ${needed} approvals${emergency ? ", because it's more than one yes may send" : ""}.`}
        </p>
      )}
      {selfPays && (
        <p className="small" data-testid="self-pays">
          {due
            ? `Nobody answered in ${waitText(wait)}. Anyone in the family can now send it from the reserve.`
            : `If nobody approves or declines it by ${new Date(dueAt * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}, anyone in the family can send it from the reserve.`}
        </p>
      )}
      {paidItself && (
        <p className="small muted">
          Nobody answered in time, so it was sent from the reserve, as the family agreed.
        </p>
      )}
      {(bill.approvals.length > 0 || (held && needed > 1)) && (
        <p className="small muted">
          {held ? `${bill.approvals.length} of ${needed} approvals` : "Approved by"}
          {bill.approvals.length ? `${held ? ":" : ""} ${bill.approvals.map(name).join(", ")}` : ""}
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
        <div className="bill-actions">
          <a
            className="btn secondary"
            href={whatsappLink(
              billRequest({
                pot,
                billId: bill.id,
                asker,
                payee: payee.name,
                amount: show(bill.amount, "USD", rates),
                what,
                emergency,
              }),
            )}
            target="_blank"
            rel="noreferrer"
          >
            Ask on WhatsApp
          </a>
          <button type="button" className="btn quiet" onClick={cancel} disabled={busy}>
            Cancel this request
          </button>
        </div>
      )}
    </article>
  );
}
