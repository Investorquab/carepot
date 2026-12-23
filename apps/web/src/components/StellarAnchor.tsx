import { toUnits } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { txLink } from "../lib/config";
import { plainError } from "../lib/errors";
import { type BankTransfer, followTransfer, startTransfer } from "../lib/testanchor";

/**
 * Money in through Stellar's own test anchor. It pays the sibling's Carepot
 * account, so the last step is theirs: putting it in the pot.
 */
export function StellarAnchor({
  account,
  passkey,
  busy,
  onAdd,
}: {
  /** The sibling's own account, which signs in there and gets the money. */
  account: string;
  /** Do they sign with a passkey? (The demo's people don't.) */
  passkey: boolean;
  busy: boolean;
  onAdd: (units: bigint) => void;
}) {
  const [transfer, setTransfer] = useState<BankTransfer | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const { data: now } = useQuery({
    queryKey: ["bankTransfer", transfer?.id],
    queryFn: () => followTransfer(transfer as BankTransfer),
    enabled: !!transfer,
    refetchInterval: (q) => (["arrived", "failed"].includes(q.state.data?.state ?? "") ? false : 3000),
  });

  const start = async () => {
    setStarting(true);
    setError("");
    setTransfer(null);
    try {
      setTransfer(await startTransfer(account));
    } catch (e) {
      console.error(e);
      setError(plainError(e));
    } finally {
      setStarting(false);
    }
  };

  return (
    <>
      <p>
        This one isn't ours. The Stellar Development Foundation runs it for testing, and it has never heard of
        Carepot. It asks its own questions on its own page, then pays 1 to 10 USDC, less its fee, to your
        Carepot account.
      </p>
      {(!transfer || now?.state === "failed") && (
        <button type="button" className="btn secondary block" onClick={start} disabled={starting}>
          {starting ? "Signing in…" : passkey ? "Sign in there with my passkey" : "Sign in there"}
        </button>
      )}
      {transfer && (!now || now.state === "waiting") && (
        <>
          <a className="btn clay block" href={transfer.url} target="_blank" rel="noreferrer">
            Open the anchor's page
          </a>
          <p className="small muted" role="status">
            You're signed in. The page asks for an amount, a name and an email. Made-up ones are fine: no real
            bank is involved. Send the form, then come back here.
          </p>
        </>
      )}
      {now?.state === "coming" && (
        <p className="note" role="status">
          The anchor has your transfer and is sending the USDC…
        </p>
      )}
      {now?.state === "arrived" && (
        <>
          <p className="note ok" role="status">
            {now.amount} USDC reached your Carepot account.{" "}
            <a href={txLink(now.hash)} target="_blank" rel="noreferrer">
              See it on Stellar
            </a>
          </p>
          <button
            type="button"
            className="btn clay block"
            onClick={() => onAdd(toUnits(now.amount))}
            disabled={busy}
          >
            Put {now.amount} USDC in the pot
          </button>
        </>
      )}
      {now?.state === "failed" && (
        <p className="note error">
          The anchor couldn't finish that transfer. Nothing was taken. Start again.
        </p>
      )}
      {error && <p className="note error">{error}</p>}
    </>
  );
}
