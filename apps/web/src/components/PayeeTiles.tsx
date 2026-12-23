import type { BillView, PotView } from "../lib/api";
import { payeeOf } from "../lib/payees";

/** The people a pot can pay, as big tiles: their name, and the bank account behind it when there is one. */
export function PayeeTiles({
  pot,
  bills,
  addrs,
  value,
  onPick,
}: {
  pot: PotView;
  bills: BillView[] | undefined;
  addrs: string[];
  value: string;
  onPick: (addr: string) => void;
}) {
  return (
    <div className="payees">
      {addrs.map((addr) => {
        const p = payeeOf(pot, bills, addr);
        return (
          <button
            type="button"
            key={addr}
            className="payee"
            aria-pressed={value === addr}
            onClick={() => onPick(addr)}
          >
            <b>{p.name}</b>
            <span>{p.bank ?? (p.trusted ? "Trusted" : "")}</span>
          </button>
        );
      })}
    </div>
  );
}
