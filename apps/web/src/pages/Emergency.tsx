import { CURRENCY, toUnits } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearch } from "wouter";
import { useAction } from "../components/Action";
import { DisplayPrefs } from "../components/DisplayPrefs";
import { NewPayeeFields, NOBODY } from "../components/NewPayee";
import { PayeeTiles } from "../components/PayeeTiles";
import { Problem, Shell, Waiting } from "../components/Shell";
import { type MemberView, type PotView, type Rates, ROLE } from "../lib/api";
import { unitsToDecimal } from "../lib/demo";
import { deciders, orList, reach, useMember, usePot, useRefresh, useSettled } from "../lib/hooks";
import { useI18n } from "../lib/i18n";
import { displayAmount, potCurrency, show, toPotUnits, usableCurrency } from "../lib/money";
import { copied, payeeChoices, payeeOf } from "../lib/payees";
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
  const { t, lang } = useI18n();
  const currency = usableCurrency(me.city, r);
  const params = new URLSearchParams(useSearch());
  const [picked, setTo] = useState(params.get("to") ?? "");
  const [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState(NOBODY);
  const [amount, setAmount] = useState(() => displayAmount(params.get("usdc"), currency, r));
  const [what, setWhat] = useState(params.get("note") ?? "");
  const [done, setDone] = useState(false);
  const { run, sheet, busy } = useAction(() => {
    refresh();
    setDone(true);
  }, t);

  const choices = payeeChoices(p, bills.data, inDemo ? demo.payees.map((x) => x.addr) : []).slice(0, 10);
  const asking = adding || choices.length === 0;
  // A link can't choose anybody the page doesn't show.
  const to = choices.some((c) => c.addr === picked) ? picked : "";
  const target = asking ? fresh.addr : to;
  const like = asking && fresh.addr ? copied(p, fresh.name, fresh.addr) : undefined;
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
  const names = orList(others, t("or"));
  const answer =
    n === null ? "" : n === 1 ? t("em_one_yes", { names }) : t("em_n_yes", { n: String(n), names });
  const { rung, silent } = reach(p, me.addr, target);
  const told = !rung
    ? t("em_none_ring")
    : `${t("ringing_now", { names: rung })}${silent ? ` ${t("em_silent", { names: silent })}` : ""}`;
  const unanswered = selfPays
    ? t("em_unanswered", { time: waitText(wait, t) })
    : wait > 0 && !payee.trusted
      ? t("em_untrusted")
      : "";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    run(t("raising"), async () => {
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
        title: t("em_sent"),
        detail: `${answer} ${unanswered} ${told}`.trim(),
        hash: res.hash,
        tone: "held",
        link: {
          label: t("tell_whatsapp"),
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
      <form
        className={`narrow stack-lg ${me.role === ROLE.Parent ? "parent" : ""}`}
        onSubmit={submit}
        lang={lang}
      >
        {(me.role === ROLE.Parent || lang !== "en") && <DisplayPrefs />}
        <div className="stack">
          <h1>{t("em_title")}</h1>
          <p className="muted">{t("em_why")}</p>
        </div>

        <fieldset className="stack">
          <legend>
            <h2>{t("em_who")}</h2>
          </legend>
          {asking ? (
            <>
              <NewPayeeFields value={fresh} onChange={setFresh} bankOnly={inDemo} t={t} />
              {like && (
                <p className="note error" role="alert">
                  {t("code_lookalike", { name: like.name })}
                </p>
              )}
            </>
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
              {asking ? t("choose_known") : t("em_other")}
            </button>
          )}
        </fieldset>

        <label className="field">
          <span>{t("how_much")}</span>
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
            {units > balance ? t("em_pot_has", { amount: show(balance, currency, r) }) : " "}
          </span>
        </label>

        <label className="field">
          <span>{t("em_what")}</span>
          <input
            className="input"
            value={what}
            maxLength={95}
            onChange={(e) => setWhat(e.target.value)}
            placeholder={t("em_what_eg")}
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
          {units > 0n ? t("em_ask", { amount: shown }) : t("em_ask_first")}
        </button>
        {done && (
          <Link href={`/pot/${id}`} className="btn secondary block">
            {t("back")}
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
