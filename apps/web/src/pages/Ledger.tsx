import { useState } from "react";
import { Link } from "wouter";
import { describe, Feed } from "../components/Feed";
import { Shell, Waiting } from "../components/Shell";
import { txLink } from "../lib/config";
import { ledgerCsv, save } from "../lib/csv";
import { categoryLabel, namer, useMember, usePot, viewerCurrency } from "../lib/hooks";
import { potCode, show } from "../lib/money";

const KINDS = [
  { id: "all", label: "Everything" },
  { id: "deposit", label: "Money in" },
  { id: "paid", label: "Money out" },
  { id: "bills", label: "Bills asked and decided" },
  { id: "care", label: "Care given" },
  { id: "votes", label: "Votes" },
];

/** Every deposit, payment, vote and hour of care, for everyone in the family to see the same numbers. */
export function Ledger({ id }: { id: string }) {
  const { pot, ledger, bills, rates } = usePot(id);
  const me = useMember(pot.data);
  const [kind, setKind] = useState("all");
  const [who, setWho] = useState("all");
  if (!pot.data || !ledger.data) return <Waiting id={id} on={pot.data ? ledger : pot} what="the ledger" />;
  const p = pot.data;
  const r = rates.data;
  const currency = viewerCurrency(me, r);
  const name = namer(p, bills.data);
  const rows = ledger.data.filter((row) => {
    if (kind === "deposit" && row.kind !== "deposit") return false;
    if (kind === "paid" && row.kind !== "paid") return false;
    if (kind === "bills" && !["held", "approved", "declined", "cancelled"].includes(row.kind)) return false;
    if (kind === "care" && row.kind !== "care") return false;
    if (kind === "votes" && !["proposed", "voted", "decided"].includes(row.kind)) return false;
    if (who !== "all" && (row.kind === "deposit" ? row.member : row.actor) !== who) return false;
    return true;
  });
  const receiptOf = (billId: number | null) =>
    billId !== null && bills.data?.some((b) => b.id === String(billId) && b.receipt)
      ? `/pot/${id}/bill/${billId}`
      : null;
  const cats = Object.entries(p.totals.byCategory).sort((a, b) => Number(BigInt(b[1]) - BigInt(a[1])));
  const maxCat = cats.reduce((a, [, v]) => (BigInt(v) > a ? BigInt(v) : a), 1n);

  return (
    <Shell potId={id} potName={p.name}>
      <div className="stack-lg">
        <div className="spread" style={{ flexWrap: "wrap" }}>
          <div className="stack" style={{ gap: 4 }}>
            <h1>Ledger</h1>
            <Link href={`/pot/${id}/year/${new Date().getFullYear()}`} className="small">
              {new Date().getFullYear()} in review
            </Link>
          </div>
          <p className="num">
            In <b>{show(p.totals.in, currency, r)}</b> · Out <b>{show(p.totals.out, currency, r)}</b> · Left{" "}
            <b>{show(p.totals.balance, currency, r)}</b>
          </p>
        </div>

        {cats.length > 0 && (
          <section className="card stack" aria-labelledby="cat-h">
            <h2 id="cat-h">Where the money went</h2>
            <ul className="bars">
              {cats.map(([c, v]) => (
                <li key={c}>
                  <span>{categoryLabel(c)}</span>
                  <span className="track" aria-hidden="true">
                    <span
                      className="fill"
                      style={{ display: "block", width: `${Number((BigInt(v) * 1000n) / maxCat) / 10}%` }}
                    />
                  </span>
                  <span className="num">{show(v, currency, r)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="card stack" aria-labelledby="all-h">
          <h2 id="all-h" className="visually-hidden">
            All activity
          </h2>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <fieldset className="chips compact">
              <legend className="visually-hidden">Show</legend>
              {KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  className="chip"
                  aria-pressed={kind === k.id}
                  onClick={() => setKind(k.id)}
                >
                  {k.label}
                </button>
              ))}
            </fieldset>
            <label className="row small">
              <span>Person</span>
              <select
                className="input"
                style={{ minHeight: 44, width: "auto" }}
                value={who}
                onChange={(e) => setWho(e.target.value)}
              >
                <option value="all">Everyone</option>
                {p.members.map((m) => (
                  <option key={m.addr} value={m.addr}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {rows.length === 0 ? (
            <p className="muted">Nothing matches.</p>
          ) : (
            <>
              <div className="ledger-list">
                <Feed rows={rows} pot={p} name={name} currency={currency} rates={r} receiptOf={receiptOf} />
              </div>
              <div className="ledger-table">
                <table className="table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>What</th>
                      <th className="r">Amount</th>
                      <th className="r">Proof</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.eventId}>
                        <td className="num" style={{ whiteSpace: "nowrap" }}>
                          {new Date(row.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}{" "}
                          {new Date(row.at).toLocaleTimeString("en-GB", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td>
                          {describe(row, name).text}
                          {row.kind === "paid" && receiptOf(row.billId) && (
                            <>
                              {" · "}
                              <Link href={receiptOf(row.billId) ?? ""}>receipt</Link>
                            </>
                          )}
                        </td>
                        <td className="r num" style={{ whiteSpace: "nowrap" }}>
                          {row.amount && row.kind !== "care"
                            ? `${row.kind === "deposit" ? "+" : row.kind === "paid" ? "−" : ""}${show(row.amount, currency, r)}`
                            : ""}
                        </td>
                        <td className="r">
                          <a href={txLink(row.tx)} target="_blank" rel="noreferrer">
                            tx
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className="btn secondary"
                onClick={() =>
                  save(
                    `carepot-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
                    ledgerCsv(rows, name, potCode()),
                  )
                }
              >
                Download for a spreadsheet
              </button>
            </>
          )}
        </section>
      </div>
    </Shell>
  );
}
