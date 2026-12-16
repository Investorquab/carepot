import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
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
      <main className="shell-main">{children}</main>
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
