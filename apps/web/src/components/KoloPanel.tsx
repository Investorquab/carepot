import { type Currency, monthNeeds } from "@carepot/core";
import type { PotView, Rates } from "../lib/api";
import { monthlyOf, siblings } from "../lib/hooks";
import { percent, show } from "../lib/money";
import { Kolo, memberColor } from "./Kolo";

/**
 * This month's kolo: each sibling's band is what they put in since the month
 * began; the dashed line is what the month needs (the monthly limits of the
 * people who spend). Beside it, everyone's fair share over all time.
 */
export function KoloPanel({
  pot,
  currency,
  rates,
}: {
  pot: PotView;
  currency: Currency;
  rates: Rates | undefined;
}) {
  const sibs = siblings(pot);
  const target = monthNeeds(pot.members);
  const bands = sibs.map((m) => ({
    key: m.addr,
    value: BigInt(pot.period.given[m.addr] ?? "0"),
    color: memberColor(pot.members, m.addr),
  }));
  const inThisMonth = bands.reduce((a, b) => a + b.value, 0n);
  const shares = new Map(pot.shares.map((s) => [s.addr, s]));
  const summary = `${show(inThisMonth, currency, rates)} added this month of ${show(target, currency, rates)} needed. ${sibs
    .map((m) => `${m.name} ${show(pot.period.given[m.addr] ?? "0", currency, rates)}`)
    .join(", ")}.`;
  return (
    <section className="card stack" aria-labelledby="kolo-h">
      <div className="spread">
        <h2 id="kolo-h">This month</h2>
        <span className="muted small">month {pot.period.index + 1}</span>
      </div>
      <div className="kolo-wrap">
        <Kolo bands={bands} target={target} label={summary} />
        <div>
          <p className="num">
            <b>{show(inThisMonth, currency, rates)}</b> <span className="muted">added of</span>{" "}
            <b>{show(target, currency, rates)}</b> <span className="muted">the month needs</span>
          </p>
          <ul className="legend">
            {sibs.map((m) => {
              const s = shares.get(m.addr);
              const diff = BigInt(s?.diff ?? "0");
              const tenth = BigInt(s?.fair ?? "0") / 10n || 1n;
              const monthly = monthlyOf(pot, m.addr);
              return (
                <li key={m.addr}>
                  <span className="swatch" style={{ background: memberColor(pot.members, m.addr) }} />
                  <span className="who">
                    <b>{m.name}</b>
                    <span>
                      {m.city && `${m.city} · `}agreed {percent(s?.agreedBps ?? 0)}
                    </span>
                    {monthly && (
                      <span className="num">gives {show(monthly.amount, currency, rates)} every month</span>
                    )}
                  </span>
                  <span className="amt num">
                    {show(pot.period.given[m.addr] ?? "0", currency, rates)}
                    <span className={diff >= -tenth ? "ahead" : "behind"}>
                      {diff >= -tenth ? "on track overall" : `${show(-diff, currency, rates)} behind overall`}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
