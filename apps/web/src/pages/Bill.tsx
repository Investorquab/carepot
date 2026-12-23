import { useAction } from "../components/Action";
import { BillCard } from "../components/BillCard";
import { Feed } from "../components/Feed";
import { Problem, Shell, Waiting } from "../components/Shell";
import { BILL } from "../lib/api";
import { namer, useMember, usePot, useRefresh, viewerCurrency } from "../lib/hooks";

const ANSWERED: Record<number, string> = {
  [BILL.Paid]: "paid",
  [BILL.Declined]: "declined",
  [BILL.Cancelled]: "cancelled",
};

const BILL_ROWS = ["held", "approved", "declined", "cancelled", "paid"];

/** One bill, which is where a ringing phone or a WhatsApp message leads. */
export function Bill({ id, billId }: { id: string; billId: string }) {
  const { pot, bills, ledger, rates } = usePot(id);
  const me = useMember(pot.data);
  const refresh = useRefresh(id);
  const { run, sheet, busy } = useAction(refresh);
  if (!pot.data || !bills.data) return <Waiting id={id} on={pot.data ? bills : pot} what="the bill" />;
  const bill = bills.data.find((b) => b.id === billId);
  const name = namer(pot.data, bills.data);
  const currency = viewerCurrency(me, rates.data);
  // Votes have numbers of their own, so a row belongs to this bill by its kind too.
  const history = (ledger.data ?? []).filter(
    (r) => BILL_ROWS.includes(r.kind) && String(r.billId) === billId,
  );
  return (
    <Shell potId={id} potName={pot.data.name}>
      <div className="narrow stack">
        {bill && (
          <h1>
            {bill.status === BILL.Held
              ? `${name(bill.requester)} needs a yes`
              : `Bill ${bill.id}, ${ANSWERED[bill.status] ?? ""}`}
          </h1>
        )}
        {bill ? (
          <BillCard
            bill={bill}
            pot={pot.data}
            bills={bills.data}
            me={me}
            name={name}
            currency={currency}
            rates={rates.data}
            run={run}
            busy={busy}
          />
        ) : (
          <Problem>There's no bill {billId} in this pot.</Problem>
        )}
        {history.length > 0 && (
          <section className="card stack" aria-labelledby="history-h">
            <h2 id="history-h">What happened</h2>
            <Feed rows={history} pot={pot.data} name={name} currency={currency} rates={rates.data} />
          </section>
        )}
      </div>
      {sheet}
    </Shell>
  );
}
