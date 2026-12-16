import type { Currency } from "@carepot/core";
import type { PotView, Rates } from "../lib/api";
import { siblings } from "../lib/hooks";
import { show } from "../lib/money";
import { BAND_COLORS, Kolo } from "./Kolo";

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
  const target = pot.members.filter((m) => m.role !== 0).reduce((a, m) => a + BigInt(m.periodLimit), 0n);
  const bands = sibs.map((m, i) => ({
    key: m.addr,
    value: BigInt(pot.period.given[m.addr] ?? "0"),
    color: BAND_COLORS[i % BAND_COLORS.length] as string,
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
            {sibs.map((m, i) => {
              const s = shares.get(m.addr);
              const diff = BigInt(s?.diff ?? "0");
              const tenth = BigInt(s?.fair ?? "0") / 10n || 1n;
              return (
                <li key={m.addr}>
                  <span className="swatch" style={{ background: BAND_COLORS[i % BAND_COLORS.length] }} />
                  <span className="who">
                    <b>{m.name}</b>
                    <span>
                      {m.city} · agreed {((s?.agreedBps ?? 0) / 100).toFixed(0)}%
                    </span>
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
