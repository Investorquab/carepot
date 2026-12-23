import { useEffect } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Loading, OutOfReach, Problem, Shell } from "../components/Shell";
import { useStartFamily } from "../components/StartFamily";
import { ROLE } from "../lib/api";
import { useSession } from "../lib/session";
import { readShopCode } from "../lib/shopCode";
import { useMyPots } from "./recent";

/**
 * Where a shop's code lands. On a phone that holds a family's pot it goes straight
 * on to Pay with the shop filled in; on any other it says what is missing.
 */
export function Scanned() {
  const search = useSearch();
  const code = readShopCode(search);
  const { ready, wallet, demo, demoAs, actAs, offline, retry } = useSession();
  const { pots, loading } = useMyPots();
  const { start, busy, status } = useStartFamily();
  const [, go] = useLocation();

  const mama = demo?.members.find((m) => m.role === ROLE.Parent)?.addr;
  const acting = demo?.members.find((m) => m.addr === demoAs);
  // A signed-in person's own pot comes before a demo family they once tried.
  const inDemo = !!demo?.pot && (!!demoAs || pots.length === 0);
  const pot = inDemo ? demo.pot : pots.length === 1 ? pots[0]?.id : null;
  const sure = ready && !loading && !!code;
  useEffect(() => {
    if (!sure || !pot) return;
    // Siblings don't pay from the pot, so in the demo it is Mama who stands at the counter.
    if (inDemo && mama && (!acting || acting.role === ROLE.Sibling)) actAs(mama);
    go(`/pot/${pot}/pay?${search}`, { replace: true });
  }, [sure, pot, inDemo, mama, acting, actAs, go, search]);

  if (!code)
    return (
      <Shell>
        <Problem>This isn't a code Carepot can read. Ask the shop for a new one.</Problem>
      </Shell>
    );
  if (!ready || loading || pot)
    return (
      <Shell>
        <Loading what="your family's pot" />
      </Shell>
    );
  return (
    <Shell>
      <div className="narrow stack-lg">
        <div className="stack">
          <h1>Pay {code.name}</h1>
          {pots.length > 1 ? (
            <p>Which pot pays?</p>
          ) : (
            <p>
              This is a shop's code for Carepot, a pot that a family fills together for a parent. On the phone
              that spends from the pot it opens the payment, with the shop filled in.
            </p>
          )}
        </div>
        {pots.length > 1 ? (
          pots.map((p) => (
            <Link key={p.id} href={`/pot/${p.id}/pay?${search}`} className="btn block">
              {p.name}
            </Link>
          ))
        ) : (
          <>
            {status}
            {demo && mama && (
              <div className="stack">
                <button
                  type="button"
                  className="btn clay big block"
                  disabled={busy}
                  // Once there is a family, the effect above goes on to Pay as Mama.
                  onClick={() => start()}
                >
                  Try it in a demo family
                </button>
                <p className="small muted">
                  You pay as Mama, on Stellar testnet with test money. No wallet, no sign-up.
                </p>
              </div>
            )}
            {offline && <OutOfReach onRetry={retry} />}
            <div className="stack">
              <h2>Your family has a pot?</h2>
              {wallet ? (
                <p>
                  Your account isn't in one yet. Give its address to whoever is setting the pot up:{" "}
                  <Link href="/me">see your account</Link>.
                </p>
              ) : (
                <Link
                  href={`/me?next=${encodeURIComponent(`/pay?${search}`)}`}
                  className="btn secondary block"
                >
                  Sign in with your passkey
                </Link>
              )}
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}
