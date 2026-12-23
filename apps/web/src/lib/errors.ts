import { Offline, Refused } from "./api";
import { potCode } from "./money";

/**
 * Plain words for what the pot contract or the network said. Contract errors
 * arrive inside simulation messages as "Error(Contract, #24)". The numbers are
 * in contracts/pot/src/error.rs; a test checks that every one has words here.
 */
export const CONTRACT: Record<number, string> = {
  1: "A family pot needs at least three people.",
  2: "The family is full: a pot takes up to ten people.",
  3: "That person is already in the family.",
  4: "Check the limits: a month can't be less than a day.",
  5: "Check how long a day, a month and the emergency wait are.",
  6: "That many approvals can't work with this family.",
  7: "Every brother and sister needs a share of the cost.",
  8: "The family needs a parent to care for.",
  9: "That text is too long. Keep it under 140 characters.",
  20: "You're not a member of this pot.",
  21: "The person being cared for can't do this. A brother, sister or carer can.",
  22: "Enter an amount above zero.",
  23: "Pick one of the categories.",
  24: "There isn't enough in the pot for this. Ask the family to top it up.",
  25: "That bill doesn't exist.",
  26: "This bill has already been settled.",
  27: "You asked for this bill, or it pays you, so someone else in the family has to decide.",
  28: "You've already approved this bill.",
  29: "Only the person who asked can cancel this bill.",
  30: "The pot can't pay itself.",
  31: "Brothers and sisters don't spend alone, so they can't have a spending limit.",
  32: "The family already trusts this payee.",
  33: "That payee isn't on the trusted list.",
  34: "The trusted list is full. Remove someone first.",
  35: "That vote doesn't exist.",
  36: "This vote has closed.",
  37: "You've already voted on this.",
  38: "Only the brothers, sisters and carers vote on the rules.",
  39: "That change can't work with this family. Check who it's for.",
  40: "Care is logged in minutes, up to one day at a time.",
  41: "That helper key isn't valid.",
  42: "It isn't time yet. The family still has time to answer.",
  43: "Only an emergency to a payee the family trusts can pay itself.",
  44: "Emergencies that pay themselves can't use more than the reserve in a month. Ask the family to approve it.",
  45: "A monthly payment can run for one to twelve months.",
  46: "There is no monthly payment running.",
  47: "This month's payment has gone in already.",
};

const contractWords = (msg: string) => CONTRACT[Number(/Error\(Contract, #(\d+)\)/.exec(msg)?.[1])];

export function plainError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const said = contractWords(msg);
  if (said) return said;
  // Already written for people.
  if (e instanceof Offline || e instanceof Refused) return e.message;
  if (/trustline|TrustlineMissing|#13\b/i.test(msg))
    return `This person can't receive ${potCode()} yet. They need to accept ${potCode()} first.`;
  if (/NotAllowedError|cancel|abort/i.test(msg)) return "The passkey prompt was closed. Nothing was sent.";
  // Part of the app that wasn't loaded yet, and now can't be: offline, or replaced by an update.
  if (/dynamically imported module|importing a module script/i.test(msg))
    return "Part of Carepot didn't load, so nothing was sent. Load this page again; it may just have been updated.";
  // The passkey kit, signing in.
  if (/not found on-chain for credential/i.test(msg))
    return "This passkey doesn't open a Carepot account. Pick the one your account was made with, or make an account.";
  if (/birth claim|birth verification|indexer/i.test(msg))
    return "Couldn't check your account on Stellar just now. Try again in a minute.";
  if (/Failed to fetch|NetworkError|ECONN/i.test(msg))
    return "Can't reach the network right now. Check your connection and try again.";
  if (/not one exact live signer|immutable primary signer|no longer exists on wallet/i.test(msg))
    return "This passkey is no longer on the account. If the family put a new phone on it, use that phone.";
  if (/too many/i.test(msg)) return "Too many tries in a minute. Wait a moment and try again.";
  if (/balance|insufficient/i.test(msg)) return `There isn't enough ${potCode()} in your account for this.`;
  return "Something went wrong and nothing was sent. Try again.";
}
