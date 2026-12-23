import { fromUnits, toUnits } from "@carepot/core";
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { NewPayeeFields, NOBODY } from "../components/NewPayee";
import { Shell } from "../components/Shell";
import { contractLink, txLink } from "../lib/config";
import {
  type DraftMember,
  type Draft as DraftView,
  draftKeys,
  drafts,
  inviteLink,
  saveDraftKeys,
} from "../lib/drafts";
import { plainError } from "../lib/errors";
import { short } from "../lib/payees";
import { DEMO_WAITS, isNoCap, NO_CAP, votesFor, waitText } from "../lib/rules";
import { useSession } from "../lib/session";
import { rememberPot } from "./recent";

const ROLES = [
  ["Brother or sister", "Puts money in, approves bills and votes on the rules."],
  ["Parent", "Spends from the pot with their own phone, within their limits."],
  ["Carer", "Spends on care within their limits, logs visits, and votes."],
] as const;

export function RoleChips({ role, setRole }: { role: number; setRole: (r: number) => void }) {
  return (
    <fieldset className="stack">
      <legend className="small muted">You are</legend>
      <div className="chips">
        {ROLES.map(([label], i) => (
          <button
            type="button"
            key={label}
            className="chip"
            aria-pressed={role === i}
            onClick={() => setRole(i)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="small muted">{ROLES[role]?.[1]}</p>
    </fieldset>
  );
}

/** "$40" / "€40" from 7-decimal units. */
const money = (units: string, token: string) =>
  `${token === "EURC" ? "€" : "$"}${fromUnits(BigInt(units), 2).replace(/\.00$/, "")}`;
const whole = (units: string) => fromUnits(BigInt(units), 2).replace(/\.00$/, "");
const units = (text: string) => {
  try {
    return toUnits(text || "0").toString();
  } catch {
    return null;
  }
};

/**
 * One family's pot before it exists. Everyone opens the same link: they join
 * with their passkey, read the rules, and agree. The person who started it
 * edits the rules; any edit means everyone agrees again. When all have agreed,
 * they create the pot on Stellar.
 */
export function Draft({ id }: { id: string }) {
  const { me, ready } = useSession();
  const [invite] = useState(() => {
    const fromLink = location.hash.slice(1);
    const kept = draftKeys(id);
    if (fromLink && fromLink !== kept?.invite) saveDraftKeys(id, { ...kept, invite: fromLink });
    return fromLink || kept?.invite || "";
  });
  const [d, setD] = useState<DraftView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    if (!invite) return setError("This link is missing its invite. Ask for the full link again.");
    try {
      setD(await drafts.get(id, invite));
    } catch (e) {
      setError(plainError(e));
    }
  }, [id, invite]);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    // A phone left on this page catches up as soon as it is looked at again.
    const seen = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("focus", seen);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("focus", seen);
    };
  }, [load]);
  useEffect(() => {
    if (d?.pot) rememberPot(d.pot, d.name);
  }, [d?.pot, d?.name]);

  const keys = draftKeys(id);
  const mine = me ? d?.members.find((m) => m.addr === me) : undefined;
  const myKey = me ? keys?.memberKeys?.[me] : undefined;
  const organiserKey = keys?.organiserKey;
  const isOrganiser = !!organiserKey && me === d?.organiser;

  const act =
    (fn: () => Promise<unknown>, ok = "") =>
    async () => {
      setBusy(true);
      setError("");
      setDone("");
      try {
        await fn();
        setDone(ok);
        await load();
      } catch (e) {
        setError(plainError(e));
        // Show what changed (new rules, someone new) along with the message.
        await load();
      } finally {
        setBusy(false);
      }
    };

  if (!d)
    return (
      <Shell>
        <div className="narrow stack">{error ? <p className="note error">{error}</p> : <p>Loading…</p>}</div>
      </Shell>
    );

  const agreedCount = d.members.filter((m) => m.agreed === d.version).length;

  return (
    <Shell>
      <div className="narrow stack-lg">
        <div className="stack">
          <p className="small muted">Setting up a family pot · test network</p>
          <h1>{d.name}</h1>
          {d.status === "created" && d.pot ? (
            <Created d={d} me={me} />
          ) : (
            <p>
              {agreedCount} of {d.members.length} agreed to these rules. Nothing is on Stellar yet: the pot is
              made only when everyone has agreed.
            </p>
          )}
        </div>

        {d.status !== "created" && isOrganiser && (
          <section className="card stack" aria-labelledby="invite-h">
            <h2 id="invite-h">Invite your family</h2>
            <p className="small">
              Send this link to your brothers, sisters, parent and carer. Each joins with their own passkey on
              their own phone.
            </p>
            <div className="address" data-testid="invite-link">
              {inviteLink(id, invite)}
            </div>
            <div className="bill-actions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => navigator.clipboard.writeText(inviteLink(id, invite))}
              >
                Copy link
              </button>
              {"share" in navigator && (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() =>
                    navigator.share({
                      title: d.name,
                      text: "Join our family pot on Carepot",
                      url: inviteLink(id, invite),
                    })
                  }
                >
                  Share
                </button>
              )}
            </div>
          </section>
        )}

        {d.status !== "created" && ready && !me && (
          <div className="card stack">
            <p>To join, make your passkey first (your phone's fingerprint, face or PIN).</p>
            <Link
              href={`/me?next=${encodeURIComponent(`/draft/${id}#${invite}`)}`}
              className="btn clay block"
            >
              Make my passkey
            </Link>
          </div>
        )}
        {d.status === "open" && me && !mine && <Join d={d} me={me} invite={invite} reload={load} />}

        <section className="stack" aria-labelledby="who-h">
          <h2 id="who-h">Who's in</h2>
          <ul
            className="stack"
            style={{ listStyle: "none", padding: 0, margin: 0 }}
            data-testid="draft-members"
          >
            {d.members.map((m) => (
              <li key={m.addr} className="spread">
                <span>
                  <b>{m.name}</b> · {ROLES[m.role]?.[0]}
                  {m.city ? ` · ${m.city}` : ""}
                  {m.addr === d.organiser ? " · started it" : ""}
                </span>
                <span className={`tag ${m.agreed === d.version ? "paid" : "held"}`}>
                  {m.agreed === d.version ? "Agreed" : "Not yet"}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <RulesText d={d} />

        {d.status === "open" && mine && myKey && mine.agreed !== d.version && (
          <button
            type="button"
            className="btn ok block"
            disabled={busy}
            onClick={act(
              () => drafts.agree(id, { invite, addr: mine.addr, memberKey: myKey, version: d.version }),
              "You agreed. When everyone has, the pot can be made.",
            )}
          >
            I agree to these rules
          </button>
        )}
        {d.status === "open" && mine && !myKey && (
          <p className="note small">
            You joined from another phone or browser. Open the link there to agree.
          </p>
        )}

        {d.status !== "created" && d.problems.length > 0 && (
          <ul className="note small" data-testid="draft-problems">
            {d.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        {d.error && <p className="note error">{d.error}</p>}

        {isOrganiser && d.status !== "created" && (
          <button
            type="button"
            className="btn clay big block"
            disabled={busy || d.problems.length > 0 || d.status === "creating"}
            onClick={act(() => drafts.create(id, organiserKey ?? ""), "Your family pot is made.")}
          >
            {d.status === "creating" || busy ? "Making the pot on Stellar…" : "Make our pot"}
          </button>
        )}

        {isOrganiser && d.status === "open" && (
          <Editor d={d} organiserKey={organiserKey ?? ""} reload={load} />
        )}

        {done && <p className="note">{done}</p>}
        {error && <p className="note error">{error}</p>}
      </div>
    </Shell>
  );
}

function Created({ d, me }: { d: DraftView; me: string | null }) {
  const [msg, setMsg] = useState("");
  const [hash, setHash] = useState("");
  const [busy, setBusy] = useState(false);
  const sibling = d.members.some((m) => m.addr === me && m.role === 0);
  const pot = d.pot ?? "";
  return (
    <div className="stack">
      <p>
        Everyone agreed, and the pot is on Stellar. Its rules are now in the contract: only a family vote can
        change them.
      </p>
      <Link href={`/pot/${pot}`} className="btn clay block">
        Open {d.name}
      </Link>
      <a className="small" href={contractLink(pot)} target="_blank" rel="noreferrer">
        See the pot contract on Stellar Expert
      </a>
      {sibling && d.token === "USDC" && (
        <div className="card stack">
          <p className="small">
            To try it out, get 50 test dollars (no real value) on your account, then put some in the pot.
          </p>
          <button
            type="button"
            className="btn secondary block"
            disabled={busy || !!hash}
            onClick={async () => {
              setBusy(true);
              setMsg("");
              try {
                const r = await drafts.testMoney(pot, me ?? "");
                setHash(r.hash);
                setMsg(`$${r.amount} in test money is on your account.`);
              } catch (e) {
                setMsg(plainError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Getting test money…" : "Get test money"}
          </button>
          {msg && (
            <p className="small">
              {msg}{" "}
              {hash && (
                <a href={txLink(hash)} target="_blank" rel="noreferrer">
                  See it on Stellar
                </a>
              )}
            </p>
          )}
        </div>
      )}
      {sibling && d.token === "EURC" && (
        <p className="small muted">
          For test euros, use Circle's testnet faucet (faucet.circle.com, Stellar, EURC) with your account
          address from the Me page.
        </p>
      )}
    </div>
  );
}

function Join({ d, me, invite, reload }: { d: DraftView; me: string; invite: string; reload: () => void }) {
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [role, setRole] = useState(d.members.some((m) => m.role === 1) ? 0 : 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          const r = await drafts.join(d.id, { invite, addr: me, name: name.trim(), city: city.trim(), role });
          const k = draftKeys(d.id);
          saveDraftKeys(d.id, { ...k, invite, memberKeys: { ...k?.memberKeys, [me]: r.memberKey } });
          reload();
        } catch (x) {
          setError(plainError(x));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Join {d.name}</h2>
      <label className="field">
        <span>Your first name</span>
        <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Where you live (city)</span>
        <input className="input" value={city} maxLength={40} onChange={(e) => setCity(e.target.value)} />
      </label>
      <RoleChips role={role} setRole={setRole} />
      <button type="submit" className="btn clay block" disabled={busy || !name.trim()}>
        {busy ? "Joining…" : "Join"}
      </button>
      {error && <p className="note error">{error}</p>}
    </form>
  );
}

/** The rules in plain words, as everyone reads them before agreeing. */
function RulesText({ d }: { d: DraftView }) {
  const spenders = d.members.filter((m) => m.role !== 0);
  const voters = d.members.filter((m) => m.role !== 1);
  const share = voters.filter((m) => m.role === 0 && m.weight > 0);
  const { stricter, looser } = votesFor(voters.length, d.approvals);
  return (
    <section
      className="card stack"
      aria-labelledby="rules-h"
      data-testid="draft-rules"
      data-version={d.version}
    >
      <h2 id="rules-h">The rules everyone agrees to</h2>
      <ul className="stack small" style={{ margin: 0, paddingLeft: "1.2em" }}>
        {spenders.map((m) => (
          <li key={m.addr}>
            <b>{m.name}</b> can pay up to {money(m.day, d.token)} a day and {money(m.period, d.token)} a month
            on their own. Anything more waits for the family.
          </li>
        ))}
        <li>
          A bill that waits needs {d.approvals} yes{d.approvals === 1 ? "" : "es"} from{" "}
          {voters.map((m) => m.name).join(", ") || "the brothers, sisters and carers"} (not the person
          asking).
        </li>
        <li>{money(d.reserve, d.token)} is kept back as an emergency reserve.</li>
        {d.payees.map((p) => (
          <li key={p.addr}>
            <b>{p.name}</b> ({d.banks?.[p.addr] ?? short(p.addr)}) is trusted
            {BigInt(p.limit) === 0n
              ? ": paying them stays within each person's own limits."
              : isNoCap(p.limit)
                ? ", with no cap: the parent or carer can pay them any amount the pot holds, beyond their own limits, but never the reserve."
                : ` up to ${money(p.limit, d.token)} a month, beyond each person's own limits.`}
          </li>
        ))}
        <li>
          {d.approvals === 1
            ? "An emergency pays on one yes, like any bill that waits, and may use the reserve."
            : `An emergency pays on one yes if it fits the payee's own amount for the month, or what is left of the reserve. More than that needs ${d.approvals} yeses.`}
        </li>
        <li>
          {d.emergencyWait > 0
            ? `If an emergency to a trusted payee gets no answer within ${waitText(d.emergencyWait)}, anyone in the family can send it from the reserve. Anyone can still say no before then.`
            : "An emergency nobody answers keeps waiting."}
        </li>
        {share.length > 0 && (
          <li>Shares of the monthly cost: {share.map((m) => `${m.name} ${m.weight}`).join(", ")}.</li>
        )}
        {voters.length > 1 && (
          <li>
            After the pot is made, the rules change only by vote.{" "}
            {stricter === looser
              ? `A change takes ${looser} of the ${voters.length} brothers, sisters and carers.`
              : `Making a rule stricter takes ${stricter} of the ${voters.length} brothers, sisters and carers; one that could let more money out takes ${looser}.`}
            {looser === voters.length &&
              " That is all of you. If one of you can't answer any more, bills can still be approved, but no rule can be loosened."}
          </li>
        )}
      </ul>
    </section>
  );
}

/** The organiser's editor. Saving any change asks everyone to agree again. */
function Editor({ d, organiserKey, reload }: { d: DraftView; organiserKey: string; reload: () => void }) {
  const [approvals, setApprovals] = useState(d.approvals);
  const [reserve, setReserve] = useState(whole(d.reserve));
  const [wait, setWait] = useState(d.emergencyWait);
  const [people, setPeople] = useState(() =>
    d.members.map((m) => ({
      addr: m.addr,
      weight: String(m.weight),
      day: whole(m.day),
      period: whole(m.period),
    })),
  );
  const [adding, setAdding] = useState<typeof NOBODY | null>(null);
  const [payees, setPayees] = useState(() =>
    d.payees.map((p) => ({
      addr: p.addr,
      where: d.banks?.[p.addr] ?? short(p.addr),
      name: p.name,
      limit: isNoCap(p.limit) ? "" : whole(p.limit),
      noCap: isNoCap(p.limit),
    })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  // People who joined after the editor opened.
  useEffect(() => {
    setPeople((ps) => [
      ...ps.filter((p) => d.members.some((m) => m.addr === p.addr)),
      ...d.members
        .filter((m) => !ps.some((p) => p.addr === m.addr))
        .map((m) => ({ addr: m.addr, weight: String(m.weight), day: whole(m.day), period: whole(m.period) })),
    ]);
  }, [d.members]);

  const member = (addr: string) => d.members.find((m) => m.addr === addr) as DraftMember;
  const set = (i: number, k: "weight" | "day" | "period", v: string) =>
    setPeople((ps) => ps.map((p, j) => (j === i ? { ...p, [k]: v } : p)));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaved("");
    const ms = [];
    for (const p of people) {
      const day = units(p.day);
      const period = units(p.period);
      if (day === null || period === null) return setError(`Check ${member(p.addr)?.name}'s limits.`);
      ms.push({ addr: p.addr, weight: Number(p.weight || 0), day, period });
    }
    const ps = [];
    for (const p of payees) {
      const limit = p.noCap ? NO_CAP.toString() : units(p.limit);
      if (limit === null) return setError(`Check ${p.name || "the payee"}'s limit.`);
      ps.push({ addr: p.addr, name: p.name.trim(), limit });
    }
    const r = units(reserve);
    if (r === null) return setError("Check the reserve.");
    setBusy(true);
    try {
      await drafts.rules(d.id, {
        organiserKey,
        approvals,
        reserve: r,
        emergencyWait: wait,
        members: ms,
        payees: ps,
      });
      setSaved("Saved. Everyone, you included, now agrees again to the new rules.");
      reload();
    } catch (x) {
      setError(plainError(x));
    } finally {
      setBusy(false);
    }
  };

  const sym = d.token === "EURC" ? "€" : "$";
  return (
    <form className="card stack" onSubmit={save} aria-labelledby="edit-h">
      <h2 id="edit-h">Set the rules</h2>
      <p className="small muted">Only you can edit the draft. Any change means everyone agrees again.</p>

      {people.map((p, i) => {
        const m = member(p.addr);
        if (!m) return null;
        return (
          <fieldset key={p.addr} className="stack">
            <legend>
              <b>{m.name}</b> · {ROLES[m.role]?.[0]}
            </legend>
            <div className="spread" style={{ gap: "0.5rem" }}>
              {m.role === 0 ? (
                <label className="field" style={{ flex: 1 }}>
                  <span>Share of the monthly cost</span>
                  <input
                    className="input"
                    inputMode="numeric"
                    value={p.weight}
                    onChange={(e) => set(i, "weight", e.target.value)}
                  />
                </label>
              ) : (
                <>
                  <label className="field" style={{ flex: 1 }}>
                    <span>Per day ({sym})</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      value={p.day}
                      onChange={(e) => set(i, "day", e.target.value)}
                    />
                  </label>
                  <label className="field" style={{ flex: 1 }}>
                    <span>Per month ({sym})</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      value={p.period}
                      onChange={(e) => set(i, "period", e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
            {p.addr !== d.organiser && (
              <button
                type="button"
                className="btn quiet small"
                onClick={async () => {
                  try {
                    await drafts.rules(d.id, { organiserKey, remove: p.addr });
                    reload();
                  } catch (x) {
                    setError(plainError(x));
                  }
                }}
              >
                Take {m.name} out
              </button>
            )}
          </fieldset>
        );
      })}

      <label className="field">
        <span>Approvals a waiting bill needs</span>
        <input
          className="input"
          inputMode="numeric"
          value={approvals}
          onChange={(e) => setApprovals(Number(e.target.value.replace(/\D/g, "")) || 0)}
        />
      </label>
      <label className="field">
        <span>Emergency reserve ({sym})</span>
        <input
          className="input"
          inputMode="decimal"
          value={reserve}
          onChange={(e) => setReserve(e.target.value)}
        />
      </label>

      <fieldset className="stack">
        <legend className="small">
          If nobody answers an emergency to a trusted payee, the family may send it from the reserve after
        </legend>
        <div className="chips">
          {DEMO_WAITS.map((w) => (
            <button
              type="button"
              key={w}
              className="chip"
              aria-pressed={wait === w}
              onClick={() => setWait(w)}
            >
              {w === 0 ? "Never" : w === 600 ? "10 minutes (to test)" : waitText(w)}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="stack">
        <legend className="small">Trusted payees (a hospital, a pharmacy)</legend>
        {payees.map((p, i) => (
          <div key={p.addr} className="stack payee-rule">
            <label className="field">
              <span>
                Name <span className="muted">· paid at {p.where}</span>
              </span>
              <input
                className="input"
                value={p.name}
                maxLength={40}
                onChange={(e) =>
                  setPayees((xs) => xs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                }
              />
            </label>
            {!p.noCap && (
              <label className="field">
                <span>Their own monthly limit, beyond each person's limits ({sym}; 0 = none)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={p.limit}
                  onChange={(e) =>
                    setPayees((xs) => xs.map((x, j) => (j === i ? { ...x, limit: e.target.value } : x)))
                  }
                />
              </label>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={p.noCap}
                onChange={(e) =>
                  setPayees((xs) => xs.map((x, j) => (j === i ? { ...x, noCap: e.target.checked } : x)))
                }
              />{" "}
              No cap: pay them any amount the pot holds (never the reserve)
            </label>
            <button
              type="button"
              className="btn quiet small"
              onClick={() => setPayees((xs) => xs.filter((_, j) => j !== i))}
            >
              Remove {p.name || "this payee"}
            </button>
          </div>
        ))}
        {adding ? (
          <div className="stack payee-rule">
            <NewPayeeFields value={adding} onChange={setAdding} />
            {payees.some((p) => p.addr === adding.addr) && (
              <p className="note error">They are already on the list.</p>
            )}
            <div className="row">
              <button
                type="button"
                className="btn secondary"
                disabled={!adding.addr || !adding.name.trim() || payees.some((p) => p.addr === adding.addr)}
                onClick={() => {
                  setPayees((xs) => [...xs, { ...adding, limit: "0", noCap: false }]);
                  setAdding(null);
                }}
              >
                Add {adding.name.trim() || "them"}
              </button>
              <button type="button" className="btn quiet" onClick={() => setAdding(null)}>
                Never mind
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn secondary" onClick={() => setAdding(NOBODY)}>
            Add a trusted payee
          </button>
        )}
      </fieldset>

      <button type="submit" className="btn block" disabled={busy}>
        {busy ? "Saving…" : "Save the rules"}
      </button>
      {saved && <p className="note small">{saved}</p>}
      {error && <p className="note error">{error}</p>}
    </form>
  );
}
