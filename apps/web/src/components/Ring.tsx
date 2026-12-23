import { useCallback, useEffect, useState } from "react";
import { type MemberView, type PotView, ROLE } from "../lib/api";
import { plainError } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { type Ringing, ringing, stillHere, turnOff, turnOn } from "../lib/ring";

const LATER = "carepot.ring-later";

/**
 * Ringing on this phone, for the person using it: an offer while it is off, a
 * short line once it is on. Shows nothing where it can't work.
 */
export function Ring({ pot, me }: { pot: PotView; me: MemberView }) {
  const { t, lang } = useI18n();
  const [state, setState] = useState<Ringing>("never");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [later, setLater] = useState(() => localStorage.getItem(LATER) !== null);
  const parent = me.role === ROLE.Parent;

  useEffect(() => {
    let gone = false;
    ringing(pot.id, me.addr).then((s) => {
      if (gone) return;
      setState(s);
      if (s === "on")
        stillHere(pot.id, me.addr, parent ? lang : "en")
          .then((now) => gone || setState(now))
          .catch(() => {});
    });
    return () => {
      gone = true;
    };
  }, [pot.id, me.addr, lang, parent]);

  const go = useCallback(async (fn: () => Promise<Ringing>) => {
    setBusy(true);
    setError("");
    try {
      setState(await fn());
    } catch (e) {
      setError(plainError(e));
    } finally {
      setBusy(false);
    }
  }, []);

  if (state === "on")
    return (
      <p className="small muted" data-testid="ring">
        {parent ? t("ring_on") : "This phone rings when the family needs you."}{" "}
        <button
          type="button"
          className="linklike"
          disabled={busy}
          onClick={() => go(() => turnOff(pot.id, me.addr))}
        >
          {parent ? t("ring_stop") : "Stop"}
        </button>
      </p>
    );
  if (state === "never" || (later && state !== "off")) return null;
  const offer = parent ? t("ring_offer") : "Ring this phone when the family needs you";
  if (later)
    return (
      <p className="small" data-testid="ring">
        <button type="button" className="linklike" onClick={() => setLater(false)}>
          {offer}
        </button>
      </p>
    );
  return (
    <section className="note ring" aria-label={offer} data-testid="ring">
      <div className="stack-sm">
        <p>
          <b>{offer}</b>
        </p>
        <p className="small">
          {state === "blocked"
            ? "Notifications are off for Carepot in this browser. Allow them in its settings for this site, then come back."
            : state === "home-screen"
              ? "On an iPhone, put Carepot on your Home Screen first: tap Share, then Add to Home Screen. Open it from there, and this button appears."
              : parent
                ? t("ring_why")
                : "For a bill that waits, a vote or an emergency, even with the app closed. One tap takes you to it."}
        </p>
        {error && <p className="small error">{error}</p>}
      </div>
      <div className="row actions">
        {state === "off" && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => go(() => turnOn(pot.id, me.addr, parent ? lang : "en"))}
          >
            {busy ? "…" : parent ? t("ring_do") : "Ring this phone"}
          </button>
        )}
        <button
          type="button"
          className="btn quiet"
          disabled={busy}
          onClick={() => {
            localStorage.setItem(LATER, "1");
            setLater(true);
          }}
        >
          {parent ? t("not_now") : "Not now"}
        </button>
      </div>
    </section>
  );
}
