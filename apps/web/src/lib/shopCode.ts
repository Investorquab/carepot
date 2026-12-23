import { isPayee } from "@carepot/core";
import { CATEGORIES } from "./hooks";

/**
 * A shop's code is a link. Scanned from the counter or sent as a message, it opens
 * the family's own pot with Pay filled in:
 *
 *   /pay?to=M…&name=Oja+Pharmacy&for=medicine
 *   /pay?to=M…&name=Oja+Pharmacy&for=medicine&ngn=8000&note=Insulin
 *
 * It carries the shop's address, never its account number, and it is only a
 * claim: anyone can print one with any name on it. The pot knows a trusted payee
 * by address, so a code stuck over the pharmacy's own can't take the money at
 * once, whatever name it shows.
 */
export interface ShopCode {
  to: string;
  name: string;
  category: string;
  /** The amount in naira, when the code is for one bill. */
  ngn: string;
  /** What that bill is for. */
  note: string;
}

/** Text out of a link, or typed for one: one line, no commas (a bill's note uses one after the name). */
const tidy = (s: string | null, max: number) =>
  (s ?? "")
    .replace(/[\p{C}\s,]+/gu, " ")
    .trim()
    .slice(0, max)
    .trim();

export function shopLink(c: ShopCode, origin: string): string {
  const q = new URLSearchParams({ to: c.to, name: tidy(c.name, 40), for: c.category });
  if (Number(c.ngn) > 0) q.set("ngn", c.ngn);
  if (tidy(c.note, 90)) q.set("note", tidy(c.note, 90));
  return `${origin}/pay?${q}`;
}

/** The code in a link's query, or null when it isn't one. Whatever isn't usable is left out. */
export function readShopCode(search: string): ShopCode | null {
  const q = new URLSearchParams(search);
  const to = q.get("to") ?? "";
  const name = tidy(q.get("name"), 40);
  if (!isPayee(to) || !name) return null;
  const category = q.get("for") ?? "";
  const ngn = q.get("ngn") ?? "";
  return {
    to,
    name,
    category: CATEGORIES.some((c) => c.id === category) ? category : "other",
    ngn: /^\d{1,9}(\.\d{1,2})?$/.test(ngn) && Number(ngn) > 0 ? ngn : "",
    note: tidy(q.get("note"), 90),
  };
}
