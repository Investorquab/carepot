import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { checkReceipt, receiptUrl } from "../lib/receipt";

/**
 * A bill's receipt photo, shown on request, with the result of re-hashing it
 * against the hash the pot recorded on Stellar.
 */
export function Receipt({ pot, hash }: { pot: string; hash: string }) {
  const [open, setOpen] = useState(false);
  const check = useQuery({
    queryKey: ["receipt", pot, hash],
    queryFn: () => checkReceipt(pot, hash),
    enabled: open,
    staleTime: Number.POSITIVE_INFINITY,
  });
  if (!open)
    return (
      <button type="button" className="btn quiet receipt-btn" onClick={() => setOpen(true)}>
        See the receipt
      </button>
    );
  return (
    <figure className="receipt stack">
      {check.data === "missing" ? (
        <p className="muted small">The photo isn't on this server.</p>
      ) : (
        <a href={receiptUrl(pot, hash)} target="_blank" rel="noreferrer">
          <img src={receiptUrl(pot, hash)} alt="Receipt for this bill" loading="lazy" />
        </a>
      )}
      <figcaption className={`small ${check.data === "mismatch" ? "behind" : "muted"}`}>
        {check.isLoading
          ? "Checking the photo against the record on Stellar…"
          : check.data === "match"
            ? "Checked: this photo matches the one recorded with the payment on Stellar."
            : check.data === "mismatch"
              ? "Warning: this photo does not match the one recorded on Stellar."
              : "Recorded on Stellar: the photo's fingerprint is in the payment."}
      </figcaption>
    </figure>
  );
}
