import type { Currency } from "@carepot/core";
import { CURRENCY } from "@carepot/core";
import type { Change } from "@carepot/pot-client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type Outcome, useAction } from "../components/Action";
import { NewPayeeFields, NOBODY } from "../components/NewPayee";
import { PayeeTiles } from "../components/PayeeTiles";
import { Shell, Waiting } from "../components/Shell";
import { bankLabel } from "../lib/anchor";
import {
  type ChangeView,
  type MemberView,
  type PotView,
  type ProposalView,
  type Rates,
  ROLE,
  VOTE,
} from "../lib/api";
import { type DemoChange, unitsToDecimal } from "../lib/demo";
import {
  ago,
  namer,
  useMember,
  usePot,
  useProposals,
  useRefresh,
  useSettled,
  viewerCurrency,
} from "../lib/hooks";
import { show, toPotUnits } from "../lib/money";
import { copied, short } from "../lib/payees";
import { DEMO_WAITS, isNoCap, NO_CAP, votesFor, WAITS, waitText } from "../lib/rules";
import { useSession } from "../lib/session";
import { send, votesNeeded } from "../lib/wallet";

const ROLES = ["Sibling", "Parent", "Carer at home"];
const voters = (p: PotView) => p.members.filter((m) => m.role !== ROLE.Parent);
const most = (p: PotView) => votesFor(voters(p).length, 0).stricter;
const yeses = (n: number) => `${n} yes vote${n === 1 ? "" : "s"}`;

/**
 * The family's rules, and the only way to change them: a vote. Siblings and
 * carers vote. Making a rule stricter takes most of them; a change that could let
 * more money out takes at least as many people as approving a bill does. The pot
 * counts, and says how many each change needs.
 */
export function Rules({ id }: { id: string }) {
  const { pot, bills, rates } = usePot(id);
  const proposals = useProposals(id);
  const me = useMember(pot.data);
  const refresh = useRefresh(id);
  const { run, sheet, busy } = useAction(refresh);
  // Any new reserve counts as a rule that could let more money out. Pots made before v0.4.0 answer null.
  const looser = useQuery({
    queryKey: ["votes-looser", id, pot.data?.config.approvalsNeeded, pot.data?.members.length],
    queryFn: () => votesNeeded(id, { tag: "SetReserve", values: [BigInt(pot.data?.config.reserve ?? "0")] }),
    enabled: !!pot.data,
  });

  if (!pot.data) return <Waiting id={id} on={pot} what="the rules" />;
  const p = pot.data;
  const r = rates.data;
  const currency = viewerCurrency(me, r);
  const name = namer(p, bills.data);
  const nowS = Date.now() / 1000;
  const all = [...(proposals.data ?? [])].reverse();
  const open = all.filter((x) => x.status === VOTE.Open && x.closesAt > nowS);
  const past = all.filter((x) => !(x.status === VOTE.Open && x.closesAt > nowS)).slice(0, 6);
  const reserve = BigInt(p.config.reserve ?? "0");
  const trusted = p.payees ?? [];
  const hasVotes = p.config.reserve !== undefined;

  return (
    <Shell potId={id} potName={p.name}>
      <div className="stack-lg">
        <div className="stack">
          <h1>Family rules</h1>
          <p className="muted">
            These rules live in the pot itself. Nobody can change them alone, not even whoever set the pot up.{" "}
            {hasVotes &&
              looser.isSuccess &&
              ((looser.data ?? most(p)) === most(p)
                ? `A change takes ${most(p)} of the ${voters(p).length} people who vote.`
                : `Making a rule stricter takes ${most(p)} of the ${voters(p).length} people who vote; one that could let more money out takes ${looser.data}.`)}
          </p>
        </div>

        {open.length > 0 && (
          <section className="stack" aria-labelledby="open-h">
            <h2 id="open-h">
              {open.length === 1 ? "The family is voting" : `${open.length} votes are open`}
            </h2>
            {open.map((x) => (
              <ProposalCard
                key={x.id}
                x={x}
                pot={p}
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

        <div className="grid-2">
          <section className="card stack" aria-labelledby="spend-h">
            <h2 id="spend-h">Who can spend, and how much</h2>
            <ul className="legend">
              {p.members.map((m) => (
                <li key={m.addr} style={{ gridTemplateColumns: "1fr auto" }}>
                  <span className="who">
                    <b>{m.name}</b>
                    <span>{ROLES[m.role]}</span>
                  </span>
                  <span className="rule num">
                    {m.role === ROLE.Sibling
                      ? "votes and approves"
                      : `${show(m.dayLimit, currency, r)} a day · ${show(m.periodLimit, currency, r)} a month`}
                  </span>
                </li>
              ))}
            </ul>
            <p className="small muted">
              A bill over a limit needs {p.config.approvalsNeeded}{" "}
              {p.config.approvalsNeeded === 1 ? "approval" : "approvals"}.{" "}
              {p.config.approvalsNeeded === 1
                ? "So does an emergency."
                : "An emergency needs only one if it fits the payee's own amount, or what is left of the reserve this month."}
            </p>
          </section>

          <section className="card stack" aria-labelledby="safe-h">
            <h2 id="safe-h">Kept safe</h2>
            {hasVotes ? (
              <>
                <p>
                  <b className="num">{show(reserve, currency, r)}</b> stays in the pot for emergencies.
                  Everyday bills that would dip into it go to the family first.
                </p>
                <h3>Trusted payees</h3>
                {trusted.length === 0 ? (
                  <p className="muted small">
                    None yet. Every new payee waits for the family the first time.
                  </p>
                ) : (
                  <ul className="trusted">
                    {trusted.map((t) => (
                      <li key={t.addr}>
                        {t.name}
                        {p.banks?.[t.addr] && <span className="muted"> · {p.banks[t.addr]}</span>}
                        {t.limit && BigInt(t.limit) > 0n && (
                          <span className="num">
                            {" "}
                            · {isNoCap(t.limit) ? "no cap" : `${show(t.limit, currency, r)} a month`}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="small muted">
                  A payee with its own amount, like a hospital, can be paid up to that much a month beyond
                  anyone's own limits. Paying anyone else waits for the family until they vote to trust them.
                </p>
                <h3>When nobody answers</h3>
                <p className="small" data-testid="emergency-wait">
                  {p.config.emergencyWait
                    ? `If nobody approves or declines an emergency to a trusted payee within ${waitText(p.config.emergencyWait)}, anyone in the family can send it from the reserve.`
                    : "An emergency waits until someone in the family approves it. The family can vote to let it be sent from the reserve after a few hours without an answer."}
                </p>
              </>
            ) : (
              <p className="muted">
                This pot was made before reserves and trusted payees. Its rules are fixed.
              </p>
            )}
          </section>
        </div>

        {hasVotes && me && <Propose pot={p} me={me} currency={currency} rates={r} run={run} busy={busy} />}

        {past.length > 0 && (
          <section className="stack" aria-labelledby="past-h">
            <h2 id="past-h">Earlier votes</h2>
            {past.map((x) => (
              <ProposalCard
                key={x.id}
                x={x}
                pot={p}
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
      </div>
      {sheet}
    </Shell>
  );
}

/** ", up to $500 a month beyond anyone's own limits", or nothing for no own limit. */
function limitText(limit: string | undefined, currency: Currency, r?: Rates): string {
  if (!limit || BigInt(limit) === 0n) return "";
  if (isNoCap(limit)) return ", with no cap beyond anyone's own limits";
  return `, up to ${show(limit, currency, r)} a month beyond anyone's own limits`;
}

export function changeText(
  c: ChangeView,
  name: (a: string) => string,
  currency: Currency,
  r?: Rates,
): string {
  switch (c.kind) {
    case "limits":
      return `Set ${name(c.member)}'s limits to ${show(c.day, currency, r)} a day and ${show(c.period, currency, r)} a month`;
    case "weight":
      return `Change ${name(c.member)}'s agreed share to ${c.weight}`;
    case "trust":
      return `Trust ${c.name} as a payee${limitText(c.limit, currency, r)}`;
    case "payeelim":
      return BigInt(c.limit) === 0n
        ? `Pay ${name(c.payee)} only within each person's own limits`
        : `Let the pot pay ${name(c.payee)}${limitText(c.limit, currency, r)}`;
    case "emwait":
      return c.secs === 0
        ? "Emergencies always wait for someone to approve"
        : `An emergency nobody answers within ${waitText(c.secs)} can be sent from the reserve (trusted payees only)`;
    case "untrust":
      return `Stop trusting ${name(c.payee)}`;
    case "reserve":
      return `Keep ${show(c.amount, currency, r)} in the pot for emergencies`;
    case "approvals":
      return `Bills over a limit need ${c.n} ${c.n === 1 ? "approval" : "approvals"}`;
    case "add":
      return `Add ${c.name} to the family as ${ROLES[c.role]?.toLowerCase() ?? "a member"}`;
    case "remove":
      return `Remove ${name(c.member)} from the family`;
  }
}

/**
 * Trust goes to one account, whatever its name, so the vote says which account it
 * is, and warns when the family already knows that name by another one.
 */
function TrustedAccount({
  pot,
  payee,
  called,
  by,
  open,
}: {
  pot: PotView;
  payee: string;
  called: string;
  by: string;
  open: boolean;
}) {
  const known = pot.banks?.[payee];
  const label = useQuery({
    queryKey: ["bank-label", payee],
    queryFn: () => bankLabel(payee),
    enabled: !known && payee.startsWith("M"),
    staleTime: Infinity,
  });
  const where = known ?? label.data ?? (label.isLoading ? "…" : short(payee));
  const like = open ? copied(pot, called, payee) : undefined;
  if (!like)
    return (
      <p className="small muted" data-testid="account">
        Paid at {where}.{open && ` The name is ${by}'s; ask if you don't know them.`}
      </p>
    );
  const usual = pot.banks?.[like.addr];
  return (
    <p className="note error" data-testid="lookalike">
      Careful: this is not the {like.name} your family trusts{usual ? ` (${usual})` : ""}. The money would go
      to another account ({where}). Call them on a number you know before anyone votes yes.
    </p>
  );
}

function ProposalCard({
  x,
  pot,
  me,
  name,
  currency,
  rates,
  run,
  busy,
}: {
  x: ProposalView;
  pot: PotView;
  me: MemberView | null;
  name: (a: string) => string;
  currency: Currency;
  rates: Rates | undefined;
  run: (title: string, fn: () => Promise<Outcome>) => void;
  busy: boolean;
}) {
  const nowS = Date.now() / 1000;
  const open = x.status === VOTE.Open && x.closesAt > nowS;
  const status = open
    ? "Voting"
    : x.status === VOTE.Passed
      ? "Agreed"
      : x.status === VOTE.Rejected
        ? "Turned down"
        : "Closed without enough votes";
  const needs = x.needs ?? most(pot);
  const canVote =
    open && !!me && me.role !== ROLE.Parent && !x.yes.includes(me.addr) && !x.no.includes(me.addr);
  const vote = (yes: boolean) =>
    run(yes ? "Voting yes" : "Voting no", async () => {
      const r = await send((c) => c.vote({ by: me?.addr ?? "", id: BigInt(x.id), yes }), pot.id, {
        method: "vote",
        id: x.id,
        yes,
      });
      const s = Number(r.result);
      return {
        title:
          s === VOTE.Passed
            ? "Agreed. The rule has changed."
            : s === VOTE.Rejected
              ? "Turned down"
              : "Vote counted",
        detail:
          s === VOTE.Open
            ? `It needs ${yeses(needs)} to pass.`
            : s === VOTE.Passed
              ? "The pot follows the new rule from now on."
              : undefined,
        hash: r.hash,
        tone: s === VOTE.Rejected ? "held" : "ok",
      };
    });
  return (
    <article className={`bill stack vote ${open ? "held" : ""}`} aria-labelledby={`vote-${x.id}`}>
      <div className="spread">
        <span className={`tag ${open ? "" : x.status === VOTE.Passed ? "paid" : "declined"}`}>{status}</span>
        <span className="muted small">
          Change {x.id} · {ago(x.createdAt)}
        </span>
      </div>
      <p id={`vote-${x.id}`} className="lead">
        {changeText(x.change, name, currency, rates)}
      </p>
      {x.change.kind === "trust" && (
        <TrustedAccount pot={pot} payee={x.change.payee} called={x.change.name} by={name(x.by)} open={open} />
      )}
      <p className="small muted">
        Asked by {name(x.by)}. {x.yes.length} yes{x.yes.length ? ` (${x.yes.map(name).join(", ")})` : ""} ·{" "}
        {x.no.length} no{x.no.length ? ` (${x.no.map(name).join(", ")})` : ""}
        {open
          ? ` · needs ${needs} yes · closes ${new Date(x.closesAt * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
          : ""}
      </p>
      {canVote && (
        <div className="bill-actions">
          <button type="button" className="btn ok" onClick={() => vote(true)} disabled={busy}>
            Vote yes
          </button>
          <button type="button" className="btn secondary" onClick={() => vote(false)} disabled={busy}>
            Vote no
          </button>
        </div>
      )}
    </article>
  );
}

type Kind = "trust" | "untrust" | "payeelim" | "limits" | "reserve" | "emwait";
const KINDS: { id: Kind; label: string }[] = [
  { id: "trust", label: "Trust a payee" },
  { id: "untrust", label: "Stop trusting a payee" },
  { id: "payeelim", label: "A payee's own limit" },
  { id: "limits", label: "Change a limit" },
  { id: "reserve", label: "Change the reserve" },
  { id: "emwait", label: "When nobody answers" },
];

function Propose({
  pot,
  me,
  currency,
  rates,
  run,
  busy,
}: {
  pot: PotView;
  me: MemberView;
  currency: Currency;
  rates: Rates | undefined;
  run: (title: string, fn: () => Promise<Outcome>) => void;
  busy: boolean;
}) {
  const { demo } = useSession();
  const inDemo = demo?.pot === pot.id;
  const [kind, setKind] = useState<Kind>("trust");
  const [payee, setPayee] = useState("");
  const [fresh, setFresh] = useState(NOBODY);
  const spenders = pot.members.filter((m) => m.role !== ROLE.Sibling);
  const [member, setMember] = useState(spenders[0]?.addr ?? "");
  const [day, setDay] = useState("");
  const [month, setMonth] = useState("");
  const [reserve, setReserve] = useState("");
  const [ownLimit, setOwnLimit] = useState("");
  const [noCap, setNoCap] = useState(false);
  const waits = inDemo ? DEMO_WAITS : WAITS;
  const [wait, setWait] = useState(waits[2] ?? 0);
  const trusted = pot.payees ?? [];
  const units = (v: string) => (v.trim() ? toPotUnits(Number(v.replace(/,/g, "")), currency, rates) : -1n);
  // A payee's own monthly limit: none, an amount, or (outside the demo) no cap.
  const own = noCap && !inDemo ? NO_CAP : ownLimit.trim() ? units(ownLimit) : 0n;
  let change: Change | null = null;
  let body: DemoChange | null = null;
  const known = trusted.find((t) => t.addr === fresh.addr);
  const like = fresh.addr ? copied(pot, fresh.name, fresh.addr) : undefined;
  if (kind === "trust") {
    const n = fresh.name.trim();
    if (fresh.addr && n && !known && own >= 0n) {
      change = { tag: "TrustPayee", values: [fresh.addr, n, own] };
      body = { kind: "trust", payee: fresh.addr, name: n, limit: unitsToDecimal(own) };
    }
  } else if (kind === "payeelim") {
    if (trusted.some((t) => t.addr === payee) && own >= 0n) {
      change = { tag: "SetPayeeLimit", values: [payee, own] };
      body = { kind: "payeelim", payee, limit: unitsToDecimal(own) };
    }
  } else if (kind === "emwait") {
    change = { tag: "SetEmergencyWait", values: [BigInt(wait)] };
    body = { kind: "emwait", secs: wait };
  } else if (kind === "untrust") {
    if (trusted.some((t) => t.addr === payee)) {
      change = { tag: "RemovePayee", values: [payee] };
      body = { kind: "untrust", payee };
    }
  } else if (kind === "limits") {
    const d = units(day);
    const m = units(month);
    if (d > 0n && m >= d && spenders.some((s) => s.addr === member)) {
      change = { tag: "SetLimits", values: [member, d, m] };
      body = { kind: "limits", member, day: unitsToDecimal(d), period: unitsToDecimal(m) };
    }
  } else {
    const a = units(reserve);
    if (a >= 0n) {
      change = { tag: "SetReserve", values: [a] };
      body = { kind: "reserve", amount: unitsToDecimal(a) };
    }
  }

  // The pot says how many people this very change takes.
  const asked = useSettled(
    change ? JSON.stringify(change, (_, v) => (typeof v === "bigint" ? `${v}` : v)) : "",
  );
  const takes = useQuery({
    queryKey: ["votes-needed", pot.id, asked],
    queryFn: () => (change ? votesNeeded(pot.id, change) : null),
    enabled: !!asked && !!change,
    staleTime: 15_000,
  });
  const needs = change ? (takes.data ?? null) : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!change || !body || busy) return;
    const c = change;
    const b = body;
    run("Asking the family", async () => {
      const r = await send((pc) => pc.propose({ by: me.addr, change: c }), pot.id, {
        method: "propose",
        change: b,
      });
      return {
        title: "The family has been asked",
        detail: `Change ${String(r.result)} is open for a week. ${me.role === ROLE.Parent ? "" : "Your yes is already counted. "}${needs ? `It needs ${yeses(needs)}.` : ""}`,
        hash: r.hash,
      };
    });
  };

  return (
    <form className="card stack" onSubmit={submit} aria-labelledby="propose-h">
      <h2 id="propose-h">Ask the family to change a rule</h2>
      <fieldset className="chips">
        <legend className="visually-hidden">What to change</legend>
        {KINDS.map((k) => (
          <button
            type="button"
            key={k.id}
            className="chip"
            aria-pressed={kind === k.id}
            onClick={() => {
              setKind(k.id);
              setPayee("");
            }}
          >
            {k.label}
          </button>
        ))}
      </fieldset>

      {kind === "trust" && (
        <>
          <NewPayeeFields value={fresh} onChange={setFresh} bankOnly={inDemo} />
          {known && <p className="note error">The family already trusts this one, as {known.name}.</p>}
          {like && (
            <p className="note error" role="alert">
              Careful: this is not the {like.name} your family trusts. The name is alike, but it is another
              account. Call them on a number you know before you ask.
            </p>
          )}
        </>
      )}

      {(kind === "untrust" || kind === "payeelim") &&
        (trusted.length ? (
          <PayeeTiles
            pot={pot}
            bills={undefined}
            addrs={trusted.map((x) => x.addr)}
            value={payee}
            onPick={setPayee}
          />
        ) : (
          <p className="muted small">Nobody is trusted yet.</p>
        ))}

      {(kind === "trust" || kind === "payeelim") && (
        <>
          <label className="field">
            <span>
              Its own amount a month, beyond anyone's own limits ({CURRENCY[currency].symbol}, optional)
            </span>
            <input
              className="input"
              inputMode="decimal"
              value={ownLimit}
              disabled={noCap && !inDemo}
              onChange={(e) => setOwnLimit(e.target.value)}
              placeholder="0: only within each person's own limits"
            />
          </label>
          {!inDemo && (
            <label className="check">
              <input type="checkbox" checked={noCap} onChange={(e) => setNoCap(e.target.checked)} /> No cap
              (for a hospital the family fully trusts; the reserve still stays in the pot)
            </label>
          )}
        </>
      )}

      {kind === "emwait" && (
        <fieldset className="chips">
          <legend className="small muted" style={{ marginBottom: 8 }}>
            If someone asks for emergency money for a trusted hospital and nobody approves or declines it in
            time, anyone in the family can send it from the reserve.
          </legend>
          {waits.map((w) => (
            <button
              type="button"
              key={w}
              className="chip"
              aria-pressed={wait === w}
              onClick={() => setWait(w)}
            >
              {w === 0 ? "Never: always wait" : `After ${waitText(w)}`}
            </button>
          ))}
        </fieldset>
      )}

      {kind === "limits" && (
        <>
          <label className="field">
            <span>Whose limit</span>
            <select className="input" value={member} onChange={(e) => setMember(e.target.value)}>
              {spenders.map((s) => (
                <option key={s.addr} value={s.addr}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>A day ({CURRENCY[currency].symbol})</span>
              <input
                className="input"
                inputMode="decimal"
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>A month ({CURRENCY[currency].symbol})</span>
              <input
                className="input"
                inputMode="decimal"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
            </label>
          </div>
          {units(day) > 0n && units(month) >= 0n && units(month) < units(day) && (
            <p className="note error">The month limit has to be at least the day limit.</p>
          )}
        </>
      )}

      {kind === "reserve" && (
        <label className="field">
          <span>Keep this much for emergencies ({CURRENCY[currency].symbol})</span>
          <input
            className="input"
            inputMode="decimal"
            value={reserve}
            onChange={(e) => setReserve(e.target.value)}
            placeholder="0"
          />
        </label>
      )}

      <p className="small muted">
        The vote stays open for a week.{" "}
        {needs
          ? `This change takes ${needs} yes votes out of ${voters(pot).length}: ${voters(pot)
              .map((v) => v.name)
              .join(", ")}.`
          : ""}
      </p>
      <button type="submit" className="btn clay block" disabled={!change || busy}>
        Ask the family
      </button>
    </form>
  );
}
