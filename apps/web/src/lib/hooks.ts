import { CURRENCY, type Currency } from "@carepot/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api, type MemberView, type MonthlyView, Offline, type PotView, type Rates, ROLE } from "./api";
import { setPotToken, usableCurrency } from "./money";
import { useSession } from "./session";

export { namer } from "./payees";

/** Pot data refreshes every few seconds, so a payment or approval shows up on every phone. */
export const LIVE = 5000;

const CURRENCIES = Object.keys(CURRENCY) as Currency[];

export function usePot(id: string) {
  const { ready } = useSession();
  const found = useQuery({ queryKey: ["pot", id], queryFn: () => api.pot(id), refetchInterval: LIVE });
  const ledger = useQuery({ queryKey: ["ledger", id], queryFn: () => api.ledger(id), refetchInterval: LIVE });
  const bills = useQuery({ queryKey: ["bills", id], queryFn: () => api.bills(id), refetchInterval: LIVE });
  const rates = useQuery({
    queryKey: ["rates"],
    queryFn: api.rates,
    staleTime: 60_000,
    // A currency the server couldn't read just now is usually back within a minute.
    refetchInterval: (q) => (CURRENCIES.every((c) => q.state.data?.[c]) ? 5 * 60_000 : 15_000),
  });
  setPotToken(found.data?.token);
  // Who is looking decides what a page says and in which currency. Until that is known, a page
  // has no pot to show: Mama shouldn't read "only Mama can pay" while her phone looks her up.
  const pot = { data: ready ? found.data : undefined, error: found.error, refetch: found.refetch };
  return { pot, ledger, bills, rates };
}

/** True while a pot already on screen can't be refreshed because the server is out of reach. */
export function useLostTouch(id: string | undefined): boolean {
  const q = useQuery({ queryKey: ["pot", id], queryFn: () => api.pot(id ?? ""), enabled: false });
  return !!q.data && q.error instanceof Offline;
}

/** The family's rule-change votes, newest last. */
export function useProposals(id: string) {
  return useQuery({
    queryKey: ["proposals", id],
    queryFn: () => api.proposals(id),
    refetchInterval: LIVE,
    enabled: !!id,
  });
}

export function useRefresh(id: string) {
  const qc = useQueryClient();
  return () => {
    for (const k of ["pot", "ledger", "bills", "allowance", "proposals", "payouts", "emergency-left"])
      qc.invalidateQueries({ queryKey: [k, id] });
  };
}

/** Who the signed-in person is in this pot (null when they are not a member). */
export function useMember(pot: PotView | undefined): MemberView | null {
  const { me } = useSession();
  return useMemo(() => pot?.members.find((m) => m.addr === me) ?? null, [pot, me]);
}

/** Someone's monthly payment, while it runs. */
export const monthlyOf = (pot: PotView, who: string | undefined): MonthlyView | undefined =>
  pot.monthly?.find((m) => m.by === who && m.left > 0);

export const siblings = (pot: PotView) => pot.members.filter((m) => m.role === ROLE.Sibling);
/** Who can approve what `asker` asks for: every brother, sister and carer, but not the asker or whoever it pays. */
export const deciders = (pot: PotView, asker: string | undefined, payee?: string) =>
  pot.members.filter((m) => m.role !== ROLE.Parent && m.addr !== asker && m.addr !== payee);
/** Of the people who can answer: whose phone rings by itself, and who has to be told. */
export function reach(pot: PotView, asker: string, payee: string) {
  const people = deciders(pot, asker, payee);
  const rings = (m: MemberView) => !!pot.rings?.includes(m.addr);
  const names = (list: MemberView[]) =>
    orList(
      list.map((m) => m.name),
      "and",
    );
  return { rung: names(people.filter(rings)), silent: names(people.filter((m) => !rings(m))) };
}
/** "Tunde, Bisi or Kemi". */
export function orList(names: string[], or = "or"): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${or} ${names.at(-1)}`;
}
export const viewerCurrency = (member: MemberView | null, rates?: Rates) =>
  usableCurrency(member?.city, rates);

export const CATEGORIES: { id: string; label: string }[] = [
  { id: "medicine", label: "Medicine" },
  { id: "hospital", label: "Hospital" },
  { id: "food", label: "Food" },
  { id: "bills", label: "Light and water" },
  { id: "school", label: "School fees" },
  { id: "transport", label: "Transport" },
  { id: "other", label: "Other" },
];
export const categoryLabel = (id: string | null) => CATEGORIES.find((c) => c.id === id)?.label ?? id ?? "";

export function ago(iso: string | number): string {
  const t = typeof iso === "number" ? iso * 1000 : Date.parse(iso);
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "on 22 January", or "today". */
export function onDay(secs: number): string {
  const day = new Date(secs * 1000);
  if (day.toDateString() === new Date().toDateString()) return "today";
  return `on ${day.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`;
}

/** "3 h 20 min", "45 min", "2 days". */
export function minutesLabel(m: number | string | bigint): string {
  const n = Number(m);
  if (n >= 1440 * 2) return `${Math.round(n / 1440)} days`;
  const h = Math.floor(n / 60);
  const rest = n % 60;
  if (!h) return `${rest} min`;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

export const CARE_KINDS: { id: string; label: string; minutes: number }[] = [
  { id: "visit", label: "Visit", minutes: 120 },
  { id: "night", label: "Night with her", minutes: 600 },
  { id: "trip", label: "Hospital trip", minutes: 180 },
  { id: "errand", label: "Errand", minutes: 60 },
  { id: "other", label: "Other help", minutes: 60 },
];
export const careLabel = (id: string | null) => CARE_KINDS.find((c) => c.id === id)?.label ?? id ?? "";

const CHANGE_KIND: Record<string, string> = {
  limits: "spending limits",
  weight: "someone's share",
  trust: "trusting a payee",
  payeelim: "a payee's own limit",
  untrust: "removing a trusted payee",
  emwait: "when an unanswered emergency pays itself",
  reserve: "the emergency reserve",
  approvals: "how many approvals a bill needs",
  add: "adding a member",
  remove: "removing a member",
};
export const changeKindLabel = (k: string | null) => CHANGE_KIND[k ?? ""] ?? "a rule";

/** A year of care: to the minute while it is short, in whole hours once it is long. */
export const hoursLabel = (m: number | string | bigint): string =>
  Number(m) < 2_880 ? minutesLabel(m) : `${Math.round(Number(m) / 60)} hours`;

/** `value`, once it has stopped changing for `ms`: so typing an amount asks the network once, not per key. */
export function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}
