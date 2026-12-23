import { fromUnits } from "@carepot/core";
import { describe } from "../components/Feed";
import type { LedgerRow } from "./api";
import { txLink } from "./config";
import { categoryLabel } from "./hooks";

/**
 * One cell. Names and notes are typed by people, and a spreadsheet runs text
 * that starts like a formula, so such text gets an apostrophe in front.
 */
const cell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const HEAD = ["Date (UTC)", "Time (UTC)", "What", "Who", "Paid to", "For", "Money in", "Money out"];

/**
 * The ledger for a spreadsheet, oldest first: one line for each event, in the
 * pot's own money, with a link to its Stellar transaction.
 */
export function ledgerCsv(rows: LedgerRow[], name: (addr: string) => string, code: string): string {
  const money = (r: LedgerRow, kind: string) =>
    r.kind === kind && r.amount ? fromUnits(BigInt(r.amount), 7).replace(/\.?0+$/, "") : "";
  const lines = [...rows].reverse().map((r) => {
    const [date = "", time = ""] = new Date(r.at).toISOString().split("T");
    const said = describe(r, name);
    return [
      cell(date),
      cell(time.slice(0, 8)),
      cell(said.text),
      cell(said.who),
      cell(r.kind === "paid" || r.kind === "held" ? name(r.to ?? "") : ""),
      cell(r.kind === "paid" || r.kind === "held" ? categoryLabel(r.category) : ""),
      money(r, "deposit"),
      money(r, "paid"),
      money(r, "held"),
      code,
      r.billId === null || ["proposed", "voted", "decided"].includes(r.kind) ? "" : String(r.billId),
      cell(r.note ?? ""),
      cell(txLink(r.tx)),
    ].join(",");
  });
  return `${[...HEAD, "Asked for", "Currency", "Bill", "Note", "On Stellar"].join(",")}\r\n${lines.join("\r\n")}\r\n`;
}

/** Saves text as a file on this device. The mark at the start tells Excel that it is UTF-8. */
export function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
