import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, type BillView, type MemberView, type PotView, type Rates, ROLE } from "./api";
import { payeeBook } from "./demo";
import { usableCurrency } from "./money";
import { useSession } from "./session";

/** Pot data refreshes every few seconds, so a payment or approval shows up on every phone. */
const LIVE = 5000;

export function usePot(id: string) {
  const pot = useQuery({ queryKey: ["pot", id], queryFn: () => api.pot(id), refetchInterval: LIVE });
  const ledger = useQuery({ queryKey: ["ledger", id], queryFn: () => api.ledger(id), refetchInterval: LIVE });
  const bills = useQuery({ queryKey: ["bills", id], queryFn: () => api.bills(id), refetchInterval: LIVE });
  const rates = useQuery({ queryKey: ["rates"], queryFn: api.rates, staleTime: 5 * 60_000 });
  return { pot, ledger, bills, rates };
}

export function useRefresh(id: string) {
  const qc = useQueryClient();
  return () => {
    for (const k of ["pot", "ledger", "bills", "allowance"]) qc.invalidateQueries({ queryKey: [k, id] });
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
