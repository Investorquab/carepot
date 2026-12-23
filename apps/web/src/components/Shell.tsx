import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { NotFound, Offline } from "../lib/api";
import { useLostTouch } from "../lib/hooks";
import { useSession } from "../lib/session";
import { DemoBanner } from "./DemoBanner";
import { Wordmark } from "./Kolo";

export function Shell({
  potId,
  potName,
  children,
}: {
  potId?: string;
  potName?: string;
  children: ReactNode;
}) {
  const [loc] = useLocation();
  const { me, ready, demoAs } = useSession();
  const lostTouch = useLostTouch(potId);
  const nav = potId
    ? [
        { href: `/pot/${potId}`, label: "Home" },
        { href: `/pot/${potId}/ledger`, label: "Ledger" },
        { href: `/pot/${potId}/rules`, label: "Rules" },
      ]
    : [];
  return (
    <>
      <DemoBanner />
      <header className="shell-header">
        <div className="shell-bar">
          <Link href="/" className="brand" aria-label="Carepot home">
            <Wordmark />
          </Link>
          {potName && <span className="shell-pot">{potName}</span>}
          <nav className="shell-nav" aria-label="Main">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} aria-current={loc === n.href ? "page" : undefined}>
                {n.label}
              </Link>
            ))}
            {ready && !demoAs && (
              <Link href="/me" aria-current={loc === "/me" ? "page" : undefined}>
                {me ? "Me" : "Sign in"}
              </Link>
            )}
          </nav>
        </div>
      </header>
      <main className="shell-main" tabIndex={-1}>
        {lostTouch && (
          <p className="note" role="status">
            Can't reach the Carepot server right now. This is how the pot looked a moment ago.
          </p>
        )}
        {children}
      </main>
    </>
  );
}

export function Loading({ what = "the pot" }: { what?: string }) {
  return (
    <div className="row muted" role="status">
      <div className="spinner" /> Loading {what}…
    </div>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return (
    <div className="note error" role="alert">
      {children}
    </div>
  );
}

/** The server didn't answer: say so, and let people try again. */
export function OutOfReach({ onRetry }: { onRetry: () => unknown }) {
  return (
    <div className="note error stack" role="alert">
      <p>{new Offline().message}</p>
      <button type="button" className="btn secondary" onClick={() => onRetry()}>
        Try again
      </button>
    </div>
  );
}

/** What a pot's page shows until the pot is here: loading, no such pot, or no connection. */
export function Waiting({
  id,
  on,
  what,
}: {
  id: string;
  on: { error: Error | null; refetch: () => unknown };
  what?: string;
}) {
  if (on.error instanceof NotFound)
    return (
      <Shell>
        <Problem>
          We couldn't find this pot. Check the link, or ask whoever invited you for a new one.
        </Problem>
      </Shell>
    );
  return <Shell potId={id}>{on.error ? <OutOfReach onRetry={on.refetch} /> : <Loading what={what} />}</Shell>;
}
