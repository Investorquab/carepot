import { copiesName, nameInNote } from "@carepot/core";
import type { BillView, PotView } from "./api";
import { payeeBook } from "./demo";

/**
 * Who an address is, and how far to believe it. A name the family voted for is
 * on the pot; a name on a bill was typed by whoever asked for the money, and one
 * on a shop's code by whoever printed it, so those are shown as their word, and a
 * name that copies a trusted payee's is flagged.
 */
export interface Payee {
  addr: string;
  name: string;
  /** On the family's trusted list, under this name. */
  trusted: boolean;
  /** "GTBank ••4821", when the address is a bank account. */
  bank: string | null;
  /** Nobody but the person asking, or a shop's code, says this is the name. */
  claimed: boolean;
  /** The trusted payee this one could be mistaken for: same name, another address. */
  lookalike: string | null;
}

export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** The trusted payee this name could be mistaken for, when the money would go to another account. */
export const copied = (pot: PotView | undefined, name: string, addr: string) =>
  pot?.payees?.some((p) => p.addr === addr) ? undefined : pot?.payees?.find((p) => copiesName(name, p.name));

/** `code`: what a shop's code says about this address, and the bank account the server knows it by. */
export function payeeOf(
  pot: PotView | undefined,
  bills: BillView[] | undefined,
  addr: string,
  code?: { name: string; bank: string | null },
): Payee {
  const bank = pot?.banks?.[addr] ?? code?.bank ?? null;
  const base = { addr, bank, trusted: false, claimed: false, lookalike: null };
  const member = pot?.members.find((m) => m.addr === addr);
  if (member) return { ...base, name: member.name };
  const trusted = pot?.payees?.find((p) => p.addr === addr);
  if (trusted) return { ...base, name: trusted.name, trusted: true };
  const known = payeeBook.get(addr);
  if (known) return { ...base, name: known };
  const last = [...(bills ?? [])].reverse().find((b) => b.to === addr && b.note);
  const said = last ? nameInNote(last.note) : code?.name;
  if (!said) return { ...base, name: bank ?? short(addr) };
  return { ...base, name: said, claimed: true, lookalike: copied(pot, said, addr)?.name ?? null };
}

/** A readable name for any address in the pot. One that copies a trusted payee's name says so. */
export const namer = (pot: PotView | undefined, bills: BillView[] | undefined) => {
  const seen = new Map<string, string>();
  return (addr: string) => {
    const known = seen.get(addr);
    if (known) return known;
    const p = payeeOf(pot, bills, addr);
    const name = p.lookalike ? `${p.name} (another account)` : p.name;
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
 * An account under a trusted payee's name is left out: a swapped code the family turned
 * down must not come back as a tile beside the real shop.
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
    .filter((a) => !members.has(a) && !payeeOf(pot, bills, a).lookalike)
    .map((addr) => ({ addr, category: lastTo.get(addr) ?? "" }));
}
