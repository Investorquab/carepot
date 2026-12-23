import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, type BillView, type MemberView, Offline, type PotView, type Rates, ROLE } from "./api";
import { payeeBook } from "./demo";
import { setPotToken, usableCurrency } from "./money";
import { useSession } from "./session";

/** Pot data refreshes every few seconds, so a payment or approval shows up on every phone. */
const LIVE = 5000;

export function usePot(id: string) {
  const pot = useQuery({ queryKey: ["pot", id], queryFn: () => api.pot(id), refetchInterval: LIVE });
  const ledger = useQuery({ queryKey: ["ledger", id], queryFn: () => api.ledger(id), refetchInterval: LIVE });
  const bills = useQuery({ queryKey: ["bills", id], queryFn: () => api.bills(id), refetchInterval: LIVE });
  const rates = useQuery({ queryKey: ["rates"], queryFn: api.rates, staleTime: 5 * 60_000 });
  setPotToken(pot.data?.token);
  return { pot, ledger, bills, rates };
}

/** True while a pot already on screen can't be refreshed because the server is out of reach. */
export function useLostTouch(id: string | undefined): boolean {
  const q = useQuery({ queryKey: ["pot", id], queryFn: () => api.pot(id ?? ""), enabled: false });
  return !!q.data && q.error instanceof Offline;
}

/** The family's rule-change votes, newest last. */
export function useProposals(id: string) {
  return useQuery({ queryKey: ["proposals", id], queryFn: () => api.proposals(id), refetchInterval: LIVE });
}

export function useRefresh(id: string) {
  const qc = useQueryClient();
  return () => {
    for (const k of ["pot", "ledger", "bills", "allowance", "proposals"])
      qc.invalidateQueries({ queryKey: [k, id] });
  };
}

/** Who the signed-in person is in this pot (null when they are not a member). */
export function useMember(pot: PotView | undefined): MemberView | null {
  const { me } = useSession();
  return useMemo(() => pot?.members.find((m) => m.addr === me) ?? null, [pot, me]);
}

export const siblings = (pot: PotView) => pot.members.filter((m) => m.role === ROLE.Sibling);
export const viewerCurrency = (member: MemberView | null, rates?: Rates) =>
  usableCurrency(member?.city, rates);

/** A readable name for any address: a member's name, a payee named in a bill note, or a short address. */
export function namer(pot: PotView | undefined, bills: BillView[] | undefined) {
  const names = new Map<string, string>();
  for (const b of bills ?? []) if (b.note) names.set(b.to, payeeName(b.note));
  for (const [addr, name] of payeeBook) names.set(addr, name);
  for (const t of pot?.payees ?? []) names.set(t.addr, t.name);
  for (const m of pot?.members ?? []) names.set(m.addr, m.name);
  return (addr: string) => names.get(addr) ?? short(addr);
}

/** "Oja Pharmacy, blood pressure drugs" → "Oja Pharmacy". */
export const payeeName = (note: string) => note.split(/[,·–-]/)[0]?.trim() || note;
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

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
  untrust: "removing a trusted payee",
  reserve: "the emergency reserve",
  approvals: "how many approvals a bill needs",
  add: "adding a member",
  remove: "removing a member",
};
export const changeKindLabel = (k: string | null) => CHANGE_KIND[k ?? ""] ?? "a rule";

/** Whole hours for big totals: "17 hours", "1 hour", "45 min". */
export function hoursLabel(m: number | string | bigint): string {
  const n = Number(m);
  if (n < 60) return `${n} min`;
  const h = Math.round(n / 60);
  return `${h} ${h === 1 ? "hour" : "hours"}`;
}
