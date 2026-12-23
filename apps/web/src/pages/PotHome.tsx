import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link } from "wouter";
import { useAction } from "../components/Action";
import { BillCard } from "../components/BillCard";
import { CareCard } from "../components/CareCard";
import { CodeBadge } from "../components/CodeBadge";
import { ExampleStory } from "../components/ExampleStory";
import { Feed } from "../components/Feed";
import { GetReady } from "../components/GetReady";
import { KoloPanel } from "../components/KoloPanel";
import { Ring } from "../components/Ring";
import { Shell, Waiting } from "../components/Shell";
import { BILL, ROLE, VOTE } from "../lib/api";
import {
  monthlyOf,
  namer,
  onDay,
  siblings,
  useMember,
  usePot,
  useProposals,
  useRefresh,
  viewerCurrency,
} from "../lib/hooks";
import { percent, potCode, potCurrency, show } from "../lib/money";
import { isHelperPhone, recoveryApi } from "../lib/recoveryBoard";
import { useSession } from "../lib/session";
import { monthSummary, shareReminder, whatsappLink } from "../lib/share";
import { ParentHome } from "./ParentHome";
import { rememberPot } from "./recent";

export function PotHome({ id }: { id: string }) {
  const { pot, ledger, bills, rates } = usePot(id);
  const proposals = useProposals(id);
  const me = useMember(pot.data);
  const { me: wallet, ready, demo, demoAs } = useSession();
  const refresh = useRefresh(id);
  const { run, sheet, busy } = useAction(refresh);
  const recovery = useQuery({
    queryKey: ["recovery", id],
    queryFn: () => recoveryApi.board(id),
    refetchInterval: 15_000,
    enabled: !!me && me.role === ROLE.Sibling,
  });
  const asks =
    me && isHelperPhone(id, me.addr)
      ? (recovery.data?.requests ?? []).filter((r) => r.status === "open" && r.account !== me.addr)
      : [];
  useEffect(() => {
    if (pot.data && me && !demoAs) rememberPot(id, pot.data.name);
  }, [pot.data, me, demoAs, id]);

  if (!pot.data || !ready) return <Waiting id={id} on={pot} />;
  const p = pot.data;
  if (me?.role === ROLE.Parent) return <ParentHome pot={p} me={me} />;

  const r = rates.data;
  const currency = viewerCurrency(me, r);
  const name = namer(p, bills.data);
  const held = (bills.data ?? []).filter((b) => b.status === BILL.Held);
  const share = p.shares.find((s) => s.addr === me?.addr);
  const monthly = monthlyOf(p, me?.addr);
  const isCarer = me?.role === ROLE.Carer;
  const isExample = demo?.example === id;
  const nowS = Date.now() / 1000;
  const myVotes = (proposals.data ?? []).filter(
    (x) =>
      x.status === VOTE.Open &&
      x.closesAt > nowS &&
      !!me &&
      !x.yes.includes(me.addr) &&
      !x.no.includes(me.addr),
  );

  return (
    <Shell potId={id} potName={p.name}>
      <div className="stack-lg">
        <section className="spread" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <div>
            <p className="eyebrow">{me ? `Hello ${me.name}` : p.name}</p>
            <h1 className="num" data-testid="balance">
              {show(p.totals.balance, currency, r)}{" "}
              <span className="muted" style={{ fontSize: 19, fontWeight: 400 }}>
                in the pot
              </span>
            </h1>
            {currency !== potCurrency() && (
              <p className="muted small num">
                {show(p.totals.balance, potCurrency(), r)} in {potCode()}
              </p>
            )}
          </div>
          <div className="row actions">
            {me && me.role === ROLE.Sibling && (
              <Link href={`/pot/${id}/add`} className="btn clay">
                Add money
              </Link>
            )}
            {isCarer && (
              <Link href={`/pot/${id}/pay`} className="btn clay">
                Pay a bill
              </Link>
            )}
            {me && (
              <Link href={`/pot/${id}/care`} className="btn secondary">
                Log care
              </Link>
            )}
            {me && (
              <Link href={`/pot/${id}/emergency`} className="btn urgent">
                Emergency
              </Link>
            )}
          </div>
        </section>

        {isExample && <ExampleStory pot={p} />}

        {!me && !isExample && (
          <div className="note">
            {wallet
              ? "You're signed in, but not as a member of this pot. You can look; only members can add or approve."
              : "You're looking at this pot without signing in."}{" "}
            {!wallet && <Link href="/me">Sign in with your passkey</Link>}
          </div>
        )}

        {asks.length > 0 && (
          <Link href={`/pot/${id}/recovery`} className="note vote-note" data-testid="help-note">
            {asks.length === 1
              ? `${p.members.find((m) => m.addr === asks[0]?.account)?.name ?? "Someone"} has a new phone and needs your help.`
              : `${asks.length} family members need your help with a new phone.`}
          </Link>
        )}

        {myVotes.length > 0 && (
          <Link href={`/pot/${id}/rules`} className="note vote-note">
            {myVotes.length === 1
              ? "The family is voting on a rule change. Have your say."
              : `${myVotes.length} rule changes are waiting for your vote.`}
          </Link>
        )}

        {held.length > 0 && (
          <section className="stack" aria-labelledby="held-h">
            <h2 id="held-h">
              {held.length === 1 ? "A bill is waiting for the family" : `${held.length} bills are waiting`}
            </h2>
            {held.map((b) => (
              <BillCard
                key={b.id}
                bill={b}
                pot={p}
                bills={bills.data}
                me={me}
                name={name}
                currency={currency}
                rates={r}
                run={run}
                busy={busy}
              />
            ))}
          </section>
        )}

        {me && <Ring pot={p} me={me} />}
        {me && <GetReady pot={p} me={me} />}

        <div className="grid-2">
          <div className="stack">
            <KoloPanel pot={p} currency={currency} rates={r} />
            {me?.role === ROLE.Sibling && share && (
              <section className="card stack" aria-labelledby="share-h">
                <h3 id="share-h">Your share</h3>
                <p>
                  You agreed to {percent(share.agreedBps)} of what{" "}
                  {p.members.find((m) => m.role === ROLE.Parent)?.name ?? "your parent"} needs. You've put in{" "}
                  <b className="num">{show(share.given, currency, r)}</b> so far; your fair part of everything
                  given is <b className="num">{show(share.fair, currency, r)}</b>.
                </p>
                {monthly && (
                  <p>
                    Your <b className="num">{show(monthly.amount, currency, r)}</b> a month goes in by itself
                    {monthly.next > nowS ? `, next ${onDay(monthly.next)}` : ""}.
                  </p>
                )}
                <Link href={`/pot/${id}/add`} className="btn secondary">
                  {p.monthly && !monthly ? "Add money, once or every month" : "Add money"}
                </Link>
              </section>
            )}
            <CareCard pot={p} />
            {me && (
              <section className="card stack" aria-labelledby="share-wa-h">
                <h3 id="share-wa-h">Keep the family in the loop</h3>
                <p className="small muted">
                  Opens WhatsApp with the message written. You choose who gets it.
                </p>
                <a
                  className="btn secondary"
                  href={whatsappLink(monthSummary(p, currency, r, name))}
                  target="_blank"
                  rel="noreferrer"
                >
                  Share this month
                </a>
                {p.shares
                  .filter((s) => BigInt(s.diff) < 0n && s.addr !== me.addr)
                  .map((s) => {
                    const m = p.members.find((x) => x.addr === s.addr);
                    if (!m) return null;
                    return (
                      <a
                        key={s.addr}
                        className="btn quiet"
                        href={whatsappLink(shareReminder(p, m, s, viewerCurrency(m, r), r))}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Remind {m.name} about their share
                      </a>
                    );
                  })}
                <p>
                  <Link href={`/pot/${id}/year/${new Date().getFullYear()}`} className="small">
                    See the family's {new Date().getFullYear()}
                  </Link>
                </p>
              </section>
            )}
          </div>
          <section className="card stack" aria-labelledby="feed-h">
            <div className="spread">
              <h2 id="feed-h">What happened</h2>
              <Link href={`/pot/${id}/ledger`} className="small">
                Full ledger
              </Link>
            </div>
            <Feed
              rows={(ledger.data ?? []).slice(0, 8)}
              pot={p}
              name={name}
              currency={currency}
              rates={r}
              bills={bills.data ?? []}
            />
          </section>
        </div>

        <section className="card stack" aria-labelledby="family-h">
          <h2 id="family-h">The family</h2>
          <p className="muted small">
            {siblings(p).length} siblings share the cost. A bill over someone's limit waits until{" "}
            {p.config.approvalsNeeded === 1 ? "one other person" : `${p.config.approvalsNeeded} other people`}{" "}
            in the family{" "}
            {p.members.some((m) => m.role === ROLE.Carer) ? "(a sibling or the carer) " : "(a sibling) "}
            {p.config.approvalsNeeded === 1 ? "approves" : "approve"} it. Nobody can change these rules alone.{" "}
            <Link href={`/pot/${id}/rules`}>See the rules and votes</Link>
            {" · "}
            <Link href={`/pot/${id}/recovery`}>If a phone is lost</Link>
          </p>
          <ul className="legend">
            {p.members.map((m) => (
              <li key={m.addr} style={{ gridTemplateColumns: "1fr auto" }}>
                <span className="who">
                  <b>{m.name}</b>
                  <span>
                    {["Sibling", "Parent", "Carer at home"][m.role]}
                    {m.city && ` · ${m.city}`}
                  </span>
                </span>
                <span className="rule num">
                  {m.role === ROLE.Sibling
                    ? "bills go to the family"
                    : `${show(m.dayLimit, currency, r)} a day · ${show(m.periodLimit, currency, r)} a month`}
                </span>
              </li>
            ))}
          </ul>
          <CodeBadge potId={id} />
        </section>
      </div>
      {sheet}
    </Shell>
  );
}
