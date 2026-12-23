import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { api } from "../lib/api";
import { guide } from "../lib/guide";
import { LIVE, useProposals } from "../lib/hooks";
import { useSession } from "../lib/session";
import { SecondPhone } from "./SecondPhone";

const HIDDEN = "carepot.guide-hidden";

/** The next step of the guided path, on every page of the visitor's demo family. */
export function DemoGuide() {
  const { demo, demoAs, family, actAs } = useSession();
  const [at, go] = useLocation();
  const query = useSearch();
  const [linking, setLinking] = useState(false);
  const [hidden, setHidden] = useState(() => sessionStorage.getItem(HIDDEN) !== null);
  const pot = demo?.pot ?? "";
  const bills = useQuery({
    queryKey: ["bills", pot],
    queryFn: () => api.bills(pot),
    refetchInterval: LIVE,
    enabled: !!pot,
  });
  const votes = useProposals(pot);
  if (!demo || !demoAs || !at.startsWith(`/pot/${pot}`) || !bills.data || !votes.data) return null;
  const steps = guide({
    pot,
    people: demo.members,
    payees: demo.payees,
    bills: bills.data,
    votes: votes.data,
  });
  if (!steps.length) return null;
  const hide = (v: boolean) => {
    if (v) sessionStorage.setItem(HIDDEN, "1");
    else sessionStorage.removeItem(HIDDEN);
    setHidden(v);
  };
  const n = steps.findIndex((s) => !s.done);
  const next = steps[n];
  const there = next && demoAs === next.who.addr && `${at}${query && "?"}${query}` === next.href;
  return (
    <section className="guide" aria-label="Guided path" data-testid="guide">
      {hidden ? null : next ? (
        <>
          <p className="guide-step">
            <b>
              Step {n + 1} of {steps.length}. {next.what}.
            </b>{" "}
            {there ? next.press : next.why}
          </p>
          {!there && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                actAs(next.who.addr);
                go(next.href);
              }}
            >
              Do it as {next.who.name}
            </button>
          )}
        </>
      ) : (
        <>
          <p className="guide-step">
            <b>That's the whole of it.</b> A payment inside the limits, one the family had to approve, a rule
            changed by vote, and an emergency. Every step is on the ledger with its Stellar transaction.
          </p>
          <Link className="btn" href={`/pot/${pot}/ledger`}>
            Open the ledger
          </Link>
        </>
      )}
      <div className="guide-more">
        {!hidden && (
          <details>
            <summary>All {steps.length} steps</summary>
            <ol>
              {steps.map((s, i) => (
                <li key={s.what} className={s.done ? "done" : ""}>
                  <span className="guide-mark" aria-hidden="true">
                    {s.done ? "✓" : i + 1}
                  </span>
                  <span>
                    <b>{s.what}.</b> {s.why}
                    {s.done && <span className="visually-hidden"> Done.</span>}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        )}
        <button type="button" className="demo-leave" onClick={() => setLinking(true)}>
          Second phone
        </button>
        <button type="button" className="demo-leave" onClick={() => hide(!hidden)}>
          {hidden ? "Show the guided path" : "Hide"}
        </button>
      </div>
      {linking && family && <SecondPhone family={family} onClose={() => setLinking(false)} />}
    </section>
  );
}
