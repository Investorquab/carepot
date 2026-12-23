import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Shell } from "../components/Shell";
import { plainError } from "../lib/errors";
import { useSession } from "../lib/session";
import { useMyPots } from "./recent";

/** Sign in with a passkey, or make one. No passwords, no seed phrases, no XLM. */
export function Me() {
  const { me, ready, create, signIn, signOut } = useSession();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { pots } = useMyPots();
  const [, nav] = useLocation();
  // Back to where the person was going (starting or joining a pot), only within this app.
  const next = new URLSearchParams(location.search).get("next");
  const after = () => {
    if (next?.startsWith("/") && !next.startsWith("//")) nav(next);
  };
  const go = (fn: () => Promise<unknown>) => async () => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <div className="narrow stack-lg">
        {!ready ? null : me ? (
          <>
            <div className="stack">
              <h1>You're signed in</h1>
              <p>Your Carepot account address. Give it to whoever is setting up your family's pot:</p>
              <div className="address" data-testid="my-address">
                {me}
              </div>
              <button
                type="button"
                className="btn secondary"
                onClick={() => navigator.clipboard.writeText(me)}
              >
                Copy address
              </button>
            </div>
            {pots.length > 0 && (
              <section className="stack">
                <h2>Your pots</h2>
                {pots.map((p) => (
                  <Link key={p.id} href={`/pot/${p.id}`} className="btn block">
                    {p.name}
                  </Link>
                ))}
              </section>
            )}
            <Link href="/start" className="btn secondary block">
              Start a family pot
            </Link>
            <button type="button" className="btn quiet" onClick={go(signOut)} disabled={busy}>
              Sign out on this device
            </button>
          </>
        ) : (
          <>
            <form
              className="card stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) go(() => create(name.trim()).then(after))();
              }}
            >
              <h1>Join your family's pot</h1>
              <p>
                Carepot uses a passkey: your phone's fingerprint, face or PIN. There's no password to forget
                and nothing to write down.
              </p>
              <label className="field">
                <span>Your first name</span>
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="given-name"
                />
              </label>
              <button type="submit" className="btn clay block" disabled={busy || !name.trim()}>
                {busy ? "Creating…" : "Create my passkey"}
              </button>
            </form>
            <div className="stack">
              <p className="muted">Already have a Carepot passkey on this phone?</p>
              <button
                type="button"
                className="btn secondary block"
                onClick={go(() => signIn().then(after))}
                disabled={busy}
              >
                Sign in with my passkey
              </button>
              <p className="muted small">
                Lost your phone? Don't make a new account. Ask your family for the pot's link, open it, and
                choose "If a phone is lost". Two of your brothers or sisters can put this phone on your
                account.
              </p>
            </div>
          </>
        )}
        {error && <p className="note error">{error}</p>}
      </div>
    </Shell>
  );
}
