import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Shell } from "../components/Shell";
import { drafts, saveDraftKeys } from "../lib/drafts";
import { plainError } from "../lib/errors";
import { useSession } from "../lib/session";
import { RoleChips } from "./Draft";

/**
 * Start a family pot. Nothing is created on Stellar yet: this makes a draft
 * the family joins by link, reads, and agrees to. Only then is the pot made.
 */
export function Start() {
  const { me, ready } = useSession();
  const [, go] = useLocation();
  const [pot, setPot] = useState("");
  const [token, setToken] = useState<"USDC" | "EURC">("USDC");
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [role, setRole] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!me) return;
    setBusy(true);
    setError("");
    try {
      const r = await drafts.start({
        by: me,
        name: pot.trim(),
        token,
        me: { name: name.trim(), city: city.trim(), role },
      });
      saveDraftKeys(r.draft.id, {
        invite: r.invite,
        organiserKey: r.organiserKey,
        memberKeys: { [me]: r.memberKey },
      });
      go(`/draft/${r.draft.id}#${r.invite}`);
    } catch (x) {
      setError(plainError(x));
      setBusy(false);
    }
  };

  return (
    <Shell>
      <div className="narrow stack-lg">
        <div className="stack">
          <h1>Start a family pot</h1>
          <p>
            You start it; your family joins with a link. Everyone reads the rules (who can spend how much, how
            many must approve, which hospital is trusted) and taps "I agree" on their own phone. Only when
            everyone has agreed is the pot made on Stellar, and from then on only a family vote changes the
            rules.
          </p>
          <p>
            It takes at least three people: a parent, a brother or sister, and one more who can say yes to a
            bill.
          </p>
          <p className="note">
            This runs on Stellar's test network. The money is test money with no value, so you can try it all
            with your family first.
          </p>
        </div>
        {!ready ? null : !me ? (
          <div className="card stack">
            <p>First make your passkey (your phone's fingerprint, face or PIN), then come back here.</p>
            <Link href="/me?next=/start" className="btn clay block">
              Make my passkey
            </Link>
          </div>
        ) : (
          <form className="card stack" onSubmit={start}>
            <label className="field">
              <span>Name of the pot</span>
              <input
                className="input"
                value={pot}
                maxLength={40}
                onChange={(e) => setPot(e.target.value)}
                placeholder="e.g. Adeyemi family"
              />
            </label>
            <fieldset className="chips">
              <legend className="small muted">The pot holds</legend>
              {(
                [
                  ["USDC", "US dollars (USDC)"],
                  ["EURC", "Euros (EURC)"],
                ] as const
              ).map(([t, label]) => (
                <button
                  type="button"
                  key={t}
                  className="chip"
                  aria-pressed={token === t}
                  onClick={() => setToken(t)}
                >
                  {label}
                </button>
              ))}
            </fieldset>
            <label className="field">
              <span>Your first name</span>
              <input
                className="input"
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
                autoComplete="given-name"
              />
            </label>
            <label className="field">
              <span>Where you live (city)</span>
              <input
                className="input"
                value={city}
                maxLength={40}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. London"
              />
            </label>
            <RoleChips role={role} setRole={setRole} />
            <button type="submit" className="btn clay block" disabled={busy || !pot.trim() || !name.trim()}>
              {busy ? "Starting…" : "Start and get the invite link"}
            </button>
          </form>
        )}
        {error && <p className="note error">{error}</p>}
      </div>
    </Shell>
  );
}
