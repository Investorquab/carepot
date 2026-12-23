/** What the browser tab says, by address. */
const POT: Record<string, string> = {
  add: "Add money",
  pay: "Pay someone",
  bill: "A bill",
  ledger: "Ledger",
  rules: "Family rules",
  emergency: "Emergency",
  cashout: "Cash out",
  care: "Care given",
  recovery: "If a phone is lost",
  year: "Year in review",
};
const TOP: Record<string, string> = {
  demo: "Try it with a demo family",
  me: "Your passkey account",
  pay: "Pay a shop",
  shop: "A code for your shop",
  start: "Start your family's pot",
  draft: "Agree on the rules",
};

export function titleOf(path: string): string {
  const [, top = "", , page = ""] = path.split("/");
  const name = top === "pot" ? (POT[page] ?? "Your family's pot") : TOP[top];
  return name ? `${name} · Carepot` : "Carepot: one pot for Mama, filled by her children abroad";
}
