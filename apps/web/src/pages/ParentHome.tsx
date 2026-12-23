import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { DemoBanner } from "../components/DemoBanner";
import { DisplayPrefs } from "../components/DisplayPrefs";
import { GetReady } from "../components/GetReady";
import { Wordmark } from "../components/Kolo";
import { Ring } from "../components/Ring";
import { BILL, type MemberView, type PotView } from "../lib/api";
import { ago, categoryLabel, deciders, orList, usePot } from "../lib/hooks";
import { useI18n } from "../lib/i18n";
import { rateSource, show, usableCurrency } from "../lib/money";
import { namer, payeeChoices, payeeOf } from "../lib/payees";
import { allowance } from "../lib/wallet";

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
  const helpers = deciders(pot, me.addr).map((m) => m.name);
  const known = payeeChoices(pot, bills.data).slice(0, 6);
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
          <h1 className="eyebrow" style={{ fontSize: 19 }}>
            {t("hello_spend", { name: me.name })}
          </h1>
          <div className="available num" data-testid="available">
            {today === null ? "…" : show(today, currency, r)}
          </div>
          {left.data && (
            <p className="muted">
              {t("left_month", {
                amount: show(left.data.period_left < balance ? left.data.period_left : balance, currency, r),
                names: orList(helpers, t("or")),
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
                <Link href={`/pot/${pot.id}/bill/${b.id}`} className="btn secondary block">
                  {t("ask_or_cancel")}
                </Link>
              </div>
            ))}
          </section>
        )}

        <Ring pot={pot} me={me} />
        <GetReady pot={pot} me={me} />

        {known.length > 0 && (
          <section className="stack" aria-labelledby="payees-h">
            <h2 id="payees-h">{t("pay_again")}</h2>
            <div className="payees">
              {known.map(({ addr, category }) => {
                const p = payeeOf(pot, bills.data, addr);
                return (
                  <Link key={addr} href={`/pot/${pot.id}/pay?to=${addr}`} className="payee">
                    <b>{p.name}</b>
                    <span>{p.bank ?? (p.trusted ? t("trusted") : cat(category))}</span>
                  </Link>
                );
              })}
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
                  <li key={b.id} className="feed-short">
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
