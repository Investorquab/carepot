import { CURRENCY, toUnits } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearch } from "wouter";
import { useAction } from "../components/Action";
import { CodeCard } from "../components/CodeCard";
import { DisplayPrefs } from "../components/DisplayPrefs";
import { NewPayeeFields, NOBODY } from "../components/NewPayee";
import { PayeeTiles } from "../components/PayeeTiles";
import { Problem, Shell, Waiting } from "../components/Shell";
import { bankLabel } from "../lib/anchor";
import { BILL, type MemberView, type PotView, type Rates, ROLE } from "../lib/api";
import { unitsToDecimal } from "../lib/demo";
import { plainError } from "../lib/errors";
import { CATEGORIES, deciders, orList, reach, useMember, usePot, useRefresh, useSettled } from "../lib/hooks";
import { type Key, useI18n } from "../lib/i18n";
import {
  displayAmount,
  potCode,
  potCurrency,
  rateSource,
  show,
  toPotUnits,
  usableCurrency,
} from "../lib/money";
import { copied, payeeChoices, payeeOf } from "../lib/payees";
import { type PreparedReceipt, prepareReceipt, receiptBytes, uploadReceipt } from "../lib/receipt";
import { useSession } from "../lib/session";
import { billRequest, whatsappLink } from "../lib/share";
import { readShopCode } from "../lib/shopCode";
import { allowance, previewPayment, send } from "../lib/wallet";

export function Pay({ id }: { id: string }) {
  const { pot, rates } = usePot(id);
  const me = useMember(pot.data);
  const asked = useSearch();
  if (!pot.data) return <Waiting id={id} on={pot} />;
  if (!me || me.role === ROLE.Sibling)
    return (
      <Shell potId={id} potName={pot.data.name}>
        <Problem>
          Only{" "}
          {pot.data.members
            .filter((m) => m.role !== ROLE.Sibling)
            .map((m) => m.name)
            .join(" and ")}{" "}
          pay from this pot.
        </Problem>
      </Shell>
    );
  // The form waits for the rates: amounts in a link are in USDC and are shown in the payer's money.
  return rates.data || rates.error ? (
    <PayForm key={asked} p={pot.data} me={me} r={rates.data} />
  ) : (
    <Waiting id={id} on={rates} />
  );
}

function PayForm({ p, me, r }: { p: PotView; me: MemberView; r: Rates | undefined }) {
  const { id } = p;
  const { bills } = usePot(id);
  const { demo } = useSession();
  const inDemo = demo?.pot === id;
  const refresh = useRefresh(id);
  const { t, lang } = useI18n();
  const currency = usableCurrency(me.city, r);
  const search = useSearch();
  const params = new URLSearchParams(search);
  const code = readShopCode(search);
  const [picked, setTo] = useState(params.get("to") ?? "");
  /** Who to pay comes from a shop's code, from the people this pot knows, or from the form for someone new. */
  const [from, setFrom] = useState<"code" | "known" | "new">(code ? "code" : "known");
  const [fresh, setFresh] = useState(NOBODY);
  const [amount, setAmount] = useState(() =>
    code?.ngn ? displayAmount(code.ngn, currency, r, "NGN") : displayAmount(params.get("usdc"), currency, r),
  );
  const [category, setCategory] = useState(code?.category ?? params.get("for") ?? "medicine");
  const [what, setWhat] = useState(code?.note ?? params.get("note") ?? "");
  const [done, setDone] = useState(false);
  const [photo, setPhoto] = useState<PreparedReceipt | null>(null);
  const [photoError, setPhotoError] = useState("");
  const { run, sheet, busy } = useAction(() => {
    refresh();
    setDone(true);
  }, t);
  const left = useQuery({ queryKey: ["allowance", id, me.addr], queryFn: () => allowance(id, me.addr) });

  // The code says whose it is; the bank account behind it comes from the bank.
  const bank = useQuery({
    queryKey: ["bank-label", code?.to],
    queryFn: () => bankLabel(code?.to ?? ""),
    enabled: !!code,
    staleTime: Infinity,
  });

  const choices = payeeChoices(p, bills.data, inDemo ? demo.payees.map((x) => x.addr) : []).slice(0, 12);
  const asking = from === "new" || (from === "known" && choices.length === 0);
  // A link can't choose anybody the page doesn't show.
  const to = from === "code" || choices.some((c) => c.addr === picked) ? picked : "";
  const scanned = from === "code" && code ? { name: code.name, bank: bank.data ?? null } : undefined;
  const chosen = !asking && to ? payeeOf(p, bills.data, to, scanned) : null;
  /** An address with an id that the bank never gave out: money sent there reaches nobody. */
  const nobodys = !!scanned && !chosen?.trusted && to.startsWith("M") && bank.data === null;
  const target = asking ? fresh.addr : to;
  const like = asking && fresh.addr ? copied(p, fresh.name, fresh.addr) : undefined;
  const payee = asking ? fresh.name.trim() : (chosen?.name ?? "");
  const units =
    currency === potCurrency()
      ? safeUnits(amount)
      : toPotUnits(Number(amount.replace(/,/g, "")), currency, r);
  const ready = !!target && units > 0n && payee.length > 0 && !busy && !nobodys;
  const note = [payee, what.trim()].filter(Boolean).join(", ").slice(0, 140);
  const askable = deciders(p, me.addr, target).map((m) => m.name);

  // Ask the pot what it would do with this payment, before anyone signs.
  const asked = useSettled(ready ? `${target} ${units} ${category}` : "");
  const preview = useQuery({
    queryKey: ["preview", id, me.addr, asked],
    queryFn: () => {
      const [addr = "", u = "0", cat = ""] = asked.split(" ");
      return previewPayment(id, { spender: me.addr, to: addr, amount: BigInt(u), category: cat, note: "" });
    },
    enabled: !!asked,
    staleTime: 15_000,
    retry: false,
  });
  const would = asked && ready ? preview.data : undefined;
  const why = (reason: number) => t(`held_${reason}` as Key);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    run(t("paying"), async () => {
      const receipt = photo ? await uploadReceipt(id, photo) : undefined;
      const res = await send(
        (c) =>
          c.pay({
            spender: me.addr,
            to: target,
            amount: units,
            category,
            note,
            receipt: receipt ? receiptBytes(receipt) : undefined,
          }),
        id,
        {
          method: "pay",
          to: target,
          amount: unitsToDecimal(units),
          category,
          note,
          ...(receipt ? { receipt } : {}),
        },
      );
      const o = res.result;
      if (o.status === BILL.Paid)
        return {
          title: t("paid"),
          detail: t("paid_detail", { amount: show(units, currency, r), payee }),
          hash: res.hash,
        };
      const n = p.config.approvalsNeeded;
      const { rung } = reach(p, me.addr, target);
      const detail = t(n === 1 ? "sent_family_detail" : "sent_family_detail_n", {
        why: why(o.reason),
        names: orList(askable, t("or")),
        n: String(n),
      });
      return {
        title: t("sent_family"),
        detail: rung ? `${detail} ${t("ringing_now", { names: rung })}` : detail,
        hash: res.hash,
        tone: "held",
        link: {
          label: t("tell_whatsapp"),
          href: whatsappLink(
            billRequest({
              pot: p,
              billId: String(o.bill_id),
              asker: me.name,
              payee,
              amount: show(units, "USD", r),
              what: what.trim(),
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
          <h1>{t("pay_someone")}</h1>
          {left.data && (
            <p className="muted">{t("can_pay_up_to", { amount: show(left.data.day_left, currency, r) })}</p>
          )}
        </div>

        <fieldset className="stack">
          <legend>
            <h2>{t("who")}</h2>
          </legend>
          {scanned && chosen && (
            <CodeCard
              payee={chosen}
              unknown={nobodys}
              t={t}
              onUsual={(addr) => {
                setFrom("known");
                setTo(addr);
              }}
              usual={p.payees?.find((x) => x.name === chosen.lookalike)?.addr}
            />
          )}
          {!asking && !scanned && (
            <PayeeTiles
              pot={p}
              bills={bills.data}
              addrs={choices.map((c) => c.addr)}
              value={to}
              onPick={setTo}
            />
          )}
          {asking && (
            <>
              <NewPayeeFields value={fresh} onChange={setFresh} bankOnly={inDemo} t={t} />
              {like && (
                <p className="note error" role="alert">
                  {t("code_lookalike", { name: like.name })}
                </p>
              )}
              <p className="small muted">{t("np_scan")}</p>
              <p className="small muted">{t("new_payee_waits")}</p>
            </>
          )}
          {choices.length > 0 && (
            <button
              type="button"
              className="btn quiet"
              onClick={() => {
                if (scanned) setTo("");
                setFrom(asking || scanned ? "known" : "new");
              }}
            >
              {asking || scanned ? t("choose_known") : t("someone_else")}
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
              aria-describedby="usdc-eq"
            />
          </div>
          <span id="usdc-eq" className="small muted num" style={{ fontWeight: 400 }}>
            {units > 0n && currency !== potCurrency()
              ? t("leaves_pot", { amount: show(units, potCurrency(), r), code: potCode() })
              : " "}
          </span>
        </label>

        <fieldset className="stack">
          <legend>
            <h2>{t("what_for")}</h2>
          </legend>
          <div className="chips">
            {CATEGORIES.map((c) => (
              <button
                type="button"
                key={c.id}
                className="chip"
                aria-pressed={category === c.id}
                onClick={() => setCategory(c.id)}
              >
                {t(`cat_${c.id}` as Key) || c.label}
              </button>
            ))}
          </div>
          <label className="field">
            <span>{t("note_optional")}</span>
            <input
              className="input"
              value={what}
              maxLength={90}
              onChange={(e) => setWhat(e.target.value)}
              placeholder={t("note_eg")}
            />
          </label>
        </fieldset>

        <div className="field">
          <span>{t("receipt_optional")}</span>
          {photo ? (
            <div className="row receipt-preview">
              <img src={photo.preview} alt="The receipt you chose" />
              <button type="button" className="btn quiet" onClick={() => setPhoto(null)}>
                {t("remove")}
              </button>
            </div>
          ) : (
            <label className="btn secondary block photo">
              {t("take_photo")}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="visually-hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  setPhotoError("");
                  if (!f) return;
                  try {
                    setPhoto(await prepareReceipt(f));
                  } catch (err) {
                    setPhotoError((err as Error).message);
                  }
                }}
              />
            </label>
          )}
          {photoError && <p className="note error">{photoError}</p>}
          <span className="small muted" style={{ fontWeight: 400 }}>
            {t("receipt_why")}
          </span>
        </div>

        {/* What the pot answers, asked before anything is signed. */}
        <div aria-live="polite" data-testid="preview">
          {would?.status === BILL.Paid && <p className="note ok">{t("will_pay")}</p>}
          {would?.status === BILL.Held && (
            <p className="note">
              {t("will_wait", { why: why(would.reason), names: orList(askable, t("or")) })}
            </p>
          )}
          {asked && ready && preview.error && <p className="note error">{plainError(preview.error)}</p>}
        </div>

        {rateSource(currency, r) && <p className="small muted">{rateSource(currency, r)}</p>}
        <button type="submit" className="btn clay big block" disabled={!ready}>
          {units > 0n
            ? t(would?.status === BILL.Held ? "ask_amount" : "pay_amount", {
                amount: show(units, currency, r),
              })
            : t("pay")}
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
