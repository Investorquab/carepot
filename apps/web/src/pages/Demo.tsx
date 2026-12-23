import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { SecondPhone } from "../components/SecondPhone";
import { Loading, OutOfReach, Problem, Shell } from "../components/Shell";
import { ROLE } from "../lib/api";
import { familyFromLink } from "../lib/demo";
import { plainError } from "../lib/errors";
import { useSession } from "../lib/session";

const WHAT: Record<number, string> = {
  [ROLE.Parent]:
    "Lives in Ibadan. Pays the pharmacy, the market and the clinic from her phone. Small bills pay at once; bigger ones wait for the family.",
  [ROLE.Sibling]:
    "Lives abroad. Adds money, sees every payment, and approves or declines what Mama's limits hold back.",
  [ROLE.Carer]: "Lives near Mama. Pays day-to-day costs within a smaller limit than hers.",
};
const CITY: Record<string, string> = {
  Tunde: "London",
  Bisi: "Houston",
  Kemi: "Toronto",
  Dayo: "Ibadan",
  Mama: "Ibadan",
};

/** Get a family pot of your own, pick a member, and use Carepot as them, with no wallet. */
export function Demo() {
  const { demo, family, ready, startDemo, actAs, offline, retry } = useSession();
  const [, go] = useLocation();
  /** Nothing, asking for a family, or waiting while one is made. */
  const [step, setStep] = useState<"idle" | "asking" | "making">("idle");
  const [joined, setJoined] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState("");

  const start = useCallback(
    async (o: Parameters<typeof startDemo>[0]) => {
      setError("");
      setStep("asking");
      try {
        return await startDemo({ ...o, onWait: () => setStep("making") });
      } catch (e) {
        setError(plainError(e));
        return null;
      } finally {
        setStep("idle");
      }
    },
    [startDemo],
  );
  // Opened from another phone's code: the same family, a person of your own.
  const link = useRef(familyFromLink(location.hash));
  useEffect(() => {
    const from = link.current;
    if (!demo || !from) return;
    link.current = null;
    history.replaceState(null, "", location.pathname);
    void start({ from }).then((pot) => setJoined(pot === from.pot));
  }, [demo, start]);

  if (!ready)
    return (
      <Shell>
        <Loading what="the demo" />
      </Shell>
    );
  if (offline && !demo)
    return (
      <Shell>
        <OutOfReach onRetry={retry} />
      </Shell>
    );
  if (!demo)
    return (
      <Shell>
        <Problem>This server isn't running the demo right now.</Problem>
      </Shell>
    );
  // Mama first: her screen is the one most people should see.
  const order = [...demo.members].sort((a, b) =>
    a.role === ROLE.Parent ? -1 : b.role === ROLE.Parent ? 1 : 0,
  );
  const busy = step !== "idle";
  return (
    <Shell>
      <div className="stack-lg">
        <div className="stack narrow" style={{ marginInline: 0 }}>
          <p className="eyebrow">Try it</p>
          <h1>{joined ? "You've joined the family. Who are you?" : "Be one of the Adeyemis"}</h1>
          <p className="muted">
            Three siblings abroad share the cost of caring for their mother in Ibadan. You get a family pot of
            your own: a real contract on Stellar testnet with real payments, approvals and votes, which no
            other visitor can touch. No wallet, no sign-up, and the fees are paid for you.
          </p>
          <p>
            Choose who you want to be. You can change person at any time, and a short path shows you around.
          </p>
        </div>

        <div aria-live="polite">
          {step === "making" && (
            <div className="note row" data-testid="making">
              <div className="spinner" />
              <p>
                Making your family on Stellar testnet: its pot, its first payments and its first votes. This
                takes about half a minute.
              </p>
            </div>
          )}
          {error && <Problem>{error}</Problem>}
        </div>

        <ul className="demo-people">
          {order.map((m) => (
            <li key={m.addr}>
              <button
                type="button"
                className={`demo-person ${m.role === ROLE.Parent ? "is-parent" : ""}`}
                disabled={busy}
                onClick={async () => {
                  const pot = await start({});
                  if (!pot) return;
                  actAs(m.addr);
                  go(`/pot/${pot}`);
                }}
              >
                <span className="demo-name">{m.name}</span>
                <span className="small muted">
                  {m.role === ROLE.Parent ? "Parent" : m.role === ROLE.Carer ? "Carer" : "Sibling"}
                  {CITY[m.name] ? `, ${CITY[m.name]}` : ""}
                </span>
                <span>{WHAT[m.role]}</span>
              </button>
            </li>
          ))}
        </ul>

        {family && (
          <div className="row actions">
            <button type="button" className="btn secondary" onClick={() => setLinking(true)} disabled={busy}>
              Open it on a second phone
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => start({ fresh: true }).then((pot) => pot && setJoined(false))}
            >
              Start over with a new family
            </button>
          </div>
        )}
        <p className="small muted">
          Test money only: at most $50 a payment, to the family's own payees or a test bank account.
          {demo.example && (
            <>
              {" "}
              Or just look at{" "}
              <Link href={`/pot/${demo.example}`}>a family that has already done all of this</Link>.
            </>
          )}
        </p>
      </div>
      {linking && family && <SecondPhone family={family} onClose={() => setLinking(false)} />}
    </Shell>
  );
}
