import type { Currency } from "@carepot/core";
import { useState } from "react";
import { type PayIn, startPayIn, transferArrived } from "../lib/anchor";
import { txLink } from "../lib/config";
import { unitsToDecimal } from "../lib/demo";
import { plainError } from "../lib/errors";

const MAX = 500_000_000n;

/**
 * Money in by bank transfer: the anchor takes the transfer and pays the same
 * amount in USDC to the sibling's own deposit address, so the pot records who it
 * is from. Here the bank is pretend; the USDC payment that follows is real.
 */
export function BankPayIn({
  account,
  units,
  currency,
  shown,
  onDone,
}: {
  /** The sibling's deposit address (W…). */
  account: string;
  units: bigint;
  currency: Currency;
  /** The same amount in the sibling's own money, for the button. */
  shown: string;
  onDone: () => void;
}) {
  const [details, setDetails] = useState<PayIn | null>(null);
  const [sent, setSent] = useState<{ hash: string; amount: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fits = units >= 10_000_000n && units <= MAX;

  const act = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  };
  const ask = act(async () => {
    setSent(null);
    // The test bank works in whole cents.
    const cents = (units / 100_000n) * 100_000n;
    setDetails(await startPayIn(account, unitsToDecimal(cents), currency));
  });
  const arrived = act(async () => {
    if (!details) return;
    const r = await transferArrived(details.id);
    setSent({ hash: r.stellar_transaction_id, amount: r.amount_out });
    setDetails(null);
    onDone();
  });

  return (
    <section className="card stack" aria-labelledby="bank-h">
      <h2 id="bank-h">Or send it from your bank</h2>
      <p>
        No wallet needed. An anchor (a Stellar partner that works with banks) takes your bank transfer and
        pays the same amount into the pot at your own deposit address, so it counts as from you.
      </p>
      {!details && (
        <button type="button" className="btn secondary block" onClick={ask} disabled={busy || !fits}>
          {fits ? `Get the bank details for ${shown}` : "Get the bank details"}
        </button>
      )}
      {!details && !fits && (
        <p className="small muted">Type an amount above first: the test bank takes $1 to $50 at a time.</p>
      )}
      {details && (
        <>
          <dl className="details" data-testid="bank-details">
            <dt>Send exactly</dt>
            <dd className="num">
              {details.amount_in} {currency}
            </dd>
            {Object.values(details.instructions).map((x) => (
              <div key={x.description} style={{ display: "contents" }}>
                <dt>{x.description}</dt>
                <dd>{x.value}</dd>
              </div>
            ))}
          </dl>
          <button type="button" className="btn clay block" onClick={arrived} disabled={busy}>
            {busy ? "The bank is paying the pot…" : "Pretend my transfer has arrived"}
          </button>
        </>
      )}
      {sent && (
        <p className="note ok" data-testid="bank-arrived">
          {sent.amount} USDC reached the pot at your deposit address.{" "}
          <a href={txLink(sent.hash)} target="_blank" rel="noreferrer">
            See it on Stellar
          </a>
        </p>
      )}
      {error && <p className="note error">{error}</p>}
      <p className="small muted">
        This is a test bank, so there is nothing to send. The USDC that arrives is a real payment on testnet.
      </p>
    </section>
  );
}
