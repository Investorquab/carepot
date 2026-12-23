/** A monthly payment runs for this many months, then its giver is asked again. */
export const MONTHS = 6;

/**
 * Until which ledger the token should remember that the pot may take a monthly
 * payment. The network keeps such a permission for about 180 days at most, so this
 * is a little under that. The pot itself counts the months.
 */
export const permissionUntil = (latestLedger: number) => latestLedger + 3_100_000;
