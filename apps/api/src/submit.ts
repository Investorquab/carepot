import type { SubmitResult } from "./app.js";
import { OUTGROWN, type Payers } from "./payers.js";

/** The one call we make on OpenZeppelin's Channels service. */
export interface Channels {
  submitSorobanTransaction(r: { func: string; auth: string[] }): Promise<{
    hash: string | null;
    status: string | null;
    transactionId: string | null;
  }>;
}

/** Channels tried the call and the network turned it down: sending it again can't help. */
const ABOUT_THE_CALL = new Set([
  "ONCHAIN_FAILED",
  "SIMULATION_FAILED",
  "SIMULATION_SIGNED_AUTH_VALIDATION_FAILED",
  "WAIT_TIMEOUT",
]);

const detailsOf = (e: unknown) => (e as { errorDetails?: { code?: string } }).errorDetails;
const codeOf = (e: unknown) => detailsOf(e)?.code;

/**
 * Sends a signed call and pays its fee: through OZ Channels, or from the
 * server's own testnet accounts when there is no Channels key, Channels can't take
 * the call, or the pot grew while it was on its way (see Payers.send). Sending a
 * call twice is safe: the network accepts each signature once.
 */
export function submitter(channels: Channels | null, payers: Payers) {
  return async (func: string, auth: string[]): Promise<SubmitResult> => {
    if (channels) {
      try {
        const r = await channels.submitSorobanTransaction({ func, auth });
        return {
          hash: r.hash ?? undefined,
          status: r.status ?? undefined,
          transactionId: r.transactionId ?? undefined,
        };
      } catch (e) {
        const outgrown = OUTGROWN.test(`${(e as Error).message} ${JSON.stringify(detailsOf(e))}`);
        if (ABOUT_THE_CALL.has(codeOf(e) ?? "") && !outgrown) throw e;
        console.error(`[channels] ${(e as Error).message.slice(0, 200)}; paying the fee ourselves`);
      }
    }
    return { hash: (await payers.submit(func, auth)).hash, status: "confirmed" };
  };
}
