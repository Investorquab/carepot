import { toUnits } from "@carepot/core";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useAction } from "../components/Action";
import { Loading, Problem, Shell } from "../components/Shell";
import { BILL, ROLE } from "../lib/api";
import { config } from "../lib/config";
import { unitsToDecimal } from "../lib/demo";
import { useMember, usePot, useRefresh } from "../lib/hooks";
import { potCode } from "../lib/money";
import { useSession } from "../lib/session";
import { send } from "../lib/wallet";

/** The SEP-24 transaction, as the anchor reports it. */
interface Sep24Tx {
  id: string;
  status: string;
  amount_in: string;
  amount_fee: string | null;
  amount_out: string | null;
  withdraw_anchor_account: string | null;
  withdraw_memo: string | null;
  to: string | null;
  external_transaction_id: string | null;
  message: string;
  bill_id: string | null;
}

/** SEP-1: the anchor says where its SEP-24 server is in its stellar.toml. */
async function transferServer(): Promise<string> {
  const toml = await (await fetch(`${config.apiUrl}/.well-known/stellar.toml`)).text();
  const url = /^TRANSFER_SERVER_SEP0024\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
  if (!url) throw new Error("The anchor has no SEP-24 server.");
  // The toml names the anchor's public address; the app talks to it through its configured API address.
  return `${config.apiUrl}${new URL(url).pathname}`;
}

const naira = (s: string | null) => (s ? `₦${Number(s).toLocaleString("en-NG")}` : "");

/**
 * Cash out to naira through an anchor (SEP-24 interactive withdraw). The
 * anchor here is a test mock: the Stellar steps are real, the bank payout is
 * pretend. The money leaves the pot like any other payment, under the same
 * limits, so a big cash-out waits for the family.
 */
export function CashOut({ id }: { id: string }) {
  const { pot } = usePot(id);
  const me = useMember(pot.data);
  const { demoAs } = useSession();
  const refresh = useRefresh(id);
  const [amount, setAmount] = useState("");
  const [server, setServer] = useState("");
  const [tx, setTx] = useState<Sep24Tx | null>(null);
  const [anchorUrl, setAnchorUrl] = useState("");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [sent, setSent] = useState(false);
  const { run, sheet, busy } = useAction(() => {
    refresh();
    setSent(true);
  });

  // Pick up a cash-out started earlier on this phone (after approving elsewhere, or a reload).
  const saved = `carepot:cashout:${id}`;
  useEffect(() => {
    const k = localStorage.getItem(saved);
    if (!k) return;
    (async () => {
      try {
        const s = await transferServer();
        const r = (await (await fetch(`${s}/transaction?id=${k}`)).json()) as { transaction?: Sep24Tx };
        if (r.transaction) {
          setServer(s);
          setTx(r.transaction);
          if (r.transaction.bill_id) setSent(true);
        }
      } catch {
        /* start fresh */
      }
    })();
  }, [saved]);
  useEffect(() => {
    if (tx) localStorage.setItem(saved, tx.id);
  }, [tx, saved]);

  // Follow the withdrawal until it ends.
  useEffect(() => {
    if (!tx || !server || ["completed", "error", "expired"].includes(tx.status)) return;
    const t = setInterval(async () => {
      try {
        const r = (await (await fetch(`${server}/transaction?id=${tx.id}`)).json()) as {
          transaction: Sep24Tx;
        };
        setTx(r.transaction);
      } catch {
        /* try again on the next tick */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [tx, server]);

  if (!pot.data)
    return (
      <Shell potId={id}>
        <Loading />
      </Shell>
    );
  const p = pot.data;
  if (!me || me.role === ROLE.Sibling)
    return (
      <Shell potId={id} potName={p.name}>
        <Problem>Only the parent or the carer cashes out from this pot.</Problem>
      </Shell>
    );
  const code = potCode();
  const sym = code === "EURC" ? "€" : "$";
  const units = (() => {
    try {
      return toUnits(amount || "0");
    } catch {
      return 0n;
    }
  })();

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    // Open the window now, while the tap still counts, so it isn't blocked as a pop-up.
    const win = window.open("", "_blank");
    setStarting(true);
    try {
      const s = await transferServer();
      setServer(s);
      const r = await fetch(`${s}/transactions/withdraw/interactive`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ asset_code: code, account: me.addr, pot: id, amount: unitsToDecimal(units) }),
      });
      const j = (await r.json()) as { url?: string; id?: string; error?: string };
      if (!r.ok || !j.url || !j.id) throw new Error(j.error ?? "The anchor didn't answer.");
      setAnchorUrl(j.url);
      if (win) win.location.href = j.url;
      setTx({
        id: j.id,
        status: "incomplete",
        amount_in: unitsToDecimal(units),
        amount_fee: null,
        amount_out: null,
        withdraw_anchor_account: null,
        withdraw_memo: null,
        to: null,
        external_transaction_id: null,
        message: "Waiting for bank details.",
        bill_id: null,
      });
    } catch (x) {
      win?.close();
      setError((x as Error).message);
    } finally {
      setStarting(false);
    }
  };

  const payAnchor = () => {
    if (!tx?.withdraw_anchor_account || !tx.withdraw_memo) return;
    const to = tx.withdraw_anchor_account;
    const note = `Naira cash-out ${tx.withdraw_memo}`;
    const amt = toUnits(tx.amount_in);
    run("Sending from the pot", async () => {
      const res = await send(
        (c) => c.pay({ spender: me.addr, to, amount: amt, category: "other", note, receipt: undefined }),
        id,
        { method: "pay", to, amount: unitsToDecimal(amt), category: "other", note },
      );
      if (res.result.status === BILL.Paid)
        return {
          title: "Sent to the anchor",
          detail: `The anchor pays ${naira(tx.amount_out)} to ${tx.to} once it sees the payment.`,
          hash: res.hash,
        };
      return {
        title: "Sent to the family",
        detail:
          "This cash-out is over your limit, or the anchor isn't trusted yet, so it waits for a yes from the family. The anchor pays out once it's approved.",
        hash: res.hash,
        tone: "held",
      };
    });
  };

  return (
    <Shell potId={id} potName={p.name}>
      <div className="narrow stack-lg">
        <div className="stack">
          <h1>Cash out to naira</h1>
          <p>
            Turn pot money into naira in your bank account, through an anchor: a Stellar partner that pays
            into Nigerian banks. The money leaves the pot like any other payment, under your limits.
          </p>
          <p className="note small" data-testid="mock-note">
            Test mode: this anchor is a mock. The Stellar steps are real (SEP-24 on testnet), but no naira
            reaches any bank.
          </p>
        </div>

        {!tx && (
          <form className="card stack" onSubmit={start}>
            <label className="field">
              <span>How much from the pot ({code})</span>
              <div className="amount-input">
                <b>{sym}</b>
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                />
              </div>
            </label>
            <button type="submit" className="btn clay big block" disabled={starting || units <= 0n}>
              {starting ? "Opening the anchor…" : "Continue to the anchor"}
            </button>
            <p className="small muted">The anchor's page opens. Give your bank there, then come back here.</p>
          </form>
        )}

        {tx && (
          <section className="card stack" aria-live="polite" data-testid="cashout-status">
            {tx.status === "incomplete" && (
              <>
                <p>Give your bank details on the anchor's page.</p>
                {anchorUrl && (
                  <a className="btn secondary block" href={anchorUrl} target="_blank" rel="noreferrer">
                    Open the anchor's page
                  </a>
                )}
              </>
            )}
            {tx.status === "pending_user_transfer_start" && (
              <>
                <h2>
                  {sym}
                  {tx.amount_in} from the pot → {naira(tx.amount_out)}
                </h2>
                <p className="small">
                  To {tx.to}. Fee {sym}
                  {tx.amount_fee}. Reference {tx.withdraw_memo}.
                </p>
                {!sent ? (
                  <button type="button" className="btn clay big block" onClick={payAnchor} disabled={busy}>
                    {demoAs
                      ? `Send ${sym}${tx.amount_in} from the pot`
                      : `Send ${sym}${tx.amount_in} with my passkey`}
                  </button>
                ) : (
                  <p className="small">{tx.message}</p>
                )}
              </>
            )}
            {tx.status === "completed" && (
              <>
                <h2>{naira(tx.amount_out)} paid out</h2>
                <p className="small">{tx.message}</p>
                <p className="small muted">Anchor reference {tx.external_transaction_id}</p>
              </>
            )}
            {(tx.status === "error" || tx.status === "expired") && <p className="note error">{tx.message}</p>}
            {["completed", "error", "expired"].includes(tx.status) && (
              <button
                type="button"
                className="btn secondary block"
                onClick={() => {
                  localStorage.removeItem(saved);
                  setTx(null);
                  setSent(false);
                  setAmount("");
                }}
              >
                Cash out again
              </button>
            )}
            {tx.bill_id && (
              <Link href={`/pot/${id}/bill/${tx.bill_id}`} className="small">
                See the pot's payment
              </Link>
            )}
          </section>
        )}
        {error && <p className="note error">{error}</p>}
        {sheet}
        <p className="small muted">
          How it works: Carepot finds the anchor through its stellar.toml (SEP-1), starts an interactive
          withdrawal (SEP-24), and pays the anchor's Stellar account from the pot. The pot can't attach a
          Stellar memo, so the reference goes in the payment's note.{" "}
          {tx?.withdraw_anchor_account && (
            <a
              href={`${config.explorer}/account/${tx.withdraw_anchor_account}`}
              target="_blank"
              rel="noreferrer"
            >
              The anchor's account
            </a>
          )}
        </p>
      </div>
    </Shell>
  );
}
