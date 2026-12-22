import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { DemoBanner } from "../components/DemoBanner";
import { DisplayPrefs } from "../components/DisplayPrefs";
import { Wordmark } from "../components/Kolo";
import { BILL, type MemberView, type PotView, ROLE } from "../lib/api";
import { ago, categoryLabel, namer, usePot } from "../lib/hooks";
import { useI18n } from "../lib/i18n";
import { rateSource, show, usableCurrency } from "../lib/money";
import { allowance } from "../lib/wallet";

/** People this pot has paid before, newest first: the big tiles on Mama's screen. */
export function recentPayees(pot: PotView, bills: ReturnType<typeof usePot>["bills"]["data"], max = 6) {
  const members = new Set(pot.members.map((m) => m.addr));
  const seen = new Map<string, { addr: string; note: string; category: string }>();
  // Payees the family trusts come first: paying them never waits on a new-payee vote.
  for (const t of pot.payees ?? [])
    if (!members.has(t.addr)) seen.set(t.addr, { addr: t.addr, note: t.name, category: "" });
  for (const b of [...(bills ?? [])].reverse())
    if (!members.has(b.to) && !seen.has(b.to))
      seen.set(b.to, { addr: b.to, note: b.note, category: b.category });
  return [...seen.values()].slice(0, max);
}

/**
 * Mama's screen: one big number (what she can spend today without asking),
 * the people she pays as big tiles, and nothing else to learn.
 */
export function ParentHome({ pot, me }: { pot: PotView; me: MemberView }) {
  const { bills, rates } = usePot(pot.id);
  const left = useQuery({
    queryKey: ["allowance", pot.id, me.addr],
    queryFn: () => allowance(pot.id, me.addr),
    refetchInterval: 10_000,
  });
  const currency = usableCurrency(me.city, rates.data);
  const r = rates.data;
  const name = namer(pot, bills.data);
  const balance = BigInt(pot.totals.balance);
  const today = left.data ? (left.data.day_left < balance ? left.data.day_left : balance) : null;
  const mine = (bills.data ?? []).filter((b) => b.requester === me.addr);
  const waiting = mine.filter((b) => b.status === BILL.Held);
  const helpers = pot.members.filter((m) => m.role === ROLE.Sibling).map((m) => m.name);
  const { t, lang } = useI18n();
  const cat = (id: string) => t(`cat_${id}` as Parameters<typeof t>[0]) || categoryLabel(id);

  return (
    <div className="parent" lang={lang}>
      <DemoBanner />
      <header className="shell-header">
        <div className="shell-bar">
          <span className="brand">
            <Wordmark />
          </span>
          <span className="shell-pot">{pot.name}</span>
          <nav className="shell-nav" aria-label="Main">
            <Link href={`/pot/${pot.id}/ledger`}>{t("ledger")}</Link>
            <Link href={`/pot/${pot.id}/rules`}>{t("rules")}</Link>
          </nav>
        </div>
      </header>
      <main className="shell-main narrow stack-lg">
        <DisplayPrefs />
        <section className="stack">
          <p className="eyebrow" style={{ fontSize: 19 }}>
            {t("hello_spend", { name: me.name })}
          </p>
          <div className="available num" data-testid="available">
            {today === null ? "…" : show(today, currency, r)}
          </div>
          {left.data && (
            <p className="muted">
              {t("left_month", {
                amount: show(left.data.period_left < balance ? left.data.period_left : balance, currency, r),
                names: helpers.join(", "),
              })}
            </p>
          )}
          <Link href={`/pot/${pot.id}/pay`} className="btn clay big block">
            {t("pay_someone")}
          </Link>
          <Link href={`/pot/${pot.id}/emergency`} className="btn urgent block">
            {t("emergency_now")}
          </Link>
          <Link href={`/pot/${pot.id}/cashout`} className="btn secondary block">
            {t("cash_out")}
          </Link>
        </section>

        {waiting.length > 0 && (
          <section className="stack" aria-labelledby="wait-h">
            <h2 id="wait-h">{t("waiting_children")}</h2>
            {waiting.map((b) => (
              <div key={b.id} className="bill held stack">
                <span className="tag">{ago(b.createdAt)}</span>
                <div className="big num">{show(b.amount, currency, r)}</div>
                <p>{t("to_for", { payee: name(b.to), cat: cat(b.category).toLowerCase() })}</p>
              </div>
            ))}
          </section>
        )}

        {recentPayees(pot, bills.data).length > 0 && (
          <section className="stack" aria-labelledby="payees-h">
            <h2 id="payees-h">{t("pay_again")}</h2>
            <div className="payees">
              {recentPayees(pot, bills.data).map((p) => (
                <Link key={p.addr} href={`/pot/${pot.id}/pay?to=${p.addr}`} className="payee">
                  <b>{name(p.addr)}</b>
                  <span>{p.category ? cat(p.category) : t("trusted")}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {rateSource(currency, r) && <p className="small muted">{rateSource(currency, r)}</p>}

        <section className="stack" aria-labelledby="last-h">
          <h2 id="last-h">{t("last_payments")}</h2>
          {!bills.data ? (
            <p className="muted">…</p>
          ) : mine.filter((b) => b.status === BILL.Paid).length === 0 ? (
            <p className="muted">{t("no_payments")}</p>
          ) : (
            <ul className="feed">
              {mine
                .filter((b) => b.status === BILL.Paid)
                .slice(-5)
                .reverse()
                .map((b) => (
                  <li key={b.id} style={{ gridTemplateColumns: "1fr auto" }}>
                    <span className="what">
                      <b>{name(b.to)}</b>
                      <span className="when">
                        {cat(b.category)} · {ago(b.settledAt || b.createdAt)}
                      </span>
                    </span>
                    <span className="amt num">{show(b.amount, currency, r)}</span>
                  </li>
                ))}
            </ul>
          )}
        </section>
        <p>
          <Link href={`/pot/${pot.id}/recovery`}>{t("lostPhone")}</Link>
        </p>
      </main>
    </div>
  );
}
