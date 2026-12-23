import { isPayee } from "@carepot/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { bankAccount, banks } from "../lib/anchor";
import { plainError } from "../lib/errors";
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
}: {
  value: NewPayee;
  onChange: (v: NewPayee) => void;
  /** The demo pays only its own payees and the test bank. */
  bankOnly?: boolean;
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
  useEffect(() => {
    if (addr !== value.addr) onChange({ ...value, addr, where });
  }, [addr, where, value, onChange]);

  return (
    <div className="stack">
      <label className="field">
        <span>Their name</span>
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
            Where they are paid
          </legend>
          <button type="button" className="chip" aria-pressed={how === "bank"} onClick={() => setHow("bank")}>
            Bank account
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={how === "stellar"}
            onClick={() => setHow("stellar")}
          >
            Stellar address
          </button>
        </fieldset>
      )}
      {how === "bank" ? (
        <>
          <div className="pair">
            <label className="field">
              <span>Bank</span>
              <select className="input" value={bank} onChange={(e) => setBank(e.target.value)}>
                <option value="">Choose a bank</option>
                {(list.data ?? []).map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Account number</span>
              <input
                className="input num"
                inputMode="numeric"
                value={number}
                maxLength={10}
                onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))}
                placeholder="10 digits"
                autoComplete="off"
                aria-describedby={`${id}-bank`}
              />
            </label>
          </div>
          <p id={`${id}-bank`} className="small muted" aria-live="polite">
            {account.error || list.error ? (
              plainError(account.error ?? list.error)
            ) : addr ? (
              <>
                <b>{account.data?.label}</b> has its own address on Stellar now, so the family can trust it by
                name. This is a test bank: the pot really pays it on testnet, but no naira reaches any
                account.
              </>
            ) : (
              "They need no wallet and no app. The full number isn't kept: only the bank and the last four digits."
            )}
          </p>
        </>
      ) : (
        <label className="field">
          <span>Their Stellar address</span>
          <input
            className="input"
            value={address}
            onChange={(e) => setAddress(e.target.value.trim())}
            placeholder="G…, C… or M…"
            autoComplete="off"
            spellCheck={false}
          />
          {address && !addr && <p className="note error">That doesn't look like a Stellar address.</p>}
        </label>
      )}
    </div>
  );
}
