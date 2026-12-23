import type { BillView, PotView } from "./api";
import { payeeBook } from "./demo";

/**
 * Who an address is, and how far to believe it. A name the family voted for is
 * on the pot; a name on a bill was typed by whoever asked for the money, so it
 * is shown as their word, and a name that copies a trusted payee's is flagged.
 */
export interface Payee {
  addr: string;
  name: string;
  /** On the family's trusted list, under this name. */
  trusted: boolean;
  /** "GTBank ••4821", when the address is a bank account. */
  bank: string | null;
  /** Nobody but the person asking says this is the name. */
  claimed: boolean;
  /** The trusted payee this one could be mistaken for: same name, another address. */
  lookalike: string | null;
}

export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** "Oja Pharmacy, blood pressure drugs" → "Oja Pharmacy". */
export const nameInNote = (note: string) => note.split(/,|\s[·–-]\s/)[0]?.trim() || note;

/** Letters and digits only, so "Ring Road Clinic." and "ring-road clinic" read the same. */
const plain = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

function copies(name: string, trusted: string): boolean {
  const [a, b] = [plain(name), plain(trusted)];
  if (Math.min(a.length, b.length) < 4) return a === b && a !== "";
  return a.includes(b) || b.includes(a);
}

export function payeeOf(pot: PotView | undefined, bills: BillView[] | undefined, addr: string): Payee {
  const bank = pot?.banks?.[addr] ?? null;
  const base = { addr, bank, trusted: false, claimed: false, lookalike: null };
  const member = pot?.members.find((m) => m.addr === addr);
  if (member) return { ...base, name: member.name };
  const trusted = pot?.payees?.find((p) => p.addr === addr);
  if (trusted) return { ...base, name: trusted.name, trusted: true };
  const known = payeeBook.get(addr);
  if (known) return { ...base, name: known };
  const last = [...(bills ?? [])].reverse().find((b) => b.to === addr && b.note);
  if (!last) return { ...base, name: bank ?? short(addr) };
  const said = nameInNote(last.note);
  const lookalike = pot?.payees?.find((p) => copies(said, p.name))?.name ?? null;
  return { ...base, name: said, claimed: true, lookalike };
}

/** A readable name for any address in the pot. */
export const namer = (pot: PotView | undefined, bills: BillView[] | undefined) => {
  const seen = new Map<string, string>();
  return (addr: string) => {
    const name = seen.get(addr) ?? payeeOf(pot, bills, addr).name;
    seen.set(addr, name);
    return name;
  };
};

export interface Choice {
  addr: string;
  /** What the last bill to them was for, if they have been paid before. */
  category: string;
}

/**
 * The people this pot can pay, for the big tiles: trusted ones first (paying them
 * never waits because they are new), then others it has been asked to pay, newest first.
 */
export function payeeChoices(pot: PotView, bills: BillView[] | undefined, extra: string[] = []): Choice[] {
  const members = new Set(pot.members.map((m) => m.addr));
  const lastTo = new Map((bills ?? []).map((b) => [b.to, b.category]));
  const order = [
    ...(pot.payees ?? []).map((p) => p.addr),
    ...[...(bills ?? [])].reverse().map((b) => b.to),
    ...extra,
  ];
  return [...new Set(order)]
    .filter((a) => !members.has(a))
    .map((addr) => ({ addr, category: lastTo.get(addr) ?? "" }));
}
