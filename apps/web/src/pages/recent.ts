import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useSession } from "../lib/session";

/** Pots opened on this device, so the "Me" page can list them. Names only, no money data. */
const KEY = "carepot:pots";

export interface MyPot {
  id: string;
  name: string;
}

export function recentPots(): MyPot[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function rememberPot(id: string, name: string) {
  const list = recentPots().filter((p) => p.id !== id);
  localStorage.setItem(KEY, JSON.stringify([{ id, name }, ...list].slice(0, 10)));
}

/**
 * The pots of whoever is signed in: those opened on this device, then any others
 * the server knows, for a phone that has only just been signed in on.
 */
export function useMyPots(): { pots: MyPot[]; loading: boolean } {
  const { wallet } = useSession();
  const known = useQuery({
    queryKey: ["my-pots", wallet],
    queryFn: () => api.potsOf(wallet ?? ""),
    enabled: !!wallet,
    retry: false,
  });
  const here = wallet ? recentPots() : [];
  const more = (known.data ?? []).filter((p) => !here.some((h) => h.id === p.id));
  return { pots: [...here, ...more], loading: !!wallet && here.length === 0 && known.isLoading };
}
