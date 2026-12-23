import { type ComponentType, lazy, Suspense, useEffect, useRef } from "react";
import { Route, Switch, useLocation } from "wouter";
import { Broken } from "./components/Broken";
import { Shell } from "./components/Shell";
import { titleOf } from "./lib/titles";
import { loadStellar } from "./lib/wallet";
import { Landing } from "./pages/Landing";

/** The rest of the app, loaded behind the first page. */
const loadPages = () => import("./pages");
type Pages = Awaited<ReturnType<typeof loadPages>>;
const page = <P,>(pick: (all: Pages) => ComponentType<P>) =>
  lazy(async () => ({ default: pick(await loadPages()) }));

const Bill = page((all) => all.Bill);
const Care = page((all) => all.Care);
const CashOut = page((all) => all.CashOut);
const Contribute = page((all) => all.Contribute);
const Demo = page((all) => all.Demo);
const Draft = page((all) => all.Draft);
const Emergency = page((all) => all.Emergency);
const Home = page((all) => all.Home);
const Ledger = page((all) => all.Ledger);
const Me = page((all) => all.Me);
const Pay = page((all) => all.Pay);
const PotHome = page((all) => all.PotHome);
const Rules = page((all) => all.Rules);
const Scanned = page((all) => all.Scanned);
const Shop = page((all) => all.Shop);
const Start = page((all) => all.Start);
const Year = page((all) => all.Year);
const Recovery = lazy(async () => ({ default: (await import("./pages/Recovery")).Recovery }));

/** A new page starts at its top, under its own name. Going back keeps the place. */
function usePageChange(loc: string) {
  const back = useRef(false);
  const last = useRef(loc);
  useEffect(() => {
    const on = () => {
      back.current = true;
    };
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  useEffect(() => {
    document.title = titleOf(loc);
    if (last.current === loc) return;
    last.current = loc;
    if (!back.current) scrollTo({ top: 0, behavior: "instant" });
    back.current = false;
    // Screen readers and the Tab key carry on from the new page, not from a link that is gone.
    document.querySelector("main")?.focus({ preventScroll: true });
  }, [loc]);
}

export function App() {
  const [loc] = useLocation();
  usePageChange(loc);
  // Fetched while the visitor reads, so that the next tap doesn't wait for it.
  const next = loc === "/" ? loadPages : loadStellar;
  useEffect(() => {
    const t = setTimeout(() => next().catch(() => {}), 500);
    return () => clearTimeout(t);
  }, [next]);
  return (
    <Broken key={loc}>
      <Suspense fallback={<Shell>{null}</Shell>}>
        <Switch>
          <Route path="/" component={Landing} />
          <Route path="/app" component={Home} />
          <Route path="/me" component={Me} />
          <Route path="/demo" component={Demo} />
          <Route path="/pay" component={Scanned} />
          <Route path="/shop" component={Shop} />
          <Route path="/start" component={Start} />
          <Route path="/draft/:id">{(p) => <Draft id={p.id} />}</Route>
          <Route path="/pot/:id">{(p) => <PotHome id={p.id} />}</Route>
          <Route path="/pot/:id/add">{(p) => <Contribute id={p.id} />}</Route>
          <Route path="/pot/:id/pay">{(p) => <Pay id={p.id} />}</Route>
          <Route path="/pot/:id/ledger">{(p) => <Ledger id={p.id} />}</Route>
          <Route path="/pot/:id/rules">{(p) => <Rules id={p.id} />}</Route>
          <Route path="/pot/:id/emergency">{(p) => <Emergency id={p.id} />}</Route>
          <Route path="/pot/:id/cashout">{(p) => <CashOut id={p.id} />}</Route>
          <Route path="/pot/:id/care">{(p) => <Care id={p.id} />}</Route>
          <Route path="/pot/:id/recovery">{(p) => <Recovery id={p.id} />}</Route>
          <Route path="/pot/:id/year/:year">
            {(p) => (
              <Year id={p.id} year={/^\d{4}$/.test(p.year) ? Number(p.year) : new Date().getFullYear()} />
            )}
          </Route>
          <Route path="/pot/:id/bill/:billId">{(p) => <Bill id={p.id} billId={p.billId} />}</Route>
          <Route>
            <Shell>
              <h1>Page not found</h1>
            </Shell>
          </Route>
        </Switch>
      </Suspense>
    </Broken>
  );
}
