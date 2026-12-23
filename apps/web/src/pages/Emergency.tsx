import { CURRENCY, toUnits } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearch } from "wouter";
import { useAction } from "../components/Action";
import { NewPayeeFields, NOBODY } from "../components/NewPayee";
import { PayeeTiles } from "../components/PayeeTiles";
import { Problem, Shell, Waiting } from "../components/Shell";
import { type MemberView, type PotView, type Rates, ROLE } from "../lib/api";
import { unitsToDecimal } from "../lib/demo";
import { deciders, orList, reach, useMember, usePot, useRefresh, useSettled } from "../lib/hooks";
import { displayAmount, potCurrency, show, toPotUnits, usableCurrency } from "../lib/money";
import { payeeChoices, payeeOf } from "../lib/payees";
import { waitText } from "../lib/rules";
import { useSession } from "../lib/session";
import { billRequest, whatsappLink } from "../lib/share";
import { emergencyLeft, emergencyNeeds, send } from "../lib/wallet";

/**
 * Anyone in the family can raise an emergency: a hospital bill that can't wait
 * for the usual approvals. It may use the reserve. One yes pays it if it fits
 * what the family lets that hospital receive, or what is left of the reserve
 * this month; anything bigger needs the usual number of people. The pot is asked
 * which of the two it is, so the page can't promise something else.
 */
export function Emergency({ id }: { id: string }) {
  const { pot, rates } = usePot(id);
  const me = useMember(pot.data);
  const asked = useSearch();
  if (!pot.data) return <Waiting id={id} on={pot} />;
  if (!me)
    return (
      <Shell potId={id} potName={pot.data.name}>
        <Problem>Only members of this family can raise an emergency.</Problem>
      </Shell>
    );
  return rates.data || rates.error ? (
    <EmergencyForm key={asked} p={pot.data} me={me} r={rates.data} />
  ) : (
    <Waiting id={id} on={rates} />
  );
}

function EmergencyForm({ p, me, r }: { p: PotView; me: MemberView; r: Rates | undefined }) {
  const { id } = p;
  const { bills } = usePot(id);
  const { demo } = useSession();
  const inDemo = demo?.pot === id;
  const refresh = useRefresh(id);
  const currency = usableCurrency(me.city, r);
  const params = new URLSearchParams(useSearch());
  const [to, setTo] = useState(params.get("to") ?? "");
  const [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState(NOBODY);
  const [amount, setAmount] = useState(() => displayAmount(params.get("usdc"), currency, r));
  const [what, setWhat] = useState(params.get("note") ?? "");
  const [done, setDone] = useState(false);
  const { run, sheet, busy } = useAction(() => {
    refresh();
    setDone(true);
  });

  const choices = payeeChoices(p, bills.data, inDemo ? demo.payees.map((x) => x.addr) : []).slice(0, 10);
  const asking = adding || choices.length === 0;
  const target = asking ? fresh.addr : to;
  const payee = asking
    ? { name: fresh.name.trim(), trusted: false }
    : to
      ? payeeOf(p, bills.data, to)
      : { name: "", trusted: false };
  const units =
    currency === potCurrency()
      ? safeUnits(amount)
      : toPotUnits(Number(amount.replace(/,/g, "")), currency, r);
  const balance = BigInt(p.totals.balance);
  const ready = !!target && !!payee.name && units > 0n && units <= balance && what.trim().length > 0 && !busy;
  // The family's own name for a trusted payee is on the pot; anyone else is named in the note.
  const note = [payee.trusted ? "" : payee.name, what.trim()].filter(Boolean).join(", ").slice(0, 140);
  const others = deciders(p, me.addr, target).map((m) => m.name);
  const wait = p.config.emergencyWait ?? 0;

  const asked = useSettled(target && units > 0n ? `${target} ${units}` : "");
  const needs = useQuery({
    queryKey: ["emergency-needs", id, asked],
    queryFn: () => {
      const [addr = "", u = "0"] = asked.split(" ");
      return emergencyNeeds(id, addr, BigInt(u));
    },
    enabled: !!asked,
    staleTime: 15_000,
  });
  const n = asked ? (needs.data ?? null) : null;
  const left = useQuery({
    queryKey: ["emergency-left", id],
    queryFn: () => emergencyLeft(id),
    enabled: wait > 0,
  });
  const selfPays = wait > 0 && payee.trusted && left.data !== undefined && units <= left.data;
  const shown = show(units, currency, r);
  const answer =
    n === null
      ? ""
      : n === 1
        ? `One yes from ${orList(others)} pays it at once.`
        : `It needs ${n} approvals from ${orList(others)}, because it's more than one yes may send this month.`;
  const { rung, silent } = reach(p, me.addr, target);
  const told = !rung
    ? "Nobody's phone rings for this pot yet, so call them now."
    : `Ringing now: ${rung}.${silent ? ` No phone rings for ${silent}, so call them.` : ""}`;
  const unanswered = selfPays
    ? `If nobody answers within ${waitText(wait)}, anyone in the family can send it from the reserve. Until then, anyone can still say no.`
    : wait > 0 && !payee.trusted
      ? "The family hasn't trusted them, so it always waits for an answer."
      : "";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    run("Raising the emergency", async () => {
      const res = await send(
        (c) => c.emergency({ requester: me.addr, to: target, amount: units, note }),
        id,
        {
          method: "emergency",
          to: target,
          amount: unitsToDecimal(units),
          note,
        },
      );
      return {
        title: "It's on the family's screens",
        detail: `${answer} ${unanswered} ${told}`.trim(),
        hash: res.hash,
        tone: "held",
        link: {
          label: "Tell them on WhatsApp",
          href: whatsappLink(
            billRequest({
              pot: p,
              billId: String(res.result.bill_id),
              asker: me.name,
              payee: payee.name,
              amount: show(units, "USD", r),
              what: what.trim(),
              emergency: true,
            }),
          ),
        },
      };
    });
  };

  return (
    <Shell potId={id} potName={p.name}>
      <form className={`narrow stack-lg ${me.role === ROLE.Parent ? "parent" : ""}`} onSubmit={submit}>
        <div className="stack">
          <h1>Emergency</h1>
          <p className="muted">
            For a hospital bill that can't wait. It may use the emergency reserve, and everyone sees it on the
            ledger.
          </p>
        </div>

        <fieldset className="stack">
          <legend>
            <h2>Who needs paying</h2>
          </legend>
          {asking ? (
            <NewPayeeFields value={fresh} onChange={setFresh} bankOnly={inDemo} />
          ) : (
            <PayeeTiles
              pot={p}
              bills={bills.data}
              addrs={choices.map((c) => c.addr)}
              value={to}
              onPick={setTo}
            />
          )}
          {choices.length > 0 && (
            <button type="button" className="btn quiet" onClick={() => setAdding(!adding)}>
              {asking ? "Choose someone you know" : "Another hospital"}
            </button>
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
            maxLength={95}
            onChange={(e) => setWhat(e.target.value)}
            placeholder="e.g. Admission deposit, high blood pressure"
          />
        </label>

        <div aria-live="polite" data-testid="emergency-answer">
          {answer && units <= balance && (
            <p className={`note ${n === 1 ? "ok" : ""}`}>
              {answer} {unanswered}
            </p>
          )}
        </div>
        <button type="submit" className="btn urgent big block" disabled={!ready}>
          {units > 0n ? `Ask the family for ${shown} now` : "Ask the family now"}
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
