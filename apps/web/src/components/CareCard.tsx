import type { PotView } from "../lib/api";
import { ROLE } from "../lib/api";
import { minutesLabel } from "../lib/hooks";
import { BAND_COLORS } from "./Kolo";

/** Everyone's care, this month and all time, in the same colours as their money. */
export function CareCard({ pot }: { pot: PotView }) {
  const people = pot.members
    .map((m, i) => ({
      ...m,
      color: BAND_COLORS[i % BAND_COLORS.length] as string,
      month: Number(pot.period.care?.[m.addr] ?? 0),
      total: Number(m.care ?? 0),
    }))
    .filter((m) => m.role !== ROLE.Parent);
  const max = Math.max(1, ...people.map((m) => m.month));
  const any = people.some((m) => m.total > 0);
  return (
    <section className="card stack" aria-labelledby="care-h">
      <h2 id="care-h">Care this month</h2>
      {!any ? (
        <p className="muted">No care logged yet. Visits, nights and hospital trips all count.</p>
      ) : (
        <ul className="bars">
          {people.map((m) => (
            <li key={m.addr}>
              <span>{m.name}</span>
              <span className="track" aria-hidden="true">
                <span
                  className="fill"
                  style={{ display: "block", width: `${(m.month / max) * 100}%`, background: m.color }}
                />
              </span>
              <span className="num">
                {minutesLabel(m.month)}
                <span className="muted small"> · {minutesLabel(m.total)} in all</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
