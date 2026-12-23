import { useAction } from "../components/Action";
import { BillCard } from "../components/BillCard";
import { Problem, Shell, Waiting } from "../components/Shell";
import { namer, useMember, usePot, useRefresh, viewerCurrency } from "../lib/hooks";

export function Bill({ id, billId }: { id: string; billId: string }) {
  const { pot, bills, rates } = usePot(id);
  const me = useMember(pot.data);
  const refresh = useRefresh(id);
  const { run, sheet, busy } = useAction(refresh);
  if (!pot.data || !bills.data) return <Waiting id={id} on={pot.data ? bills : pot} what="the bill" />;
  const bill = bills.data.find((b) => b.id === billId);
  return (
    <Shell potId={id} potName={pot.data.name}>
      <div className="narrow">
        {bill ? (
          <BillCard
            bill={bill}
            pot={pot.data}
            bills={bills.data}
            me={me}
            name={namer(pot.data, bills.data)}
            currency={viewerCurrency(me, rates.data)}
            rates={rates.data}
            run={run}
            busy={busy}
          />
        ) : (
          <Problem>There's no bill {billId} in this pot.</Problem>
        )}
      </div>
      {sheet}
    </Shell>
  );
}
