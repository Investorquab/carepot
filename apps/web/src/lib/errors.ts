import { potCode } from "./money";

/**
 * Plain words for what the pot contract or the network said. Contract errors
 * arrive inside simulation messages as "Error(Contract, #24)".
 */
const CONTRACT: Record<number, string> = {
  20: "You're not a member of this pot.",
  21: "Only a brother or sister can approve bills.",
  22: "Enter an amount above zero.",
  23: "Pick one of the categories.",
  24: "There isn't enough in the pot for this. Ask the family to top it up.",
  25: "That bill doesn't exist.",
  26: "This bill has already been settled.",
  27: "You can't approve your own bill. Another sibling has to.",
  28: "You've already approved this bill.",
  29: "Only the person who asked can cancel this bill.",
  30: "The pot can't pay itself.",
  31: "Your role can't spend from the pot.",
  32: "The family already trusts this payee.",
  33: "That payee isn't on the trusted list.",
  34: "The trusted list is full. Remove someone first.",
  35: "That vote doesn't exist.",
  36: "This vote has closed.",
  37: "You've already voted on this.",
  38: "Only the brothers, sisters and carers vote on the rules.",
  39: "That change can't work with this family. Check the numbers.",
  40: "Care is logged in minutes, up to one day at a time.",
  41: "That helper key isn't valid.",
  42: "It isn't time yet. The family still has time to answer.",
  43: "Only an emergency to a payee the family trusts can pay itself.",
  44: "Emergencies that pay themselves can't use more than the reserve this month. Ask the family to approve it.",
  9: "That note is too long. Keep it under 140 characters.",
};

export function plainError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const code = /Error\(Contract, #(\d+)\)/.exec(msg)?.[1];
  if (code && CONTRACT[Number(code)]) return CONTRACT[Number(code)] as string;
  if (/trustline|TrustlineMissing|#13\b/i.test(msg))
    return `This person can't receive ${potCode()} yet. They need to accept ${potCode()} first.`;
  if (/NotAllowedError|cancel|abort/i.test(msg)) return "The passkey prompt was closed. Nothing was sent.";
  if (/Failed to fetch|NetworkError|ECONN/i.test(msg))
    return "Can't reach the network right now. Check your connection and try again.";
  if (/not one exact live signer|immutable primary signer|no longer exists on wallet/i.test(msg))
    return "This passkey is no longer on the account. If the family put a new phone on it, use that phone.";
  if (/too many/i.test(msg)) return "Too many tries in a minute. Wait a moment and try again.";
  if (/balance|insufficient/i.test(msg)) return `There isn't enough ${potCode()} in your account for this.`;
  return "Something went wrong and nothing was sent. Try again.";
}
