/** The largest i128: a trusted payee's limit that means "no cap". */
export const NO_CAP = 170141183460469231731687303715884105727n;

export const isNoCap = (limit: string | bigint | undefined) =>
  limit !== undefined && BigInt(limit) === NO_CAP;

/**
 * How many yes votes a change takes, before there is a pot to ask: most of the
 * voters to make a rule stricter, and never fewer than it takes to pay a bill
 * that waits (one who asks, the rest who approve) to let more money out. The
 * contract has the same rule (`yes_needed` in votes.rs) and the last word.
 */
export function votesFor(voters: number, approvals: number): { stricter: number; looser: number } {
  const stricter = Math.floor(voters / 2) + 1;
  return { stricter, looser: Math.max(stricter, approvals + 1) };
}

/** Waits a family can choose before anyone may send an unanswered emergency, in seconds. */
export const WAITS = [0, 3_600, 6 * 3_600, 24 * 3_600];
/** The demo family also offers a short wait, so visitors can see it happen. */
export const DEMO_WAITS = [0, 600, 3_600, 6 * 3_600, 24 * 3_600];

/** "10 minutes", "6 hours", "1 day". */
export function waitText(secs: number): string {
  if (secs % 86_400 === 0) return secs === 86_400 ? "1 day" : `${secs / 86_400} days`;
  if (secs % 3_600 === 0) return secs === 3_600 ? "1 hour" : `${secs / 3_600} hours`;
  const m = Math.round(secs / 60);
  return m === 1 ? "1 minute" : `${m} minutes`;
}
