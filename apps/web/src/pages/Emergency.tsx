import { CURRENCY, toUnits } from "@carepot/core";
import { StrKey } from "@stellar/stellar-sdk";
import { useState } from "react";
import { Link } from "wouter";
import { useAction } from "../components/Action";
import { Loading, Problem, Shell } from "../components/Shell";
import { ROLE } from "../lib/api";
import { unitsToDecimal } from "../lib/demo";
import { namer, useMember, usePot, useRefresh } from "../lib/hooks";
import { potCurrency, show, toPotUnits, usableCurrency } from "../lib/money";
import { waitText } from "../lib/rules";
import { useSession } from "../lib/session";
import { send } from "../lib/wallet";
import { recentPayees } from "./ParentHome";

/**
 * Anyone in the family can raise an emergency: a hospital bill that can't wait
 * for the usual approvals. It can use the reserve, and the first yes from
 * anyone else (Mama included) pays it at once.
 */
export function Emergency({ id }: { id: string }) {
  const { pot, bills, rates } = usePot(id);
  const me = useMember(pot.data);
  const { demo, demoAs } = useSession();
  const inDemo = !!demo && !!demoAs && demo.pot === id;
  const refresh = useRefresh(id);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [what, setWhat] = useState("");
  const [done, setDone] = useState(false);
  const { run, sheet, busy } = useAction(() => {
    refresh();
    setDone(true);
  });

  if (!pot.data)
    return (
      <Shell potId={id}>
        <Loading />
      </Shell>
    );
  const p = pot.data;
  if (!me)
    return (
      <Shell potId={id} potName={p.name}>
        <Problem>Only members of this family can raise an emergency.</Problem>
      </Shell>
    );
  const r = rates.data;
  const currency = usableCurrency(me.city, r);
  const name = namer(p, bills.data);
  const payees = recentPayees(p, bills.data, 10);
  if (inDemo)
    for (const x of demo.payees)
      if (!payees.some((y) => y.addr === x.addr)) payees.push({ addr: x.addr, note: "", category: "" });
  const known = payees.some((x) => x.addr === to);
  const isMember = p.members.some((m) => m.addr === to);
  const validTo = (StrKey.isValidEd25519PublicKey(to) || StrKey.isValidContract(to)) && !isMember;
  const units =
    currency === potCurrency()
      ? safeUnits(amount)
      : toPotUnits(Number(amount.replace(/,/g, "")), currency, r);
  const balance = BigInt(p.totals.balance);
  const ready = validTo && units > 0n && units <= balance && what.trim().length > 0 && !busy;
  const note = what.trim().slice(0, 140);
  const wait = p.config.emergencyWait ?? 0;
  const trustedTo = (p.payees ?? []).some((x) => x.addr === to);
  const selfPays = wait > 0 && trustedTo && units <= BigInt(p.config.reserve ?? "0");
  const others = p.members.filter((m) => m.addr !== me.addr).map((m) => m.name);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    run("Raising the emergency", async () => {
      const res = await send((c) => c.emergency({ requester: me.addr, to, amount: units, note }), id, {
        method: "emergency",
        to,
        amount: unitsToDecimal(units),
        note,
      });
      return {
        title: "Everyone has been told",
        detail: `${others.join(", ")} can approve it. The first yes pays ${show(units, currency, r)} to ${name(to)} at once.${selfPays ? ` If nobody answers within ${waitText(wait)}, it pays itself from the reserve.` : ""}`,
        hash: res.hash,
        tone: "held",
      };
    });
  };

  return (
    <Shell potId={id} potName={p.name}>
      <form className={`narrow stack-lg ${me.role === ROLE.Parent ? "parent" : ""}`} onSubmit={submit}>
        <div className="stack">
          <h1>Emergency</h1>
          <p className="muted">
            For a hospital bill that can't wait. It can use the reserve, and one yes from anyone else in the
            family pays it straight away. If the family chose a wait, an emergency to a trusted payee that
            nobody answers can be sent after it, from the reserve. Everyone sees it on the ledger.
          </p>
        </div>

        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>
            <h2>Who needs paying</h2>
          </legend>
          {payees.length > 0 && (
            <div className="payees">
              {payees.map((x) => (
                <button
                  type="button"
                  key={x.addr}
                  className="payee"
                  aria-pressed={to === x.addr}
                  style={to === x.addr ? { background: "var(--indigo)", color: "var(--base)" } : undefined}
                  onClick={() => setTo(x.addr)}
                >
                  <b>{name(x.addr)}</b>
                </button>
              ))}
            </div>
          )}
          {!known && !inDemo && (
            <label className="field">
              <span>Their Stellar address</span>
              <input
                className="input"
                value={to}
                onChange={(e) => setTo(e.target.value.trim())}
                placeholder="G… or C…"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          )}
          {to && isMember && (
            <p className="note error">An emergency pays a hospital or shop, not a family member.</p>
          )}
        </fieldset>

        <label className="field">
          <span>How much</span>
          <div className="amount-input">
            <b>{CURRENCY[currency].symbol}</b>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </div>
          <span className="small muted num" style={{ fontWeight: 400 }}>
            {units > balance ? `The pot has ${show(balance, currency, r)}.` : " "}
          </span>
        </label>

        <label className="field">
          <span>What happened</span>
          <input
            className="input"
            value={what}
            maxLength={140}
            onChange={(e) => setWhat(e.target.value)}
            placeholder="e.g. Admission deposit, high blood pressure"
          />
        </label>

        {to && wait > 0 && (
          <p className="small" data-testid="emergency-wait-note">
            {selfPays
              ? `If nobody in the family answers within ${waitText(wait)}, it pays itself from the reserve. Anyone can still say no before then.`
              : trustedTo
                ? `It pays itself after ${waitText(wait)} only if it fits in the reserve of ${show(p.config.reserve ?? "0", currency, r)}. Otherwise it waits for a yes.`
                : `${name(to)} isn't a trusted payee, so this waits for a yes from the family.`}
          </p>
        )}
        <button type="submit" className="btn urgent big block" disabled={!ready}>
          {units > 0n ? `Ask the family for ${show(units, currency, r)} now` : "Ask the family now"}
        </button>
        {done && (
          <Link href={`/pot/${id}`} className="btn secondary block">
            Back to the pot
          </Link>
        )}
        {sheet}
      </form>
    </Shell>
  );
}

function safeUnits(s: string): bigint {
  try {
    return toUnits(s || "0");
  } catch {
    return 0n;
  }
}
