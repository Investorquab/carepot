import { isPayee } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { bankAccount, banks } from "../lib/anchor";
import { plainError } from "../lib/errors";
import { english, type Say } from "../lib/i18n";
import { short } from "../lib/payees";

export interface NewPayee {
  name: string;
  /** Empty until the bank account or address is complete. */
  addr: string;
  /** How to show the address: "GTBank ••4821" or "GABC…WXYZ". */
  where: string;
}
export const NOBODY: NewPayee = { name: "", addr: "", where: "" };

/**
 * Someone the pot hasn't paid before: a shop with a bank account, or anyone with
 * a Stellar address. A bank account gets an address of its own at the anchor, so
 * the pot can tell the pharmacy from everybody else the anchor pays.
 */
export function NewPayeeFields({
  value,
  onChange,
  bankOnly = false,
  mine = false,
  t = english,
}: {
  value: NewPayee;
  onChange: (v: NewPayee) => void;
  /** The demo pays only its own payees and the test bank. */
  bankOnly?: boolean;
  /** A shop filling in its own name and account. */
  mine?: boolean;
  /** The parent's screens say it in the parent's language. */
  t?: Say;
}) {
  const id = useId();
  const [how, setHow] = useState<"bank" | "stellar">(value.addr && !bankOnly ? "stellar" : "bank");
  const [bank, setBank] = useState("");
  const [number, setNumber] = useState("");
  const [address, setAddress] = useState(value.addr);
  const list = useQuery({ queryKey: ["banks"], queryFn: banks, staleTime: Infinity });
  const complete = how === "bank" && !!bank && /^\d{10}$/.test(number);
  const account = useQuery({
    queryKey: ["bank-account", bank, number],
    queryFn: () => bankAccount(bank, number),
    enabled: complete,
    staleTime: Infinity,
  });
  const addr =
    how === "stellar" ? (isPayee(address) ? address : "") : complete ? (account.data?.address ?? "") : "";
  const where = !addr ? "" : how === "bank" ? (account.data?.label ?? "") : short(addr);
  const about = mine
    ? addr
      ? `${where} is in your code now. The full number isn't, and isn't kept.`
      : "Only the bank and the last four digits are kept. The full number isn't in the code."
    : addr
      ? t("np_ready", { where })
      : t("np_hint");
  useEffect(() => {
    if (addr !== value.addr) onChange({ ...value, addr, where });
  }, [addr, where, value, onChange]);

  return (
    <div className="stack">
      <label className="field">
        <span>{mine ? "Your shop's name" : t("np_name")}</span>
        <input
          className="input"
          value={value.name}
          maxLength={40}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          placeholder="e.g. Oja Pharmacy"
          autoComplete="off"
        />
      </label>
      {!bankOnly && (
        <fieldset className="chips">
          <legend className="small muted" style={{ marginBottom: 8 }}>
            {t("np_paid_at")}
          </legend>
          <button type="button" className="chip" aria-pressed={how === "bank"} onClick={() => setHow("bank")}>
            {t("np_account")}
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={how === "stellar"}
            onClick={() => setHow("stellar")}
          >
            {t("np_stellar")}
          </button>
        </fieldset>
      )}
      {how === "bank" ? (
        <>
          <div className="pair">
            <label className="field">
              <span>{t("np_bank")}</span>
              <select className="input" value={bank} onChange={(e) => setBank(e.target.value)}>
                <option value="">{t("np_choose_bank")}</option>
                {(list.data ?? []).map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("np_number")}</span>
              <input
                className="input num"
                inputMode="numeric"
                value={number}
                maxLength={10}
                onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))}
                placeholder={t("np_digits")}
                autoComplete="off"
                aria-describedby={`${id}-bank`}
              />
            </label>
          </div>
          <p id={`${id}-bank`} className="small muted" aria-live="polite">
            {account.error || list.error ? plainError(account.error ?? list.error) : about}
          </p>
        </>
      ) : (
        <label className="field">
          <span>{t("np_stellar")}</span>
          <input
            className="input"
            value={address}
            onChange={(e) => setAddress(e.target.value.trim())}
            placeholder="G…, C… or M…"
            autoComplete="off"
            spellCheck={false}
          />
          {address && !addr && <p className="note error">{t("np_bad_address")}</p>}
        </label>
      )}
    </div>
  );
}
