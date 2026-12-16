import type { Currency } from "@carepot/core";
import { CURRENCY } from "@carepot/core";
import type { Change } from "@carepot/pot-client";
import { StrKey } from "@stellar/stellar-sdk";
import { useState } from "react";
import { type Outcome, useAction } from "../components/Action";
import { Loading, Shell } from "../components/Shell";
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
import { ago, namer, useMember, usePot, useProposals, useRefresh, viewerCurrency } from "../lib/hooks";
import { show, toUsdcUnits } from "../lib/money";
import { useSession } from "../lib/session";
import { send } from "../lib/wallet";

const ROLES = ["Sibling", "Parent", "Carer at home"];
const voters = (p: PotView) => p.members.filter((m) => m.role !== ROLE.Parent);
const majority = (p: PotView) => Math.floor(voters(p).length / 2) + 1;

/**
 * The family's rules, and the only way to change them: a vote. Siblings and
 * carers vote; a majority puts the change into force on the pot itself.
 */
export function Rules({ id }: { id: string }) {
  const { pot, bills, rates } = usePot(id);
  const proposals = useProposals(id);
  const me = useMember(pot.data);
  const refresh = useRefresh(id);
  const { run, sheet, busy } = useAction(refresh);

  if (!pot.data)
    return (
      <Shell potId={id}>
        <Loading what="the rules" />
      </Shell>
    );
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
            {hasVotes ? `A change needs ${majority(p)} of the ${voters(p).length} people who vote.` : ""}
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
              {p.config.approvalsNeeded === 1 ? "approval" : "approvals"}. An emergency needs one.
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
                      <li key={t.addr}>{t.name}</li>
                    ))}
                  </ul>
                )}
                <p className="small muted">
                  Paying anyone else waits for the family until they vote to trust them.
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
      return `Trust ${c.name} as a payee`;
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
        : "Closed without a majority";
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
            ? `It needs ${majority(pot)} yes votes to pass.`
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
      <p className="small muted">
        Asked by {name(x.by)}. {x.yes.length} yes{x.yes.length ? ` (${x.yes.map(name).join(", ")})` : ""} ·{" "}
        {x.no.length} no{x.no.length ? ` (${x.no.map(name).join(", ")})` : ""}
        {open
          ? ` · needs ${majority(pot)} yes · closes ${new Date(x.closesAt * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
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

type Kind = "trust" | "untrust" | "limits" | "reserve";
const KINDS: { id: Kind; label: string }[] = [
  { id: "trust", label: "Trust a payee" },
  { id: "untrust", label: "Stop trusting a payee" },
  { id: "limits", label: "Change a limit" },
  { id: "reserve", label: "Change the reserve" },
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
  const { demo, demoAs } = useSession();
  const inDemo = !!demo && !!demoAs && demo.pot === pot.id;
  const [kind, setKind] = useState<Kind>("trust");
  const [payee, setPayee] = useState("");
  const [payeeName, setPayeeName] = useState("");
  const spenders = pot.members.filter((m) => m.role !== ROLE.Sibling);
  const [member, setMember] = useState(spenders[0]?.addr ?? "");
  const [day, setDay] = useState("");
  const [month, setMonth] = useState("");
  const [reserve, setReserve] = useState("");
  const trusted = pot.payees ?? [];
  const units = (v: string) => (v.trim() ? toUsdcUnits(Number(v.replace(/,/g, "")), currency, rates) : -1n);
  const trustable = inDemo ? demo.payees.filter((x) => !trusted.some((t) => t.addr === x.addr)) : [];

  let change: Change | null = null;
  let body: DemoChange | null = null;
  if (kind === "trust") {
    const n = inDemo ? (demo.payees.find((x) => x.addr === payee)?.name ?? "") : payeeName.trim();
    const ok = (StrKey.isValidEd25519PublicKey(payee) || StrKey.isValidContract(payee)) && n.length > 0;
    if (ok) {
      change = { tag: "TrustPayee", values: [payee, n.slice(0, 40)] };
      body = { kind: "trust", payee };
    }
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
        detail: `Change ${String(r.result)} is open for a week. ${me.role === ROLE.Parent ? "" : "Your yes is already counted. "}It needs ${majority(pot)} yes votes.`,
        hash: r.hash,
      };
    });
  };

  return (
    <form className="card stack" onSubmit={submit} aria-labelledby="propose-h">
      <h2 id="propose-h">Ask the family to change a rule</h2>
      <fieldset className="chips" style={{ border: 0, padding: 0, margin: 0 }}>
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

      {kind === "trust" &&
        (inDemo ? (
          trustable.length ? (
            <div className="payees">
              {trustable.map((x) => (
                <button
                  type="button"
                  key={x.addr}
                  className="payee"
                  aria-pressed={payee === x.addr}
                  style={payee === x.addr ? { background: "var(--indigo)", color: "var(--base)" } : undefined}
                  onClick={() => setPayee(x.addr)}
                >
                  <b>{x.name}</b>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted small">The family already trusts every demo payee.</p>
          )
        ) : (
          <>
            <label className="field">
              <span>Name</span>
              <input
                className="input"
                value={payeeName}
                maxLength={40}
                onChange={(e) => setPayeeName(e.target.value)}
                placeholder="e.g. Ring Road Clinic"
              />
            </label>
            <label className="field">
              <span>Their Stellar address</span>
              <input
                className="input"
                value={payee}
                onChange={(e) => setPayee(e.target.value.trim())}
                placeholder="G… or C…"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          </>
        ))}

      {kind === "untrust" &&
        (trusted.length ? (
          <div className="payees">
            {trusted.map((x) => (
              <button
                type="button"
                key={x.addr}
                className="payee"
                aria-pressed={payee === x.addr}
                style={payee === x.addr ? { background: "var(--indigo)", color: "var(--base)" } : undefined}
                onClick={() => setPayee(x.addr)}
              >
                <b>{x.name}</b>
              </button>
            ))}
          </div>
        ) : (
          <p className="muted small">Nobody is trusted yet.</p>
        ))}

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
        The vote stays open for a week. It passes when {majority(pot)} of{" "}
        {voters(pot)
          .map((v) => v.name)
          .join(", ")}{" "}
        say yes.
      </p>
      <button type="submit" className="btn clay block" disabled={!change || busy}>
        Ask the family
      </button>
    </form>
  );
}
