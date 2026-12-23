import type { Currency } from "@carepot/core";
import type { MemberView, PotView, Rates, ShareView } from "./api";
import { categoryLabel, hoursLabel, minutesLabel } from "./hooks";
import { percent, show } from "./money";

/**
 * Messages for the family WhatsApp group. Carepot can't send on WhatsApp: it
 * opens it (or the phone's share sheet) with the text filled in, and the person
 * chooses who gets it.
 */
export const whatsappLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
export const potLink = (potId: string, path = "") => `${window.location.origin}/pot/${potId}${path}`;

const MONTH = (s: number) =>
  new Date(s * 1000).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

/** This month in a few lines: what came in from whom, what went out, care given. */
export function monthSummary(
  pot: PotView,
  currency: Currency,
  rates: Rates | undefined,
  name: (a: string) => string,
): string {
  const parent = pot.members.find((m) => m.role === 1)?.name ?? "Mama";
  const given = Object.entries(pot.period.given)
    .filter(([, v]) => BigInt(v) > 0n)
    .map(([a, v]) => `${name(a)} ${show(v, currency, rates)}`);
  const care = Object.entries(pot.period.care ?? {})
    .filter(([, v]) => Number(v) > 0)
    .map(([a, v]) => `${name(a)} ${minutesLabel(v)}`);
  return [
    `${parent}'s pot, ${MONTH(pot.period.start)}`,
    given.length ? `In: ${given.join(", ")}` : "Nothing added yet this month.",
    `Out: ${show(pot.period.out, currency, rates)}`,
    care.length ? `Care: ${care.join(", ")}` : "",
    `In the pot now: ${show(pot.totals.balance, currency, rates)}`,
    `Every payment, with receipts: ${potLink(pot.id, "/ledger")}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Asks the family to decide a waiting bill, with the page to do it on. */
export function billRequest(b: {
  pot: PotView;
  billId: string;
  asker: string;
  payee: string;
  /** In the pot's dollars or euros, which everyone can read. */
  amount: string;
  what: string;
  emergency?: boolean;
}): string {
  return [
    b.emergency
      ? `EMERGENCY: ${b.asker} needs ${b.amount} for ${b.payee} now.`
      : `${b.asker} needs a yes for ${b.amount} to ${b.payee}.`,
    b.what ? `What for: ${b.what}` : "",
    `Say yes or no in our Carepot (${b.pot.name}): ${potLink(b.pot.id, `/bill/${b.billId}`)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** A friendly nudge to a sibling who is behind their agreed share. */
export function shareReminder(
  pot: PotView,
  m: MemberView,
  share: ShareView,
  currency: Currency,
  rates: Rates | undefined,
): string {
  const parent = pot.members.find((x) => x.role === 1)?.name ?? "Mama";
  const behind = -BigInt(share.diff);
  return [
    `Hi ${m.name}, a quick one about ${parent}'s pot.`,
    `You agreed to ${percent(share.agreedBps)} of what ${parent} needs, and you're ${show(behind, currency, rates)} behind so far.`,
    `You can add ${pot.monthly ? "in the app, once or every month" : "in the app"}: ${potLink(pot.id, "/add")}`,
    `Or send it to your deposit address: ${m.wAddress}`,
  ].join("\n");
}

export function yearSummary(y: {
  year: number;
  potName: string;
  parent: string;
  in: string;
  out: string;
  topCategory: string | null;
  careMinutes: number;
  givers: number;
  currency: Currency;
  rates: Rates | undefined;
  link: string;
}): string {
  return [
    `Our ${y.year} for ${y.parent}, on Carepot`,
    `${y.givers} of us sent ${show(y.in, y.currency, y.rates)} home and ${show(y.out, y.currency, y.rates)} was spent on ${y.parent}${y.topCategory ? `, most of it on ${categoryLabel(y.topCategory).toLowerCase()}` : ""}.`,
    y.careMinutes > 0 ? `We gave ${hoursLabel(y.careMinutes)} of care.` : "",
    `See it all: ${y.link}`,
  ]
    .filter(Boolean)
    .join("\n");
}
