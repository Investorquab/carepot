import type { Currency } from "@carepot/core";
import type { MonthlyView, Rates } from "../lib/api";
import { onDay } from "../lib/hooks";
import { show } from "../lib/money";

/** The monthly payment that is running: what goes in next, and the way to stop it. */
export function Monthly({
  monthly,
  have,
  currency,
  rates,
  busy,
  onStop,
}: {
  monthly: MonthlyView;
  /** What the giver's account holds; null while that isn't known. */
  have: bigint | null;
  currency: Currency;
  rates: Rates | undefined;
  busy: boolean;
  onStop: () => void;
}) {
  const amount = show(monthly.amount, currency, rates);
  const due = monthly.next * 1000 <= Date.now();
  const short = have !== null && have < BigInt(monthly.amount);
  return (
    <section className="card stack" aria-labelledby="monthly-h" data-testid="monthly">
      <h2 id="monthly-h">Your monthly payment</h2>
      {due ? (
        <p className={short ? "note error" : "num"}>
          <b className="num">{amount}</b>{" "}
          {short
            ? "is due, but your Carepot account holds less than that. Once it has enough, the payment goes in by itself."
            : "is due, and goes in by itself in a few minutes."}
        </p>
      ) : (
        <p className="num">
          <b>{amount}</b> goes in by itself <b>{onDay(monthly.next)}</b>.{" "}
          {monthly.left === 1 ? "That's the last one." : `${monthly.left} more to go.`}
          {short && " Your Carepot account holds less than that now, so add to it before then."}
        </p>
      )}
      <button type="button" className="btn secondary" disabled={busy} onClick={onStop}>
        Stop it
      </button>
    </section>
  );
}
