/**
 * A bill's note starts with the payee's name when whoever asked typed one, so
 * the family can read it: "Oja Pharmacy, blood pressure drugs".
 */
export const nameInNote = (note: string) => note.split(/,|\s[·–-]\s/)[0]?.trim() || note;

/** What a bill is for: the note, without the payee's name when that comes first. */
export const whatFor = (note: string, payee: string) =>
  nameInNote(note) === payee ? note.slice(payee.length).replace(/^[\s,·–-]+/, "") : note;

/** Letters and digits only, so "Ring Road Clinic." and "ring-road clinic" read the same. */
const plain = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Whether a name somebody typed could be mistaken for one the family trusts. */
export function copiesName(typed: string, trusted: string): boolean {
  const [a, b] = [plain(typed), plain(trusted)];
  if (Math.min(a.length, b.length) < 4) return a === b && a !== "";
  return a.includes(b) || b.includes(a);
}
