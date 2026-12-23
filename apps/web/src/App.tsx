import { Route, Switch } from "wouter";
import { Shell } from "./components/Shell";
import { Bill } from "./pages/Bill";
import { Care } from "./pages/Care";
import { CashOut } from "./pages/CashOut";
import { Contribute } from "./pages/Contribute";
import { Demo } from "./pages/Demo";
import { Draft } from "./pages/Draft";
import { Emergency } from "./pages/Emergency";
import { Home } from "./pages/Home";
import { Landing } from "./pages/Landing";
import { Ledger } from "./pages/Ledger";
import { Me } from "./pages/Me";
import { Pay } from "./pages/Pay";
import { PotHome } from "./pages/PotHome";
import { Recovery } from "./pages/Recovery";
import { Rules } from "./pages/Rules";
import { Start } from "./pages/Start";
import { Year } from "./pages/Year";

export function App() {
  return (
    <Switch>
      <Route path="/" component={Landing} />
      <Route path="/app" component={Home} />
      <Route path="/me" component={Me} />
      <Route path="/demo" component={Demo} />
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
        {(p) => <Year id={p.id} year={/^\d{4}$/.test(p.year) ? Number(p.year) : new Date().getFullYear()} />}
      </Route>
      <Route path="/pot/:id/bill/:billId">{(p) => <Bill id={p.id} billId={p.billId} />}</Route>
      <Route>
        <Shell>
          <h1>Page not found</h1>
        </Shell>
      </Route>
    </Switch>
  );
}
