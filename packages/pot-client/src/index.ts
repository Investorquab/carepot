import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  type ClientOptions as ContractClientOptions,
  type MethodOptions,
  type Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}




export const Errors = {
  1: {message:"TooFewMembers"},
  2: {message:"TooManyMembers"},
  3: {message:"DuplicateMember"},
  4: {message:"BadLimits"},
  5: {message:"BadPeriods"},
  6: {message:"BadApprovals"},
  7: {message:"BadWeight"},
  8: {message:"NoParent"},
  9: {message:"TextTooLong"},
  20: {message:"NotMember"},
  21: {message:"NotSibling"},
  22: {message:"BadAmount"},
  23: {message:"BadCategory"},
  24: {message:"InsufficientFunds"},
  25: {message:"BillNotFound"},
  26: {message:"BillNotHeld"},
  27: {message:"OwnBill"},
  28: {message:"AlreadyApproved"},
  29: {message:"NotRequester"},
  30: {message:"PayToPot"},
  31: {message:"CannotSpend"},
  32: {message:"PayeeExists"},
  33: {message:"PayeeNotFound"},
  34: {message:"TooManyPayees"},
  35: {message:"ProposalNotFound"},
  36: {message:"ProposalClosed"},
  37: {message:"AlreadyVoted"},
  38: {message:"NotVoter"},
  39: {message:"BadChange"},
  40: {message:"BadCare"},
  41: {message:"BadHelperKey"},
  /**
   * The emergency's wait isn't over, or the family turned self-paying off.
   */
  42: {message:"TooEarly"},
  /**
   * Only emergencies to a trusted payee pay themselves.
   */
  43: {message:"NotTrusted"},
  /**
   * Self-paying emergencies can't use more than the reserve in a period.
   */
  44: {message:"OverReserve"},
  45: {message:"BadMonths"},
  /**
   * This person has no monthly payment running.
   */
  46: {message:"NoMonthly"},
  /**
   * This month's payment was taken already.
   */
  47: {message:"NotDue"}
}


/**
 * Every payment out of the pot, paid at once or held.
 */
export interface Bill {
  amount: i128;
  approvals: Array<string>;
  category: string;
  created_at: u64;
  id: u64;
  note: string;
  reason: HoldReason;
  /**
 * sha256 of the receipt photo, if one was attached.
 */
receipt: Option<Buffer>;
  requester: string;
  settled_at: u64;
  status: BillStatus;
  to: string;
}

/**
 * What a family member does in the pot.
 */
export enum Role {
  Sibling = 0,
  Parent = 1,
  Carer = 2,
}


/**
 * Someone the family has agreed to pay: the pharmacy, the clinic, the landlord.
 * Payments to anyone else always wait for the family.
 */
export interface Payee {
  /**
 * A Stellar address, or an anchor's address with the id it gave one bank
 * account (a muxed address). Each id is a payee of its own.
 */
addr: string;
  /**
 * Most the pot pays this payee per period without asking, whoever pays,
 * on top of the spender's own limits (a hospital, say). 0: only the
 * spender's own limits apply. i128::MAX: no cap.
 */
limit: i128;
  name: string;
}

/**
 * A rule change the family votes on. Nobody can make one alone.
 */
export type Change = {tag: "SetLimits", values: readonly [string, i128, i128]} | {tag: "SetWeight", values: readonly [string, u32]} | {tag: "TrustPayee", values: readonly [string, string, i128]} | {tag: "RemovePayee", values: readonly [string]} | {tag: "SetPayeeLimit", values: readonly [string, i128]} | {tag: "SetEmergencyWait", values: readonly [u64]} | {tag: "SetReserve", values: readonly [i128]} | {tag: "SetApprovals", values: readonly [u32]} | {tag: "AddMember", values: readonly [MemberInput]} | {tag: "RemoveMember", values: readonly [string]};


/**
 * Set when the pot is created; changed only by a family vote.
 */
export interface Config {
  /**
 * Approvals a held bill needs from siblings other than the person who asked.
 */
approvals_needed: u32;
  /**
 * Length of a "day" for daily limits, in seconds (86400 in a real pot).
 */
day_secs: u64;
  /**
 * Seconds after which an emergency nobody answered can be paid anyway, if it is
 * to a trusted payee and fits in the reserve. 0: emergencies wait for an approval.
 */
emergency_wait: u64;
  name: string;
  /**
 * Length of a "month" for monthly limits and shares, in seconds.
 * The demo pot uses a short period, labelled as demo months in the app.
 */
period_secs: u64;
  /**
 * A floor the pot keeps for emergencies. Everyday payments that would
 * dip below it wait for the family; an approved bill may use it.
 */
reserve: i128;
}


/**
 * A sibling's recovery helper key: a plain Stellar key kept on their phone.
 * A member's own account can name pairs of these keys as able to restore it.
 */
export interface Helper {
  key: string;
  member: string;
}


/**
 * A member as stored. `mux_id` is the id of their W deposit address on this pot.
 */
export interface Member {
  addr: string;
  city: string;
  day_limit: i128;
  mux_id: u64;
  name: string;
  period_limit: i128;
  role: Role;
  weight: u32;
}


/**
 * What a member lets the pot take from their own account, once a month.
 */
export interface Monthly {
  amount: i128;
  by: string;
  /**
 * How many more times. 0: it has run its months, or was stopped.
 */
left: u32;
  /**
 * The earliest it can be taken again. A new one from the same person keeps this.
 */
next: u64;
}


/**
 * Read view of the whole pot.
 */
export interface PotInfo {
  config: Config;
  members: Array<Member>;
  next_bill_id: u64;
  next_proposal_id: u64;
  payees: Array<Payee>;
  started_at: u64;
  token: string;
}


export interface Proposal {
  by: string;
  change: Change;
  /**
 * Votes are accepted until this time.
 */
closes_at: u64;
  created_at: u64;
  id: u64;
  no: Array<string>;
  settled_at: u64;
  status: ProposalStatus;
  yes: Array<string>;
}


/**
 * What a spender can still pay alone right now.
 */
export interface Allowance {
  day: u64;
  day_left: i128;
  period: u64;
  period_left: i128;
}

export enum BillStatus {
  Held = 0,
  Paid = 1,
  Declined = 2,
  Cancelled = 3,
}

/**
 * Why a bill was held instead of paid at once.
 */
export enum HoldReason {
  None = 0,
  OverDayLimit = 1,
  OverPeriodLimit = 2,
  ToMember = 3,
  NewPayee = 4,
  UsesReserve = 5,
  Emergency = 6,
}


/**
 * What `pay` did.
 */
export interface PayOutcome {
  bill_id: u64;
  reason: HoldReason;
  status: BillStatus;
}


/**
 * One person as given at creation.
 */
export interface MemberInput {
  addr: string;
  city: string;
  /**
 * Most this person can pay alone in one day (token units). 0 = always ask.
 */
day_limit: i128;
  name: string;
  /**
 * Most this person can pay alone in one period.
 */
period_limit: i128;
  role: Role;
  /**
 * Share weight for contributions (0 for the parent). Shares are weight / sum of weights.
 */
weight: u32;
}

export enum ProposalStatus {
  Open = 0,
  Passed = 1,
  Rejected = 2,
}














export interface Client {
  /**
   * Construct and simulate a pay transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pay a bill. Within the spender's limits it pays at once; otherwise it is
   * held for the family. Payments to a member's own address are always held.
   * `to` may be muxed: an anchor's address plus the id of one bank account.
   */
  pay: ({spender, to, amount, category, note, receipt}: {spender: string, to: string, amount: i128, category: string, note: string, receipt: Option<Buffer>}, options?: MethodOptions) => Promise<AssembledTransaction<PayOutcome>>

  /**
   * Construct and simulate a bill transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  bill: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Bill>>

  /**
   * Construct and simulate a care transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Minutes of care `who` logged in `period`.
   */
  care: ({who, period}: {who: string, period: u64}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a info transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  info: (options?: MethodOptions) => Promise<AssembledTransaction<PotInfo>>

  /**
   * Construct and simulate a vote transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A sibling or carer votes. When enough agree, the change is applied at once;
   * when it can no longer get enough, it is closed.
   */
  vote: ({by, id, yes}: {by: string, id: u64, yes: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<ProposalStatus>>

  /**
   * Construct and simulate a bills transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Bills from `from_id` upward, at most `limit` (capped at 50).
   */
  bills: ({from_id, limit}: {from_id: u64, limit: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Array<Bill>>>

  /**
   * Construct and simulate a given transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * In-app contributions by `who` in `period`.
   */
  given: ({who, period}: {who: string, period: u64}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a cancel transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The person who asked withdraws a held bill.
   */
  cancel: ({by, bill_id}: {by: string, bill_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a approve transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A sibling (or the carer) approves someone else's held bill. When it has
   * enough approvals it is paid. Approved bills don't use the requester's limits.
   */
  approve: ({approver, bill_id}: {approver: string, bill_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<BillStatus>>

  /**
   * Construct and simulate a balance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  balance: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a collect transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Takes a monthly payment that is due. Anyone may call it and nobody has to sign:
   * it can only do what the giver agreed to, so a family doesn't depend on our server.
   */
  collect: ({from}: {from: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a decline transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A sibling (or the carer) declines someone else's held bill.
   */
  decline: ({by, bill_id}: {by: string, bill_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a helpers transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Every sibling's helper key, in member order.
   */
  helpers: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Helper>>>

  /**
   * Construct and simulate a monthly transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Everyone's monthly payment. One with nothing left has ended.
   */
  monthly: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Monthly>>>

  /**
   * Construct and simulate a propose transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Ask the family to change a rule. Any member may ask; siblings and carers
   * vote, and the asker's own yes counts if they vote. See `votes_needed`.
   */
  propose: ({by, change}: {by: string, change: Change}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a release transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pays an emergency that nobody answered within the family's wait, so a
   * parent in hospital isn't stuck when the siblings are asleep or offline.
   * Any member can call it. Only for a trusted payee, and only from what is left
   * of the reserve this period, which it shares with emergencies paid on one yes.
   * Until the wait is over, any sibling can still approve or decline it.
   */
  release: ({by, bill_id}: {by: string, bill_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<BillStatus>>

  /**
   * Construct and simulate a log_care transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Log care given in kind: a visit, a night, a trip, an errand. Siblings and
   * carers log their own; it shows next to money in the family's view.
   */
  log_care: ({by, kind, minutes, note}: {by: string, kind: string, minutes: u32, note: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a proposal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  proposal: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Proposal>>

  /**
   * Construct and simulate a allowance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What `who` can still pay alone today and this period.
   */
  allowance: ({who}: {who: string}, options?: MethodOptions) => Promise<AssembledTransaction<Allowance>>

  /**
   * Construct and simulate a emergency transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * An emergency (a hospital bill): held for the family like any big bill, but
   * it may use the reserve, and one yes pays it if it fits the payee's own limit
   * or what is left of the reserve this period (see `emergency_approvals`).
   */
  emergency: ({requester, to, amount, note}: {requester: string, to: string, amount: i128, note: string}, options?: MethodOptions) => Promise<AssembledTransaction<PayOutcome>>

  /**
   * Construct and simulate a proposals transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Proposals from `from_id` upward, at most `limit` (capped at 50).
   */
  proposals: ({from_id, limit}: {from_id: u64, limit: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Array<Proposal>>>

  /**
   * Construct and simulate a care_total transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  care_total: ({who}: {who: string}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a categories transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  categories: (options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a contribute transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pay into the pot from the app. Credited to `from` on chain.
   */
  contribute: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a payee_left transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What the pot can still pay `payee` this period under its own limit.
   */
  payee_left: ({payee}: {payee: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a period_now transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  period_now: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a given_total transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  given_total: ({who}: {who: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a give_monthly transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * One signature, and `by` gives `amount` every month: now, and once in each month
   * after, `months` times in all. The token lets this pot take that much from them and
   * no more, until `until_ledger`. Setting it again replaces it but keeps its day, so
   * changing the amount never makes anyone pay twice in a month.
   */
  give_monthly: ({by, amount, months, until_ledger}: {by: string, amount: i128, months: u32, until_ledger: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a stop_monthly transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Ends a monthly payment, and the token's permission with it.
   */
  stop_monthly: ({by}: {by: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a votes_needed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * How many yes votes `change` would need today: a majority, and at least as many
   * people as it takes to pay a held bill unless it only makes a rule stricter.
   */
  votes_needed: ({change}: {change: Change}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a emergency_left transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What is left of the reserve this period for emergencies paid on one yes, or
   * on none. Bigger ones need the usual approvals.
   */
  emergency_left: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a set_helper_key transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A sibling names the key on their phone that can help restore a family
   * member's account after a lost phone (or clears it with None). The pot
   * only records who vouches for which key; each member's own account decides
   * which pairs of helpers may restore it.
   */
  set_helper_key: ({by, key}: {by: string, key: Option<string>}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a emergency_approvals transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * How many approvals an emergency of `amount` to `to` would need now: one if it
   * fits the payee's own limit or what is left of the reserve, else the family's
   * usual number.
   */
  emergency_approvals: ({to, amount}: {to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {token, config, members, payees}: {token: string, config: Config, members: Array<MemberInput>, payees: Array<Payee>},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({token, config, members, payees}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAANlQYXkgYSBiaWxsLiBXaXRoaW4gdGhlIHNwZW5kZXIncyBsaW1pdHMgaXQgcGF5cyBhdCBvbmNlOyBvdGhlcndpc2UgaXQgaXMKaGVsZCBmb3IgdGhlIGZhbWlseS4gUGF5bWVudHMgdG8gYSBtZW1iZXIncyBvd24gYWRkcmVzcyBhcmUgYWx3YXlzIGhlbGQuCmB0b2AgbWF5IGJlIG11eGVkOiBhbiBhbmNob3IncyBhZGRyZXNzIHBsdXMgdGhlIGlkIG9mIG9uZSBiYW5rIGFjY291bnQuAAAAAAAAA3BheQAAAAAGAAAAAAAAAAdzcGVuZGVyAAAAABMAAAAAAAAAAnRvAAAAAAAUAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAACGNhdGVnb3J5AAAAEQAAAAAAAAAEbm90ZQAAABAAAAAAAAAAB3JlY2VpcHQAAAAD6AAAA+4AAAAgAAAAAQAAB9AAAAAKUGF5T3V0Y29tZQAA",
        "AAAAAAAAAAAAAAAEYmlsbAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAB9AAAAAEQmlsbA==",
        "AAAAAAAAAClNaW51dGVzIG9mIGNhcmUgYHdob2AgbG9nZ2VkIGluIGBwZXJpb2RgLgAAAAAAAARjYXJlAAAAAgAAAAAAAAADd2hvAAAAABMAAAAAAAAABnBlcmlvZAAAAAAABgAAAAEAAAAG",
        "AAAAAAAAAAAAAAAEaW5mbwAAAAAAAAABAAAH0AAAAAdQb3RJbmZvAA==",
        "AAAAAAAAAHtBIHNpYmxpbmcgb3IgY2FyZXIgdm90ZXMuIFdoZW4gZW5vdWdoIGFncmVlLCB0aGUgY2hhbmdlIGlzIGFwcGxpZWQgYXQgb25jZTsKd2hlbiBpdCBjYW4gbm8gbG9uZ2VyIGdldCBlbm91Z2gsIGl0IGlzIGNsb3NlZC4AAAAABHZvdGUAAAADAAAAAAAAAAJieQAAAAAAEwAAAAAAAAACaWQAAAAAAAYAAAAAAAAAA3llcwAAAAABAAAAAQAAB9AAAAAOUHJvcG9zYWxTdGF0dXMAAA==",
        "AAAAAAAAADxCaWxscyBmcm9tIGBmcm9tX2lkYCB1cHdhcmQsIGF0IG1vc3QgYGxpbWl0YCAoY2FwcGVkIGF0IDUwKS4AAAAFYmlsbHMAAAAAAAACAAAAAAAAAAdmcm9tX2lkAAAAAAYAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAH0AAAAARCaWxs",
        "AAAAAAAAACpJbi1hcHAgY29udHJpYnV0aW9ucyBieSBgd2hvYCBpbiBgcGVyaW9kYC4AAAAAAAVnaXZlbgAAAAAAAAIAAAAAAAAAA3dobwAAAAATAAAAAAAAAAZwZXJpb2QAAAAAAAYAAAABAAAACw==",
        "AAAAAAAAACtUaGUgcGVyc29uIHdobyBhc2tlZCB3aXRoZHJhd3MgYSBoZWxkIGJpbGwuAAAAAAZjYW5jZWwAAAAAAAIAAAAAAAAAAmJ5AAAAAAATAAAAAAAAAAdiaWxsX2lkAAAAAAYAAAAA",
        "AAAAAAAAAJVBIHNpYmxpbmcgKG9yIHRoZSBjYXJlcikgYXBwcm92ZXMgc29tZW9uZSBlbHNlJ3MgaGVsZCBiaWxsLiBXaGVuIGl0IGhhcwplbm91Z2ggYXBwcm92YWxzIGl0IGlzIHBhaWQuIEFwcHJvdmVkIGJpbGxzIGRvbid0IHVzZSB0aGUgcmVxdWVzdGVyJ3MgbGltaXRzLgAAAAAAAAdhcHByb3ZlAAAAAAIAAAAAAAAACGFwcHJvdmVyAAAAEwAAAAAAAAAHYmlsbF9pZAAAAAAGAAAAAQAAB9AAAAAKQmlsbFN0YXR1cwAA",
        "AAAAAAAAAAAAAAAHYmFsYW5jZQAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAKJUYWtlcyBhIG1vbnRobHkgcGF5bWVudCB0aGF0IGlzIGR1ZS4gQW55b25lIG1heSBjYWxsIGl0IGFuZCBub2JvZHkgaGFzIHRvIHNpZ246Cml0IGNhbiBvbmx5IGRvIHdoYXQgdGhlIGdpdmVyIGFncmVlZCB0bywgc28gYSBmYW1pbHkgZG9lc24ndCBkZXBlbmQgb24gb3VyIHNlcnZlci4AAAAAAAdjb2xsZWN0AAAAAAEAAAAAAAAABGZyb20AAAATAAAAAA==",
        "AAAAAAAAADtBIHNpYmxpbmcgKG9yIHRoZSBjYXJlcikgZGVjbGluZXMgc29tZW9uZSBlbHNlJ3MgaGVsZCBiaWxsLgAAAAAHZGVjbGluZQAAAAACAAAAAAAAAAJieQAAAAAAEwAAAAAAAAAHYmlsbF9pZAAAAAAGAAAAAA==",
        "AAAAAAAAACxFdmVyeSBzaWJsaW5nJ3MgaGVscGVyIGtleSwgaW4gbWVtYmVyIG9yZGVyLgAAAAdoZWxwZXJzAAAAAAAAAAABAAAD6gAAB9AAAAAGSGVscGVyAAA=",
        "AAAAAAAAADxFdmVyeW9uZSdzIG1vbnRobHkgcGF5bWVudC4gT25lIHdpdGggbm90aGluZyBsZWZ0IGhhcyBlbmRlZC4AAAAHbW9udGhseQAAAAAAAAAAAQAAA+oAAAfQAAAAB01vbnRobHkA",
        "AAAAAAAAAI9Bc2sgdGhlIGZhbWlseSB0byBjaGFuZ2UgYSBydWxlLiBBbnkgbWVtYmVyIG1heSBhc2s7IHNpYmxpbmdzIGFuZCBjYXJlcnMKdm90ZSwgYW5kIHRoZSBhc2tlcidzIG93biB5ZXMgY291bnRzIGlmIHRoZXkgdm90ZS4gU2VlIGB2b3Rlc19uZWVkZWRgLgAAAAAHcHJvcG9zZQAAAAACAAAAAAAAAAJieQAAAAAAEwAAAAAAAAAGY2hhbmdlAAAAAAfQAAAABkNoYW5nZQAAAAAAAQAAAAY=",
        "AAAAAAAAAW1QYXlzIGFuIGVtZXJnZW5jeSB0aGF0IG5vYm9keSBhbnN3ZXJlZCB3aXRoaW4gdGhlIGZhbWlseSdzIHdhaXQsIHNvIGEKcGFyZW50IGluIGhvc3BpdGFsIGlzbid0IHN0dWNrIHdoZW4gdGhlIHNpYmxpbmdzIGFyZSBhc2xlZXAgb3Igb2ZmbGluZS4KQW55IG1lbWJlciBjYW4gY2FsbCBpdC4gT25seSBmb3IgYSB0cnVzdGVkIHBheWVlLCBhbmQgb25seSBmcm9tIHdoYXQgaXMgbGVmdApvZiB0aGUgcmVzZXJ2ZSB0aGlzIHBlcmlvZCwgd2hpY2ggaXQgc2hhcmVzIHdpdGggZW1lcmdlbmNpZXMgcGFpZCBvbiBvbmUgeWVzLgpVbnRpbCB0aGUgd2FpdCBpcyBvdmVyLCBhbnkgc2libGluZyBjYW4gc3RpbGwgYXBwcm92ZSBvciBkZWNsaW5lIGl0LgAAAAAAAAdyZWxlYXNlAAAAAAIAAAAAAAAAAmJ5AAAAAAATAAAAAAAAAAdiaWxsX2lkAAAAAAYAAAABAAAH0AAAAApCaWxsU3RhdHVzAAA=",
        "AAAAAAAAAIxMb2cgY2FyZSBnaXZlbiBpbiBraW5kOiBhIHZpc2l0LCBhIG5pZ2h0LCBhIHRyaXAsIGFuIGVycmFuZC4gU2libGluZ3MgYW5kCmNhcmVycyBsb2cgdGhlaXIgb3duOyBpdCBzaG93cyBuZXh0IHRvIG1vbmV5IGluIHRoZSBmYW1pbHkncyB2aWV3LgAAAAhsb2dfY2FyZQAAAAQAAAAAAAAAAmJ5AAAAAAATAAAAAAAAAARraW5kAAAAEQAAAAAAAAAHbWludXRlcwAAAAAEAAAAAAAAAARub3RlAAAAEAAAAAA=",
        "AAAAAAAAAAAAAAAIcHJvcG9zYWwAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAfQAAAACFByb3Bvc2Fs",
        "AAAAAAAAADVXaGF0IGB3aG9gIGNhbiBzdGlsbCBwYXkgYWxvbmUgdG9kYXkgYW5kIHRoaXMgcGVyaW9kLgAAAAAAAAlhbGxvd2FuY2UAAAAAAAABAAAAAAAAAAN3aG8AAAAAEwAAAAEAAAfQAAAACUFsbG93YW5jZQAAAA==",
        "AAAAAAAAAN9BbiBlbWVyZ2VuY3kgKGEgaG9zcGl0YWwgYmlsbCk6IGhlbGQgZm9yIHRoZSBmYW1pbHkgbGlrZSBhbnkgYmlnIGJpbGwsIGJ1dAppdCBtYXkgdXNlIHRoZSByZXNlcnZlLCBhbmQgb25lIHllcyBwYXlzIGl0IGlmIGl0IGZpdHMgdGhlIHBheWVlJ3Mgb3duIGxpbWl0Cm9yIHdoYXQgaXMgbGVmdCBvZiB0aGUgcmVzZXJ2ZSB0aGlzIHBlcmlvZCAoc2VlIGBlbWVyZ2VuY3lfYXBwcm92YWxzYCkuAAAAAAllbWVyZ2VuY3kAAAAAAAAEAAAAAAAAAAlyZXF1ZXN0ZXIAAAAAAAATAAAAAAAAAAJ0bwAAAAAAFAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAARub3RlAAAAEAAAAAEAAAfQAAAAClBheU91dGNvbWUAAA==",
        "AAAAAAAAAEBQcm9wb3NhbHMgZnJvbSBgZnJvbV9pZGAgdXB3YXJkLCBhdCBtb3N0IGBsaW1pdGAgKGNhcHBlZCBhdCA1MCkuAAAACXByb3Bvc2FscwAAAAAAAAIAAAAAAAAAB2Zyb21faWQAAAAABgAAAAAAAAAFbGltaXQAAAAAAAAEAAAAAQAAA+oAAAfQAAAACFByb3Bvc2Fs",
        "AAAAAAAAAAAAAAAKY2FyZV90b3RhbAAAAAAAAQAAAAAAAAADd2hvAAAAABMAAAABAAAABg==",
        "AAAAAAAAAAAAAAAKY2F0ZWdvcmllcwAAAAAAAAAAAAEAAAPqAAAAEQ==",
        "AAAAAAAAADtQYXkgaW50byB0aGUgcG90IGZyb20gdGhlIGFwcC4gQ3JlZGl0ZWQgdG8gYGZyb21gIG9uIGNoYWluLgAAAAAKY29udHJpYnV0ZQAAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAA=",
        "AAAAAAAAAENXaGF0IHRoZSBwb3QgY2FuIHN0aWxsIHBheSBgcGF5ZWVgIHRoaXMgcGVyaW9kIHVuZGVyIGl0cyBvd24gbGltaXQuAAAAAApwYXllZV9sZWZ0AAAAAAABAAAAAAAAAAVwYXllZQAAAAAAABQAAAABAAAACw==",
        "AAAAAAAAAAAAAAAKcGVyaW9kX25vdwAAAAAAAAAAAAEAAAAG",
        "AAAAAAAAAAAAAAALZ2l2ZW5fdG90YWwAAAAAAQAAAAAAAAADd2hvAAAAABMAAAABAAAACw==",
        "AAAAAAAAATFPbmUgc2lnbmF0dXJlLCBhbmQgYGJ5YCBnaXZlcyBgYW1vdW50YCBldmVyeSBtb250aDogbm93LCBhbmQgb25jZSBpbiBlYWNoIG1vbnRoCmFmdGVyLCBgbW9udGhzYCB0aW1lcyBpbiBhbGwuIFRoZSB0b2tlbiBsZXRzIHRoaXMgcG90IHRha2UgdGhhdCBtdWNoIGZyb20gdGhlbSBhbmQKbm8gbW9yZSwgdW50aWwgYHVudGlsX2xlZGdlcmAuIFNldHRpbmcgaXQgYWdhaW4gcmVwbGFjZXMgaXQgYnV0IGtlZXBzIGl0cyBkYXksIHNvCmNoYW5naW5nIHRoZSBhbW91bnQgbmV2ZXIgbWFrZXMgYW55b25lIHBheSB0d2ljZSBpbiBhIG1vbnRoLgAAAAAAAAxnaXZlX21vbnRobHkAAAAEAAAAAAAAAAJieQAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAZtb250aHMAAAAAAAQAAAAAAAAADHVudGlsX2xlZGdlcgAAAAQAAAAA",
        "AAAAAAAAADtFbmRzIGEgbW9udGhseSBwYXltZW50LCBhbmQgdGhlIHRva2VuJ3MgcGVybWlzc2lvbiB3aXRoIGl0LgAAAAAMc3RvcF9tb250aGx5AAAAAQAAAAAAAAACYnkAAAAAABMAAAAA",
        "AAAAAAAAAJpIb3cgbWFueSB5ZXMgdm90ZXMgYGNoYW5nZWAgd291bGQgbmVlZCB0b2RheTogYSBtYWpvcml0eSwgYW5kIGF0IGxlYXN0IGFzIG1hbnkKcGVvcGxlIGFzIGl0IHRha2VzIHRvIHBheSBhIGhlbGQgYmlsbCB1bmxlc3MgaXQgb25seSBtYWtlcyBhIHJ1bGUgc3RyaWN0ZXIuAAAAAAAMdm90ZXNfbmVlZGVkAAAAAQAAAAAAAAAGY2hhbmdlAAAAAAfQAAAABkNoYW5nZQAAAAAAAQAAAAQ=",
        "AAAAAAAAAJFDcmVhdGUgdGhlIHBvdC4gTWVtYmVycyBnZXQgVyBkZXBvc2l0IGlkcyAxLCAyLCAzLi4uIGluIHRoZSBvcmRlciBnaXZlbi4KYHBheWVlc2AgYXJlIHRoZSBwZW9wbGUgdGhlIGZhbWlseSBhbHJlYWR5IHRydXN0cyAocGhhcm1hY3ksIGNsaW5pYy4uLikuAAAAAAAADV9fY29uc3RydWN0b3IAAAAAAAAEAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABmNvbmZpZwAAAAAH0AAAAAZDb25maWcAAAAAAAAAAAAHbWVtYmVycwAAAAPqAAAH0AAAAAtNZW1iZXJJbnB1dAAAAAAAAAAABnBheWVlcwAAAAAD6gAAB9AAAAAFUGF5ZWUAAAAAAAAA",
        "AAAAAAAAAHpXaGF0IGlzIGxlZnQgb2YgdGhlIHJlc2VydmUgdGhpcyBwZXJpb2QgZm9yIGVtZXJnZW5jaWVzIHBhaWQgb24gb25lIHllcywgb3IKb24gbm9uZS4gQmlnZ2VyIG9uZXMgbmVlZCB0aGUgdXN1YWwgYXBwcm92YWxzLgAAAAAADmVtZXJnZW5jeV9sZWZ0AAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAPxBIHNpYmxpbmcgbmFtZXMgdGhlIGtleSBvbiB0aGVpciBwaG9uZSB0aGF0IGNhbiBoZWxwIHJlc3RvcmUgYSBmYW1pbHkKbWVtYmVyJ3MgYWNjb3VudCBhZnRlciBhIGxvc3QgcGhvbmUgKG9yIGNsZWFycyBpdCB3aXRoIE5vbmUpLiBUaGUgcG90Cm9ubHkgcmVjb3JkcyB3aG8gdm91Y2hlcyBmb3Igd2hpY2gga2V5OyBlYWNoIG1lbWJlcidzIG93biBhY2NvdW50IGRlY2lkZXMKd2hpY2ggcGFpcnMgb2YgaGVscGVycyBtYXkgcmVzdG9yZSBpdC4AAAAOc2V0X2hlbHBlcl9rZXkAAAAAAAIAAAAAAAAAAmJ5AAAAAAATAAAAAAAAAANrZXkAAAAD6AAAABMAAAAA",
        "AAAAAAAAAKhIb3cgbWFueSBhcHByb3ZhbHMgYW4gZW1lcmdlbmN5IG9mIGBhbW91bnRgIHRvIGB0b2Agd291bGQgbmVlZCBub3c6IG9uZSBpZiBpdApmaXRzIHRoZSBwYXllZSdzIG93biBsaW1pdCBvciB3aGF0IGlzIGxlZnQgb2YgdGhlIHJlc2VydmUsIGVsc2UgdGhlIGZhbWlseSdzCnVzdWFsIG51bWJlci4AAAATZW1lcmdlbmN5X2FwcHJvdmFscwAAAAACAAAAAAAAAAJ0bwAAAAAAFAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAAAQ=",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAJQAAAAAAAAANVG9vRmV3TWVtYmVycwAAAAAAAAEAAAAAAAAADlRvb01hbnlNZW1iZXJzAAAAAAACAAAAAAAAAA9EdXBsaWNhdGVNZW1iZXIAAAAAAwAAAAAAAAAJQmFkTGltaXRzAAAAAAAABAAAAAAAAAAKQmFkUGVyaW9kcwAAAAAABQAAAAAAAAAMQmFkQXBwcm92YWxzAAAABgAAAAAAAAAJQmFkV2VpZ2h0AAAAAAAABwAAAAAAAAAITm9QYXJlbnQAAAAIAAAAAAAAAAtUZXh0VG9vTG9uZwAAAAAJAAAAAAAAAAlOb3RNZW1iZXIAAAAAAAAUAAAAAAAAAApOb3RTaWJsaW5nAAAAAAAVAAAAAAAAAAlCYWRBbW91bnQAAAAAAAAWAAAAAAAAAAtCYWRDYXRlZ29yeQAAAAAXAAAAAAAAABFJbnN1ZmZpY2llbnRGdW5kcwAAAAAAABgAAAAAAAAADEJpbGxOb3RGb3VuZAAAABkAAAAAAAAAC0JpbGxOb3RIZWxkAAAAABoAAAAAAAAAB093bkJpbGwAAAAAGwAAAAAAAAAPQWxyZWFkeUFwcHJvdmVkAAAAABwAAAAAAAAADE5vdFJlcXVlc3RlcgAAAB0AAAAAAAAACFBheVRvUG90AAAAHgAAAAAAAAALQ2Fubm90U3BlbmQAAAAAHwAAAAAAAAALUGF5ZWVFeGlzdHMAAAAAIAAAAAAAAAANUGF5ZWVOb3RGb3VuZAAAAAAAACEAAAAAAAAADVRvb01hbnlQYXllZXMAAAAAAAAiAAAAAAAAABBQcm9wb3NhbE5vdEZvdW5kAAAAIwAAAAAAAAAOUHJvcG9zYWxDbG9zZWQAAAAAACQAAAAAAAAADEFscmVhZHlWb3RlZAAAACUAAAAAAAAACE5vdFZvdGVyAAAAJgAAAAAAAAAJQmFkQ2hhbmdlAAAAAAAAJwAAAAAAAAAHQmFkQ2FyZQAAAAAoAAAAAAAAAAxCYWRIZWxwZXJLZXkAAAApAAAARlRoZSBlbWVyZ2VuY3kncyB3YWl0IGlzbid0IG92ZXIsIG9yIHRoZSBmYW1pbHkgdHVybmVkIHNlbGYtcGF5aW5nIG9mZi4AAAAAAAhUb29FYXJseQAAACoAAAAzT25seSBlbWVyZ2VuY2llcyB0byBhIHRydXN0ZWQgcGF5ZWUgcGF5IHRoZW1zZWx2ZXMuAAAAAApOb3RUcnVzdGVkAAAAAAArAAAARFNlbGYtcGF5aW5nIGVtZXJnZW5jaWVzIGNhbid0IHVzZSBtb3JlIHRoYW4gdGhlIHJlc2VydmUgaW4gYSBwZXJpb2QuAAAAC092ZXJSZXNlcnZlAAAAACwAAAAAAAAACUJhZE1vbnRocwAAAAAAAC0AAAArVGhpcyBwZXJzb24gaGFzIG5vIG1vbnRobHkgcGF5bWVudCBydW5uaW5nLgAAAAAJTm9Nb250aGx5AAAAAAAALgAAACdUaGlzIG1vbnRoJ3MgcGF5bWVudCB3YXMgdGFrZW4gYWxyZWFkeS4AAAAABk5vdER1ZQAAAAAALw==",
        "AAAAAQAAADNFdmVyeSBwYXltZW50IG91dCBvZiB0aGUgcG90LCBwYWlkIGF0IG9uY2Ugb3IgaGVsZC4AAAAAAAAAAARCaWxsAAAADAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAlhcHByb3ZhbHMAAAAAAAPqAAAAEwAAAAAAAAAIY2F0ZWdvcnkAAAARAAAAAAAAAApjcmVhdGVkX2F0AAAAAAAGAAAAAAAAAAJpZAAAAAAABgAAAAAAAAAEbm90ZQAAABAAAAAAAAAABnJlYXNvbgAAAAAH0AAAAApIb2xkUmVhc29uAAAAAAAxc2hhMjU2IG9mIHRoZSByZWNlaXB0IHBob3RvLCBpZiBvbmUgd2FzIGF0dGFjaGVkLgAAAAAAAAdyZWNlaXB0AAAAA+gAAAPuAAAAIAAAAAAAAAAJcmVxdWVzdGVyAAAAAAAAEwAAAAAAAAAKc2V0dGxlZF9hdAAAAAAABgAAAAAAAAAGc3RhdHVzAAAAAAfQAAAACkJpbGxTdGF0dXMAAAAAAAAAAAACdG8AAAAAABQ=",
        "AAAAAwAAACVXaGF0IGEgZmFtaWx5IG1lbWJlciBkb2VzIGluIHRoZSBwb3QuAAAAAAAAAAAAAARSb2xlAAAAAwAAADpQYXlzIGludG8gdGhlIHBvdCBhbmQgYXBwcm92ZXMgaGVsZCBiaWxscy4gVXN1YWxseSBhYnJvYWQuAAAAAAAHU2libGluZwAAAAAAAAAAMFRoZSBwYXJlbnQgdGhlIHBvdCBpcyBmb3IuIFNwZW5kcyB3aXRoaW4gbGltaXRzLgAAAAZQYXJlbnQAAAAAAAEAAACHQSBzaWJsaW5nIGF0IGhvbWUgd2hvIHBheXMgZGF5LXRvLWRheSBiaWxscy4gU3BlbmRzIHdpdGhpbiBsaW1pdHMsCmNhbm5vdCBhcHByb3ZlIHRoZWlyIG93biBiaWxscywgYW5kIGFwcHJvdmVzIG90aGVycycgbGlrZSBhIHNpYmxpbmcuAAAAAAVDYXJlcgAAAAAAAAI=",
        "AAAAAQAAAIFTb21lb25lIHRoZSBmYW1pbHkgaGFzIGFncmVlZCB0byBwYXk6IHRoZSBwaGFybWFjeSwgdGhlIGNsaW5pYywgdGhlIGxhbmRsb3JkLgpQYXltZW50cyB0byBhbnlvbmUgZWxzZSBhbHdheXMgd2FpdCBmb3IgdGhlIGZhbWlseS4AAAAAAAAAAAAABVBheWVlAAAAAAAAAwAAAIBBIFN0ZWxsYXIgYWRkcmVzcywgb3IgYW4gYW5jaG9yJ3MgYWRkcmVzcyB3aXRoIHRoZSBpZCBpdCBnYXZlIG9uZSBiYW5rCmFjY291bnQgKGEgbXV4ZWQgYWRkcmVzcykuIEVhY2ggaWQgaXMgYSBwYXllZSBvZiBpdHMgb3duLgAAAARhZGRyAAAAFAAAALZNb3N0IHRoZSBwb3QgcGF5cyB0aGlzIHBheWVlIHBlciBwZXJpb2Qgd2l0aG91dCBhc2tpbmcsIHdob2V2ZXIgcGF5cywKb24gdG9wIG9mIHRoZSBzcGVuZGVyJ3Mgb3duIGxpbWl0cyAoYSBob3NwaXRhbCwgc2F5KS4gMDogb25seSB0aGUKc3BlbmRlcidzIG93biBsaW1pdHMgYXBwbHkuIGkxMjg6Ok1BWDogbm8gY2FwLgAAAAAABWxpbWl0AAAAAAAACwAAAAAAAAAEbmFtZQAAABA=",
        "AAAAAgAAAD1BIHJ1bGUgY2hhbmdlIHRoZSBmYW1pbHkgdm90ZXMgb24uIE5vYm9keSBjYW4gbWFrZSBvbmUgYWxvbmUuAAAAAAAAAAAAAAZDaGFuZ2UAAAAAAAoAAAABAAAAJUEgc3BlbmRlcidzIGRhaWx5IGFuZCBtb250aGx5IGxpbWl0cy4AAAAAAAAJU2V0TGltaXRzAAAAAAAAAwAAABMAAAALAAAACwAAAAEAAAAgQSBzaWJsaW5nJ3MgYWdyZWVkIHNoYXJlIHdlaWdodC4AAAAJU2V0V2VpZ2h0AAAAAAAAAgAAABMAAAAEAAAAAQAAAEBUcnVzdCBhIHBheWVlLCB3aXRoIGl0cyBvd24gbGltaXQgcGVyIHBlcmlvZCAoc2VlIFBheWVlOjpsaW1pdCkuAAAAClRydXN0UGF5ZWUAAAAAAAMAAAAUAAAAEAAAAAsAAAABAAAAAAAAAAtSZW1vdmVQYXllZQAAAAABAAAAFAAAAAEAAAAAAAAADVNldFBheWVlTGltaXQAAAAAAAACAAAAFAAAAAsAAAABAAAARFNlY29uZHMgYmVmb3JlIGFuIHVuYW5zd2VyZWQgZW1lcmdlbmN5IHBheXMgaXRzZWxmICgwIHR1cm5zIGl0IG9mZikuAAAAEFNldEVtZXJnZW5jeVdhaXQAAAABAAAABgAAAAEAAAAAAAAAClNldFJlc2VydmUAAAAAAAEAAAALAAAAAQAAAAAAAAAMU2V0QXBwcm92YWxzAAAAAQAAAAQAAAABAAAAAAAAAAlBZGRNZW1iZXIAAAAAAAABAAAH0AAAAAtNZW1iZXJJbnB1dAAAAAABAAAAAAAAAAxSZW1vdmVNZW1iZXIAAAABAAAAEw==",
        "AAAAAQAAADtTZXQgd2hlbiB0aGUgcG90IGlzIGNyZWF0ZWQ7IGNoYW5nZWQgb25seSBieSBhIGZhbWlseSB2b3RlLgAAAAAAAAAABkNvbmZpZwAAAAAABgAAAEpBcHByb3ZhbHMgYSBoZWxkIGJpbGwgbmVlZHMgZnJvbSBzaWJsaW5ncyBvdGhlciB0aGFuIHRoZSBwZXJzb24gd2hvIGFza2VkLgAAAAAAEGFwcHJvdmFsc19uZWVkZWQAAAAEAAAARUxlbmd0aCBvZiBhICJkYXkiIGZvciBkYWlseSBsaW1pdHMsIGluIHNlY29uZHMgKDg2NDAwIGluIGEgcmVhbCBwb3QpLgAAAAAAAAhkYXlfc2VjcwAAAAYAAACeU2Vjb25kcyBhZnRlciB3aGljaCBhbiBlbWVyZ2VuY3kgbm9ib2R5IGFuc3dlcmVkIGNhbiBiZSBwYWlkIGFueXdheSwgaWYgaXQgaXMKdG8gYSB0cnVzdGVkIHBheWVlIGFuZCBmaXRzIGluIHRoZSByZXNlcnZlLiAwOiBlbWVyZ2VuY2llcyB3YWl0IGZvciBhbiBhcHByb3ZhbC4AAAAAAA5lbWVyZ2VuY3lfd2FpdAAAAAAABgAAAAAAAAAEbmFtZQAAABAAAACETGVuZ3RoIG9mIGEgIm1vbnRoIiBmb3IgbW9udGhseSBsaW1pdHMgYW5kIHNoYXJlcywgaW4gc2Vjb25kcy4KVGhlIGRlbW8gcG90IHVzZXMgYSBzaG9ydCBwZXJpb2QsIGxhYmVsbGVkIGFzIGRlbW8gbW9udGhzIGluIHRoZSBhcHAuAAAAC3BlcmlvZF9zZWNzAAAAAAYAAACCQSBmbG9vciB0aGUgcG90IGtlZXBzIGZvciBlbWVyZ2VuY2llcy4gRXZlcnlkYXkgcGF5bWVudHMgdGhhdCB3b3VsZApkaXAgYmVsb3cgaXQgd2FpdCBmb3IgdGhlIGZhbWlseTsgYW4gYXBwcm92ZWQgYmlsbCBtYXkgdXNlIGl0LgAAAAAAB3Jlc2VydmUAAAAACw==",
        "AAAAAQAAAJRBIHNpYmxpbmcncyByZWNvdmVyeSBoZWxwZXIga2V5OiBhIHBsYWluIFN0ZWxsYXIga2V5IGtlcHQgb24gdGhlaXIgcGhvbmUuCkEgbWVtYmVyJ3Mgb3duIGFjY291bnQgY2FuIG5hbWUgcGFpcnMgb2YgdGhlc2Uga2V5cyBhcyBhYmxlIHRvIHJlc3RvcmUgaXQuAAAAAAAAAAZIZWxwZXIAAAAAAAIAAAAAAAAAA2tleQAAAAATAAAAAAAAAAZtZW1iZXIAAAAAABM=",
        "AAAAAQAAAE5BIG1lbWJlciBhcyBzdG9yZWQuIGBtdXhfaWRgIGlzIHRoZSBpZCBvZiB0aGVpciBXIGRlcG9zaXQgYWRkcmVzcyBvbiB0aGlzIHBvdC4AAAAAAAAAAAAGTWVtYmVyAAAAAAAIAAAAAAAAAARhZGRyAAAAEwAAAAAAAAAEY2l0eQAAABAAAAAAAAAACWRheV9saW1pdAAAAAAAAAsAAAAAAAAABm11eF9pZAAAAAAABgAAAAAAAAAEbmFtZQAAABAAAAAAAAAADHBlcmlvZF9saW1pdAAAAAsAAAAAAAAABHJvbGUAAAfQAAAABFJvbGUAAAAAAAAABndlaWdodAAAAAAABA==",
        "AAAAAQAAAEVXaGF0IGEgbWVtYmVyIGxldHMgdGhlIHBvdCB0YWtlIGZyb20gdGhlaXIgb3duIGFjY291bnQsIG9uY2UgYSBtb250aC4AAAAAAAAAAAAAB01vbnRobHkAAAAABAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAJieQAAAAAAEwAAAD5Ib3cgbWFueSBtb3JlIHRpbWVzLiAwOiBpdCBoYXMgcnVuIGl0cyBtb250aHMsIG9yIHdhcyBzdG9wcGVkLgAAAAAABGxlZnQAAAAEAAAATlRoZSBlYXJsaWVzdCBpdCBjYW4gYmUgdGFrZW4gYWdhaW4uIEEgbmV3IG9uZSBmcm9tIHRoZSBzYW1lIHBlcnNvbiBrZWVwcyB0aGlzLgAAAAAABG5leHQAAAAG",
        "AAAAAQAAABtSZWFkIHZpZXcgb2YgdGhlIHdob2xlIHBvdC4AAAAAAAAAAAdQb3RJbmZvAAAAAAcAAAAAAAAABmNvbmZpZwAAAAAH0AAAAAZDb25maWcAAAAAAAAAAAAHbWVtYmVycwAAAAPqAAAH0AAAAAZNZW1iZXIAAAAAAAAAAAAMbmV4dF9iaWxsX2lkAAAABgAAAAAAAAAQbmV4dF9wcm9wb3NhbF9pZAAAAAYAAAAAAAAABnBheWVlcwAAAAAD6gAAB9AAAAAFUGF5ZWUAAAAAAAAAAAAACnN0YXJ0ZWRfYXQAAAAAAAYAAAAAAAAABXRva2VuAAAAAAAAEw==",
        "AAAAAQAAAAAAAAAAAAAACFByb3Bvc2FsAAAACQAAAAAAAAACYnkAAAAAABMAAAAAAAAABmNoYW5nZQAAAAAH0AAAAAZDaGFuZ2UAAAAAACNWb3RlcyBhcmUgYWNjZXB0ZWQgdW50aWwgdGhpcyB0aW1lLgAAAAAJY2xvc2VzX2F0AAAAAAAABgAAAAAAAAAKY3JlYXRlZF9hdAAAAAAABgAAAAAAAAACaWQAAAAAAAYAAAAAAAAAAm5vAAAAAAPqAAAAEwAAAAAAAAAKc2V0dGxlZF9hdAAAAAAABgAAAAAAAAAGc3RhdHVzAAAAAAfQAAAADlByb3Bvc2FsU3RhdHVzAAAAAAAAAAAAA3llcwAAAAPqAAAAEw==",
        "AAAAAQAAAC1XaGF0IGEgc3BlbmRlciBjYW4gc3RpbGwgcGF5IGFsb25lIHJpZ2h0IG5vdy4AAAAAAAAAAAAACUFsbG93YW5jZQAAAAAAAAQAAAAAAAAAA2RheQAAAAAGAAAAAAAAAAhkYXlfbGVmdAAAAAsAAAAAAAAABnBlcmlvZAAAAAAABgAAAAAAAAALcGVyaW9kX2xlZnQAAAAACw==",
        "AAAAAwAAAAAAAAAAAAAACkJpbGxTdGF0dXMAAAAAAAQAAAAWV2FpdGluZyBmb3IgYXBwcm92YWxzLgAAAAAABEhlbGQAAAAAAAAAF01vbmV5IGhhcyBsZWZ0IHRoZSBwb3QuAAAAAARQYWlkAAAAAQAAABZBIHNpYmxpbmcgZGVjbGluZWQgaXQuAAAAAAAIRGVjbGluZWQAAAACAAAAIVRoZSBwZXJzb24gd2hvIGFza2VkIHdpdGhkcmV3IGl0LgAAAAAAAAlDYW5jZWxsZWQAAAAAAAAD",
        "AAAAAwAAACxXaHkgYSBiaWxsIHdhcyBoZWxkIGluc3RlYWQgb2YgcGFpZCBhdCBvbmNlLgAAAAAAAAAKSG9sZFJlYXNvbgAAAAAABwAAAAAAAAAETm9uZQAAAAAAAAAAAAAADE92ZXJEYXlMaW1pdAAAAAEAAAAAAAAAD092ZXJQZXJpb2RMaW1pdAAAAAACAAAAOlBheW1lbnRzIHRvIGEgbWVtYmVyJ3Mgb3duIGFkZHJlc3MgYWx3YXlzIG5lZWQgdGhlIGZhbWlseS4AAAAAAAhUb01lbWJlcgAAAAMAAABJUGF5bWVudHMgdG8gc29tZW9uZSB0aGUgZmFtaWx5IGhhc24ndCB0cnVzdGVkIHlldCBhbHdheXMgbmVlZCB0aGUgZmFtaWx5LgAAAAAAAAhOZXdQYXllZQAAAAQAAAAzUGF5aW5nIGl0IG5vdyB3b3VsZCBkaXAgaW50byB0aGUgZW1lcmdlbmN5IHJlc2VydmUuAAAAAAtVc2VzUmVzZXJ2ZQAAAAAFAAAARUFuIGVtZXJnZW5jeTogaXQgbWF5IHVzZSB0aGUgcmVzZXJ2ZSwgYW5kIG9uZSBhcHByb3ZhbCBjYW4gYmUgZW5vdWdoLgAAAAAAAAlFbWVyZ2VuY3kAAAAAAAAG",
        "AAAAAQAAAA9XaGF0IGBwYXlgIGRpZC4AAAAAAAAAAApQYXlPdXRjb21lAAAAAAADAAAAAAAAAAdiaWxsX2lkAAAAAAYAAAAAAAAABnJlYXNvbgAAAAAH0AAAAApIb2xkUmVhc29uAAAAAAAAAAAABnN0YXR1cwAAAAAH0AAAAApCaWxsU3RhdHVzAAA=",
        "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" ]),
      options
    )
  }
  public readonly fromJSON = {
    pay: this.txFromJSON<PayOutcome>,
        bill: this.txFromJSON<Bill>,
        care: this.txFromJSON<u64>,
        info: this.txFromJSON<PotInfo>,
        vote: this.txFromJSON<ProposalStatus>,
        bills: this.txFromJSON<Array<Bill>>,
        given: this.txFromJSON<i128>,
        cancel: this.txFromJSON<null>,
        approve: this.txFromJSON<BillStatus>,
        balance: this.txFromJSON<i128>,
        collect: this.txFromJSON<null>,
        decline: this.txFromJSON<null>,
        helpers: this.txFromJSON<Array<Helper>>,
        monthly: this.txFromJSON<Array<Monthly>>,
        propose: this.txFromJSON<u64>,
        release: this.txFromJSON<BillStatus>,
        log_care: this.txFromJSON<null>,
        proposal: this.txFromJSON<Proposal>,
        allowance: this.txFromJSON<Allowance>,
        emergency: this.txFromJSON<PayOutcome>,
        proposals: this.txFromJSON<Array<Proposal>>,
        care_total: this.txFromJSON<u64>,
        categories: this.txFromJSON<Array<string>>,
        contribute: this.txFromJSON<null>,
        payee_left: this.txFromJSON<i128>,
        period_now: this.txFromJSON<u64>,
        given_total: this.txFromJSON<i128>,
        give_monthly: this.txFromJSON<null>,
        stop_monthly: this.txFromJSON<null>,
        votes_needed: this.txFromJSON<u32>,
        emergency_left: this.txFromJSON<i128>,
        set_helper_key: this.txFromJSON<null>,
        emergency_approvals: this.txFromJSON<u32>
  }
}