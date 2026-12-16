import { useState } from "react";
import { Link } from "wouter";
import { useAction } from "../components/Action";
import { CareCard } from "../components/CareCard";
import { Loading, Shell } from "../components/Shell";
import { ROLE } from "../lib/api";
import { CARE_KINDS, careLabel, minutesLabel, useMember, usePot, useRefresh } from "../lib/hooks";
import { send } from "../lib/wallet";

/**
 * Care counts as well as money. The brother who drives Mama to clinic and the
 * carer who stays the night log it here, on the same ledger as the money.
 */
export function Care({ id }: { id: string }) {
  const { pot } = usePot(id);
  const me = useMember(pot.data);
  const refresh = useRefresh(id);
  const [kind, setKind] = useState("visit");
  const [hours, setHours] = useState("2");
  const [mins, setMins] = useState("0");
  const [note, setNote] = useState("");
  const [done, setDone] = useState(false);
  const { run, sheet, busy } = useAction(() => {
    refresh();
    setDone(true);
  });

  if (!pot.data)
    return (
      <Shell potId={id}>
        <Loading />
      </Shell>
    );
  const p = pot.data;
  const parent = p.members.find((m) => m.role === ROLE.Parent)?.name ?? "your parent";
  const canLog = !!me && me.role !== ROLE.Parent;
  const minutes = (Number.parseInt(hours, 10) || 0) * 60 + (Number.parseInt(mins, 10) || 0);
  const ready = canLog && minutes >= 1 && minutes <= 1440 && !busy;
  const text = note.trim().slice(0, 140);

  const choose = (k: string) => {
    setKind(k);
    const m = CARE_KINDS.find((c) => c.id === k)?.minutes ?? 60;
    setHours(String(Math.floor(m / 60)));
    setMins(String(m % 60));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || !me) return;
    run("Logging your care", async () => {
      const r = await send((c) => c.log_care({ by: me.addr, kind, minutes, note: text }), id, {
        method: "log_care",
        kind,
        minutes,
        note: text,
      });
      return {
        title: "Logged",
        detail: `${careLabel(kind)}, ${minutesLabel(minutes)}. The family sees it next to the money.`,
        hash: r.hash,
      };
    });
  };

  return (
    <Shell potId={id} potName={p.name}>
      <div className="narrow stack-lg">
        <div className="stack">
          <h1>Care given</h1>
          <p className="muted">
            Money isn't the only way to look after {parent}. Visits, nights and hospital trips count too, and
            they sit on the same ledger as the money.
          </p>
        </div>

        {canLog && (
          <form className="card stack" onSubmit={submit} aria-labelledby="log-h">
            <h2 id="log-h">Log what you did</h2>
            <fieldset className="chips" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="visually-hidden">Kind of care</legend>
              {CARE_KINDS.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className="chip"
                  aria-pressed={kind === c.id}
                  onClick={() => choose(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </fieldset>
            <div className="row">
              <label className="field" style={{ flex: 1 }}>
                <span>Hours</span>
                <input
                  className="input"
                  inputMode="numeric"
                  value={hours}
                  onChange={(e) => setHours(e.target.value.replace(/\D/g, "").slice(0, 2))}
                />
              </label>
              <label className="field" style={{ flex: 1 }}>
                <span>Minutes</span>
                <input
                  className="input"
                  inputMode="numeric"
                  value={mins}
                  onChange={(e) => setMins(e.target.value.replace(/\D/g, "").slice(0, 2))}
                />
              </label>
            </div>
            {minutes > 1440 && <p className="note error">Log one day at a time.</p>}
            <label className="field">
              <span>Note (optional)</span>
              <input
                className="input"
                value={note}
                maxLength={140}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Took her to the clinic for the blood test"
              />
            </label>
            <button type="submit" className="btn clay block" disabled={!ready}>
              Log {minutesLabel(minutes)}
            </button>
            {done && (
              <Link href={`/pot/${id}`} className="btn secondary block">
                Back to the pot
              </Link>
            )}
          </form>
        )}

        <CareCard pot={p} />
      </div>
      {sheet}
    </Shell>
  );
}
