import type { Currency } from "@carepot/core";
import { get, NotFound, post, Refused } from "./api";
import { config } from "./config";

/**
 * The anchor: a Stellar partner with a foot in the banks. Here it is a test
 * anchor on Carepot's own server. Its Stellar side is real, its bank side is
 * pretend, and every screen that shows it says so.
 */
const tomls = new Map<string, Promise<string>>();

/** SEP-1: an anchor says where its servers are in the stellar.toml of its domain. Answers for one key at a time. */
export async function stellarToml(home: string): Promise<(key: string) => string> {
  const page = tomls.get(home) ?? fetch(`${home}/.well-known/stellar.toml`).then((r) => r.text());
  tomls.set(home, page);
  const found = await page.catch(() => "");
  return (key) => {
    const value = new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m").exec(found)?.[1];
    if (value) return value;
    // Whatever that was, it wasn't the file. The next question asks for it again.
    tomls.delete(home);
    throw new Refused("The anchor didn't answer. Try again in a minute.", 503);
  };
}
const serverAt = async (key: string) => (await stellarToml(config.homeDomain))(key);
/** Interactive withdrawals (SEP-24), for cashing out. */
export const sep24 = () => serverAt("TRANSFER_SERVER_SEP0024");
/** Payments into and out of bank accounts without the anchor's own pages (SEP-6). */
const sep6 = () => serverAt("TRANSFER_SERVER");

/** The banks the anchor can pay. */
export async function banks(): Promise<string[]> {
  const info = await get<{
    withdraw: { USDC?: { types: { bank_account: { banks: string[] } } } };
  }>(`${await sep6()}/info`);
  return info.withdraw.USDC?.types.bank_account.banks ?? [];
}

export interface BankAccount {
  /** M…: the anchor's account with this bank account's own number in it. */
  address: string;
  /** "GTBank ••4821" */
  label: string;
}

/** The address that pays one bank account. The same account always has the same address. */
export const bankAccount = async (bank: string, number: string): Promise<BankAccount> =>
  post(`${await sep6()}/withdraw`, {
    asset_code: "USDC",
    type: "bank_account",
    dest: number,
    dest_extra: bank,
  });

/** The bank account behind an address ("GTBank ••4821"), or null when the bank doesn't know it. */
export async function bankLabel(address: string): Promise<string | null> {
  const at = `${await sep6()}/bank_account?address=${encodeURIComponent(address)}`;
  return get<{ label: string }>(at).then(
    (r) => r.label,
    (e) => {
      if (e instanceof NotFound) return null;
      throw e;
    },
  );
}

export interface PayIn {
  id: string;
  how: string;
  /** What to send from the bank, in `currency`. */
  amount_in: string;
  /** What the pot gets, in USDC. */
  amount_out: string;
  instructions: Record<string, { value: string; description: string }>;
}

/** Where to send a bank transfer so that `amount` USDC reaches this deposit address (W…). */
export const startPayIn = async (account: string, amount: string, currency: Currency): Promise<PayIn> =>
  post(`${await sep6()}/deposit`, { asset_code: "USDC", account, amount, currency });

/** The pretend part: tells the test bank that the transfer has arrived. */
export const transferArrived = async (
  id: string,
): Promise<{ amount_out: string; stellar_transaction_id: string }> =>
  post(`${await sep6()}/mock/arrived`, { id });
