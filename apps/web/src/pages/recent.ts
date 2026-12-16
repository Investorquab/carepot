/** Pots opened on this device, so the "Me" page can list them. Names only, no money data. */
const KEY = "carepot:pots";

export function recentPots(): { id: string; name: string }[] {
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
