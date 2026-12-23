/**
 * The fair-share meter (the kolo). Each sibling agreed a weight; their fair
 * part of everything given so far is total × weight ÷ sum of weights. The
 * meter shows how far each sibling is above or below that part.
 * Amounts are in token units (7 decimals). Parents and carers have weight 0
 * and are left out.
 */
export interface ShareInput {
  addr: string;
  weight: number;
}

export interface ShareRow {
  addr: string;
  weight: number;
  given: bigint;
  fair: bigint;
  /** given − fair: positive is ahead of their share, negative is behind. */
  diff: bigint;
  /** Share of the total actually given, in basis points (0–10000). */
  givenBps: number;
  /** Agreed share in basis points. */
  agreedBps: number;
}

/** What a month may cost: all that the people who spend (not the siblings, role 0) may spend in it. */
export const monthNeeds = (members: { role: number; periodLimit: string }[]): bigint =>
  members.filter((m) => m.role !== 0).reduce((sum, m) => sum + BigInt(m.periodLimit), 0n);

/** One sibling's agreed part of what a month may cost. */
export function monthShare(
  members: { addr: string; role: number; weight: number; periodLimit: string }[],
  who: string,
): bigint {
  const sibs = members.filter((m) => m.role === 0);
  const weights = BigInt(sibs.reduce((sum, m) => sum + m.weight, 0));
  const mine = BigInt(sibs.find((m) => m.addr === who)?.weight ?? 0);
  return weights === 0n ? 0n : (monthNeeds(members) * mine) / weights;
}

export function fairShare(siblings: ShareInput[], given: Map<string, bigint>): ShareRow[] {
  const rows = siblings.filter((s) => s.weight > 0);
  const weights = BigInt(rows.reduce((a, s) => a + s.weight, 0));
  const total = rows.reduce((a, s) => a + (given.get(s.addr) ?? 0n), 0n);
  return rows.map((s) => {
    const g = given.get(s.addr) ?? 0n;
    const fair = weights === 0n ? 0n : (total * BigInt(s.weight)) / weights;
    return {
      addr: s.addr,
      weight: s.weight,
      given: g,
      fair,
      diff: g - fair,
      givenBps: total === 0n ? 0 : Number((g * 10_000n) / total),
      agreedBps: weights === 0n ? 0 : Number((BigInt(s.weight) * 10_000n) / weights),
    };
  });
}
