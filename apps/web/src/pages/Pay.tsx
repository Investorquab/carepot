import { CURRENCY, toUnits } from "@carepot/core";
import { StrKey } from "@stellar/stellar-sdk";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearch } from "wouter";
import { useAction } from "../components/Action";
import { DisplayPrefs } from "../components/DisplayPrefs";
import { Loading, Problem, Shell } from "../components/Shell";
import { BILL, ROLE } from "../lib/api";
import { unitsToDecimal } from "../lib/demo";
import { CATEGORIES, namer, payeeName, useMember, usePot, useRefresh } from "../lib/hooks";
import { type Key, useI18n } from "../lib/i18n";
import { potCode, potCurrency, rateSource, show, toPotUnits, usableCurrency } from "../lib/money";
import { type PreparedReceipt, prepareReceipt, receiptBytes, uploadReceipt } from "../lib/receipt";
import { useSession } from "../lib/session";
import { allowance, send } from "../lib/wallet";
import { recentPayees } from "./ParentHome";

export function Pay({ id }: { id: string }) {
  const { pot, bills, rates } = usePot(id);
  const me = useMember(pot.data);
  const { demo, demoAs } = useSession();
  const inDemo = !!demo && !!demoAs && demo.pot === id;
  const refresh = useRefresh(id);
  const params = new URLSearchParams(useSearch());
  const [to, setTo] = useState(params.get("to") ?? "");
  const [newName, setNewName] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("medicine");
  const [what, setWhat] = useState("");
  const [done, setDone] = useState(false);
  const [photo, setPhoto] = useState<PreparedReceipt | null>(null);
  const [photoError, setPhotoError] = useState("");
  const { t, lang } = useI18n();
  const { run, sheet, busy } = useAction(() => {
    refresh();
    setDone(true);
  });
  const left = useQuery({
    queryKey: ["allowance", id, me?.addr],
    queryFn: () => allowance(id, me?.addr ?? ""),
    enabled: !!me,
  });

  if (!pot.data)
    return (
      <Shell potId={id}>
        <Loading />
      </Shell>
    );
  const p = pot.data;
  if (!me || me.role === ROLE.Sibling)
    return (
      <Shell potId={id} potName={p.name}>
        <Problem>
          Only{" "}
          {p.members
            .filter((m) => m.role !== ROLE.Sibling)
            .map((m) => m.name)
            .join(" and ")}{" "}
          pay from this pot.
        </Problem>
      </Shell>
    );

  const r = rates.data;
  const currency = usableCurrency(me.city, r);
  const name = namer(p, bills.data);
  const payees = recentPayees(p, bills.data, inDemo ? 10 : 6);
  // In the demo, payments go only to the demo payees.
  if (inDemo)
    for (const x of demo.payees)
      if (!payees.some((y) => y.addr === x.addr)) payees.push({ addr: x.addr, note: "", category: "" });
  const known = payees.some((x) => x.addr === to);
  const validTo = StrKey.isValidEd25519PublicKey(to) || StrKey.isValidContract(to);
  const units =
    currency === potCurrency()
      ? safeUnits(amount)
      : toPotUnits(Number(amount.replace(/,/g, "")), currency, r);
  const payee = known ? name(to) : newName.trim();
  const ready = validTo && units > 0n && payee.length > 0 && !busy;
  const note = [payee, what.trim()].filter(Boolean).join(", ").slice(0, 140);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    run("Paying", async () => {
      const receipt = photo ? await uploadReceipt(id, photo) : undefined;
      const res = await send(
        (c) =>
          c.pay({
            spender: me.addr,
            to,
            amount: units,
            category,
            note,
            receipt: receipt ? receiptBytes(receipt) : undefined,
          }),
        id,
        { method: "pay", to, amount: unitsToDecimal(units), category, note, ...(receipt ? { receipt } : {}) },
      );
      const o = res.result;
      if (o.status === BILL.Paid)
        return {
          title: t("paid"),
          detail: t("paid_detail", { amount: show(units, currency, r), payee }),
          hash: res.hash,
        };
      return {
        title: t("sent_family"),
        detail: t("sent_family_detail", {
          why: t(`held_${o.reason}` as Key),
          names: p.members
            .filter((m) => m.role === ROLE.Sibling)
            .map((m) => m.name)
            .join(", "),
        }),
        hash: res.hash,
        tone: "held",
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
        {me.role === ROLE.Parent && <DisplayPrefs />}
        <div className="stack">
          <h1>{t("pay_someone")}</h1>
          {left.data && (
            <p className="muted">{t("can_pay_up_to", { amount: show(left.data.day_left, currency, r) })}</p>
          )}
        </div>

        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>
            <h2>{t("who")}</h2>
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
                  <span style={to === x.addr ? { color: "inherit" } : undefined}>{payeeName(x.note)}</span>
                </button>
              ))}
            </div>
          )}
          {!known && inDemo && <p className="small muted">In the demo, choose one of the people above.</p>}
          {!known && !inDemo && (
            <>
              <label className="field">
                <span>Name</span>
                <input
                  className="input"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Oja Pharmacy"
                />
              </label>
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
              {to && !validTo && <p className="note error">That doesn't look like a Stellar address.</p>}
              <p className="small muted">
                {p.payees
                  ? "Someone new is fine. The first payment to them waits for the family, until the family votes to trust them."
                  : "Someone new is fine. Payments to new people still follow your limits."}
              </p>
            </>
          )}
          {known && !inDemo && (
            <button type="button" className="btn quiet" onClick={() => setTo("")}>
              Pay someone else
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
              ? `${show(units, potCurrency(), r)} in ${potCode()} leaves the pot`
              : " "}
          </span>
        </label>

        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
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
              maxLength={100}
              onChange={(e) => setWhat(e.target.value)}
              placeholder="e.g. blood pressure drugs"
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
            <label className="btn secondary block">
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
            Its fingerprint is saved with the payment, so it can't be swapped later. On this testnet demo,
            anyone with the pot's link can see it.
          </span>
        </div>

        {rateSource(currency, r) && <p className="small muted">{rateSource(currency, r)}</p>}
        <button type="submit" className="btn clay big block" disabled={!ready}>
          {units > 0n ? t("pay_amount", { amount: show(units, currency, r) }) : t("pay")}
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
