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
  31: {message:"CannotSpend"}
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
 * Fixed when the pot is created.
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
  name: string;
  /**
 * Length of a "month" for monthly limits and shares, in seconds.
 * The demo pot uses a short period, labelled as demo months in the app.
 */
period_secs: u64;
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
 * Read view of the whole pot.
 */
export interface PotInfo {
  config: Config;
  members: Array<Member>;
  next_bill_id: u64;
  started_at: u64;
  token: string;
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







export interface Client {
  /**
   * Construct and simulate a pay transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pay a bill. Within the spender's limits it pays at once; otherwise it is
   * held for the family. Payments to a member's own address are always held.
   */
  pay: ({spender, to, amount, category, note, receipt}: {spender: string, to: string, amount: i128, category: string, note: string, receipt: Option<Buffer>}, options?: MethodOptions) => Promise<AssembledTransaction<PayOutcome>>

  /**
   * Construct and simulate a bill transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  bill: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Bill>>

  /**
   * Construct and simulate a info transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  info: (options?: MethodOptions) => Promise<AssembledTransaction<PotInfo>>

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
   * Construct and simulate a decline transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A sibling (or the carer) declines someone else's held bill.
   */
  decline: ({by, bill_id}: {by: string, bill_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a allowance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What `who` can still pay alone today and this period.
   */
  allowance: ({who}: {who: string}, options?: MethodOptions) => Promise<AssembledTransaction<Allowance>>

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
   * Construct and simulate a period_now transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  period_now: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a given_total transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  given_total: ({who}: {who: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {token, config, members}: {token: string, config: Config, members: Array<MemberInput>},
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
    return ContractClient.deploy({token, config, members}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAJFQYXkgYSBiaWxsLiBXaXRoaW4gdGhlIHNwZW5kZXIncyBsaW1pdHMgaXQgcGF5cyBhdCBvbmNlOyBvdGhlcndpc2UgaXQgaXMKaGVsZCBmb3IgdGhlIGZhbWlseS4gUGF5bWVudHMgdG8gYSBtZW1iZXIncyBvd24gYWRkcmVzcyBhcmUgYWx3YXlzIGhlbGQuAAAAAAAAA3BheQAAAAAGAAAAAAAAAAdzcGVuZGVyAAAAABMAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAACGNhdGVnb3J5AAAAEQAAAAAAAAAEbm90ZQAAABAAAAAAAAAAB3JlY2VpcHQAAAAD6AAAA+4AAAAgAAAAAQAAB9AAAAAKUGF5T3V0Y29tZQAA",
        "AAAAAAAAAAAAAAAEYmlsbAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAB9AAAAAEQmlsbA==",
        "AAAAAAAAAAAAAAAEaW5mbwAAAAAAAAABAAAH0AAAAAdQb3RJbmZvAA==",
        "AAAAAAAAADxCaWxscyBmcm9tIGBmcm9tX2lkYCB1cHdhcmQsIGF0IG1vc3QgYGxpbWl0YCAoY2FwcGVkIGF0IDUwKS4AAAAFYmlsbHMAAAAAAAACAAAAAAAAAAdmcm9tX2lkAAAAAAYAAAAAAAAABWxpbWl0AAAAAAAABAAAAAEAAAPqAAAH0AAAAARCaWxs",
        "AAAAAAAAACpJbi1hcHAgY29udHJpYnV0aW9ucyBieSBgd2hvYCBpbiBgcGVyaW9kYC4AAAAAAAVnaXZlbgAAAAAAAAIAAAAAAAAAA3dobwAAAAATAAAAAAAAAAZwZXJpb2QAAAAAAAYAAAABAAAACw==",
        "AAAAAAAAACtUaGUgcGVyc29uIHdobyBhc2tlZCB3aXRoZHJhd3MgYSBoZWxkIGJpbGwuAAAAAAZjYW5jZWwAAAAAAAIAAAAAAAAAAmJ5AAAAAAATAAAAAAAAAAdiaWxsX2lkAAAAAAYAAAAA",
        "AAAAAAAAAJVBIHNpYmxpbmcgKG9yIHRoZSBjYXJlcikgYXBwcm92ZXMgc29tZW9uZSBlbHNlJ3MgaGVsZCBiaWxsLiBXaGVuIGl0IGhhcwplbm91Z2ggYXBwcm92YWxzIGl0IGlzIHBhaWQuIEFwcHJvdmVkIGJpbGxzIGRvbid0IHVzZSB0aGUgcmVxdWVzdGVyJ3MgbGltaXRzLgAAAAAAAAdhcHByb3ZlAAAAAAIAAAAAAAAACGFwcHJvdmVyAAAAEwAAAAAAAAAHYmlsbF9pZAAAAAAGAAAAAQAAB9AAAAAKQmlsbFN0YXR1cwAA",
        "AAAAAAAAAAAAAAAHYmFsYW5jZQAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAADtBIHNpYmxpbmcgKG9yIHRoZSBjYXJlcikgZGVjbGluZXMgc29tZW9uZSBlbHNlJ3MgaGVsZCBiaWxsLgAAAAAHZGVjbGluZQAAAAACAAAAAAAAAAJieQAAAAAAEwAAAAAAAAAHYmlsbF9pZAAAAAAGAAAAAA==",
        "AAAAAAAAADVXaGF0IGB3aG9gIGNhbiBzdGlsbCBwYXkgYWxvbmUgdG9kYXkgYW5kIHRoaXMgcGVyaW9kLgAAAAAAAAlhbGxvd2FuY2UAAAAAAAABAAAAAAAAAAN3aG8AAAAAEwAAAAEAAAfQAAAACUFsbG93YW5jZQAAAA==",
        "AAAAAAAAAAAAAAAKY2F0ZWdvcmllcwAAAAAAAAAAAAEAAAPqAAAAEQ==",
        "AAAAAAAAADtQYXkgaW50byB0aGUgcG90IGZyb20gdGhlIGFwcC4gQ3JlZGl0ZWQgdG8gYGZyb21gIG9uIGNoYWluLgAAAAAKY29udHJpYnV0ZQAAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAA=",
        "AAAAAAAAAAAAAAAKcGVyaW9kX25vdwAAAAAAAAAAAAEAAAAG",
        "AAAAAAAAAAAAAAALZ2l2ZW5fdG90YWwAAAAAAQAAAAAAAAADd2hvAAAAABMAAAABAAAACw==",
        "AAAAAAAAAEhDcmVhdGUgdGhlIHBvdC4gTWVtYmVycyBnZXQgVyBkZXBvc2l0IGlkcyAxLCAyLCAzLi4uIGluIHRoZSBvcmRlciBnaXZlbi4AAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGY29uZmlnAAAAAAfQAAAABkNvbmZpZwAAAAAAAAAAAAdtZW1iZXJzAAAAA+oAAAfQAAAAC01lbWJlcklucHV0AAAAAAA=",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAFQAAAAAAAAANVG9vRmV3TWVtYmVycwAAAAAAAAEAAAAAAAAADlRvb01hbnlNZW1iZXJzAAAAAAACAAAAAAAAAA9EdXBsaWNhdGVNZW1iZXIAAAAAAwAAAAAAAAAJQmFkTGltaXRzAAAAAAAABAAAAAAAAAAKQmFkUGVyaW9kcwAAAAAABQAAAAAAAAAMQmFkQXBwcm92YWxzAAAABgAAAAAAAAAJQmFkV2VpZ2h0AAAAAAAABwAAAAAAAAAITm9QYXJlbnQAAAAIAAAAAAAAAAtUZXh0VG9vTG9uZwAAAAAJAAAAAAAAAAlOb3RNZW1iZXIAAAAAAAAUAAAAAAAAAApOb3RTaWJsaW5nAAAAAAAVAAAAAAAAAAlCYWRBbW91bnQAAAAAAAAWAAAAAAAAAAtCYWRDYXRlZ29yeQAAAAAXAAAAAAAAABFJbnN1ZmZpY2llbnRGdW5kcwAAAAAAABgAAAAAAAAADEJpbGxOb3RGb3VuZAAAABkAAAAAAAAAC0JpbGxOb3RIZWxkAAAAABoAAAAAAAAAB093bkJpbGwAAAAAGwAAAAAAAAAPQWxyZWFkeUFwcHJvdmVkAAAAABwAAAAAAAAADE5vdFJlcXVlc3RlcgAAAB0AAAAAAAAACFBheVRvUG90AAAAHgAAAAAAAAALQ2Fubm90U3BlbmQAAAAAHw==",
        "AAAAAQAAADNFdmVyeSBwYXltZW50IG91dCBvZiB0aGUgcG90LCBwYWlkIGF0IG9uY2Ugb3IgaGVsZC4AAAAAAAAAAARCaWxsAAAADAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAlhcHByb3ZhbHMAAAAAAAPqAAAAEwAAAAAAAAAIY2F0ZWdvcnkAAAARAAAAAAAAAApjcmVhdGVkX2F0AAAAAAAGAAAAAAAAAAJpZAAAAAAABgAAAAAAAAAEbm90ZQAAABAAAAAAAAAABnJlYXNvbgAAAAAH0AAAAApIb2xkUmVhc29uAAAAAAAxc2hhMjU2IG9mIHRoZSByZWNlaXB0IHBob3RvLCBpZiBvbmUgd2FzIGF0dGFjaGVkLgAAAAAAAAdyZWNlaXB0AAAAA+gAAAPuAAAAIAAAAAAAAAAJcmVxdWVzdGVyAAAAAAAAEwAAAAAAAAAKc2V0dGxlZF9hdAAAAAAABgAAAAAAAAAGc3RhdHVzAAAAAAfQAAAACkJpbGxTdGF0dXMAAAAAAAAAAAACdG8AAAAAABM=",
        "AAAAAwAAACVXaGF0IGEgZmFtaWx5IG1lbWJlciBkb2VzIGluIHRoZSBwb3QuAAAAAAAAAAAAAARSb2xlAAAAAwAAADpQYXlzIGludG8gdGhlIHBvdCBhbmQgYXBwcm92ZXMgaGVsZCBiaWxscy4gVXN1YWxseSBhYnJvYWQuAAAAAAAHU2libGluZwAAAAAAAAAAMFRoZSBwYXJlbnQgdGhlIHBvdCBpcyBmb3IuIFNwZW5kcyB3aXRoaW4gbGltaXRzLgAAAAZQYXJlbnQAAAAAAAEAAACHQSBzaWJsaW5nIGF0IGhvbWUgd2hvIHBheXMgZGF5LXRvLWRheSBiaWxscy4gU3BlbmRzIHdpdGhpbiBsaW1pdHMsCmNhbm5vdCBhcHByb3ZlIHRoZWlyIG93biBiaWxscywgYW5kIGFwcHJvdmVzIG90aGVycycgbGlrZSBhIHNpYmxpbmcuAAAAAAVDYXJlcgAAAAAAAAI=",
        "AAAAAQAAAB5GaXhlZCB3aGVuIHRoZSBwb3QgaXMgY3JlYXRlZC4AAAAAAAAAAAAGQ29uZmlnAAAAAAAEAAAASkFwcHJvdmFscyBhIGhlbGQgYmlsbCBuZWVkcyBmcm9tIHNpYmxpbmdzIG90aGVyIHRoYW4gdGhlIHBlcnNvbiB3aG8gYXNrZWQuAAAAAAAQYXBwcm92YWxzX25lZWRlZAAAAAQAAABFTGVuZ3RoIG9mIGEgImRheSIgZm9yIGRhaWx5IGxpbWl0cywgaW4gc2Vjb25kcyAoODY0MDAgaW4gYSByZWFsIHBvdCkuAAAAAAAACGRheV9zZWNzAAAABgAAAAAAAAAEbmFtZQAAABAAAACETGVuZ3RoIG9mIGEgIm1vbnRoIiBmb3IgbW9udGhseSBsaW1pdHMgYW5kIHNoYXJlcywgaW4gc2Vjb25kcy4KVGhlIGRlbW8gcG90IHVzZXMgYSBzaG9ydCBwZXJpb2QsIGxhYmVsbGVkIGFzIGRlbW8gbW9udGhzIGluIHRoZSBhcHAuAAAAC3BlcmlvZF9zZWNzAAAAAAY=",
        "AAAAAQAAAE5BIG1lbWJlciBhcyBzdG9yZWQuIGBtdXhfaWRgIGlzIHRoZSBpZCBvZiB0aGVpciBXIGRlcG9zaXQgYWRkcmVzcyBvbiB0aGlzIHBvdC4AAAAAAAAAAAAGTWVtYmVyAAAAAAAIAAAAAAAAAARhZGRyAAAAEwAAAAAAAAAEY2l0eQAAABAAAAAAAAAACWRheV9saW1pdAAAAAAAAAsAAAAAAAAABm11eF9pZAAAAAAABgAAAAAAAAAEbmFtZQAAABAAAAAAAAAADHBlcmlvZF9saW1pdAAAAAsAAAAAAAAABHJvbGUAAAfQAAAABFJvbGUAAAAAAAAABndlaWdodAAAAAAABA==",
        "AAAAAQAAABtSZWFkIHZpZXcgb2YgdGhlIHdob2xlIHBvdC4AAAAAAAAAAAdQb3RJbmZvAAAAAAUAAAAAAAAABmNvbmZpZwAAAAAH0AAAAAZDb25maWcAAAAAAAAAAAAHbWVtYmVycwAAAAPqAAAH0AAAAAZNZW1iZXIAAAAAAAAAAAAMbmV4dF9iaWxsX2lkAAAABgAAAAAAAAAKc3RhcnRlZF9hdAAAAAAABgAAAAAAAAAFdG9rZW4AAAAAAAAT",
        "AAAAAQAAAC1XaGF0IGEgc3BlbmRlciBjYW4gc3RpbGwgcGF5IGFsb25lIHJpZ2h0IG5vdy4AAAAAAAAAAAAACUFsbG93YW5jZQAAAAAAAAQAAAAAAAAAA2RheQAAAAAGAAAAAAAAAAhkYXlfbGVmdAAAAAsAAAAAAAAABnBlcmlvZAAAAAAABgAAAAAAAAALcGVyaW9kX2xlZnQAAAAACw==",
        "AAAAAwAAAAAAAAAAAAAACkJpbGxTdGF0dXMAAAAAAAQAAAAWV2FpdGluZyBmb3IgYXBwcm92YWxzLgAAAAAABEhlbGQAAAAAAAAAF01vbmV5IGhhcyBsZWZ0IHRoZSBwb3QuAAAAAARQYWlkAAAAAQAAABZBIHNpYmxpbmcgZGVjbGluZWQgaXQuAAAAAAAIRGVjbGluZWQAAAACAAAAIVRoZSBwZXJzb24gd2hvIGFza2VkIHdpdGhkcmV3IGl0LgAAAAAAAAlDYW5jZWxsZWQAAAAAAAAD",
        "AAAAAwAAACxXaHkgYSBiaWxsIHdhcyBoZWxkIGluc3RlYWQgb2YgcGFpZCBhdCBvbmNlLgAAAAAAAAAKSG9sZFJlYXNvbgAAAAAABAAAAAAAAAAETm9uZQAAAAAAAAAAAAAADE92ZXJEYXlMaW1pdAAAAAEAAAAAAAAAD092ZXJQZXJpb2RMaW1pdAAAAAACAAAAOlBheW1lbnRzIHRvIGEgbWVtYmVyJ3Mgb3duIGFkZHJlc3MgYWx3YXlzIG5lZWQgdGhlIGZhbWlseS4AAAAAAAhUb01lbWJlcgAAAAM=",
        "AAAAAQAAAA9XaGF0IGBwYXlgIGRpZC4AAAAAAAAAAApQYXlPdXRjb21lAAAAAAADAAAAAAAAAAdiaWxsX2lkAAAAAAYAAAAAAAAABnJlYXNvbgAAAAAH0AAAAApIb2xkUmVhc29uAAAAAAAAAAAABnN0YXR1cwAAAAAH0AAAAApCaWxsU3RhdHVzAAA=",
        "AAAAAQAAACBPbmUgcGVyc29uIGFzIGdpdmVuIGF0IGNyZWF0aW9uLgAAAAAAAAALTWVtYmVySW5wdXQAAAAABwAAAAAAAAAEYWRkcgAAABMAAAAAAAAABGNpdHkAAAAQAAAASE1vc3QgdGhpcyBwZXJzb24gY2FuIHBheSBhbG9uZSBpbiBvbmUgZGF5ICh0b2tlbiB1bml0cykuIDAgPSBhbHdheXMgYXNrLgAAAAlkYXlfbGltaXQAAAAAAAALAAAAAAAAAARuYW1lAAAAEAAAAC1Nb3N0IHRoaXMgcGVyc29uIGNhbiBwYXkgYWxvbmUgaW4gb25lIHBlcmlvZC4AAAAAAAAMcGVyaW9kX2xpbWl0AAAACwAAAAAAAAAEcm9sZQAAB9AAAAAEUm9sZQAAAFZTaGFyZSB3ZWlnaHQgZm9yIGNvbnRyaWJ1dGlvbnMgKDAgZm9yIHRoZSBwYXJlbnQpLiBTaGFyZXMgYXJlIHdlaWdodCAvIHN1bSBvZiB3ZWlnaHRzLgAAAAAABndlaWdodAAAAAAABA==",
        "AAAABQAAACFBIGJpbGwgaXMgd2FpdGluZyBmb3IgdGhlIGZhbWlseS4AAAAAAAAAAAAABEhlbGQAAAABAAAABGhlbGQAAAAGAAAAAAAAAAdiaWxsX2lkAAAAAAYAAAABAAAAAAAAAAlyZXF1ZXN0ZXIAAAAAAAATAAAAAQAAAAAAAAACdG8AAAAAABMAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAAhjYXRlZ29yeQAAABEAAAAAAAAAAAAAAAZyZWFzb24AAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAABNNb25leSBsZWZ0IHRoZSBwb3QuAAAAAAAAAAAEUGFpZAAAAAEAAAAEcGFpZAAAAAYAAAAAAAAAB2JpbGxfaWQAAAAABgAAAAEAAAAAAAAACXJlcXVlc3RlcgAAAAAAABMAAAABAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAAAAAACGNhdGVnb3J5AAAAEQAAAAAAAAAAAAAACGFwcHJvdmVkAAAAAQAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACEFwcHJvdmVkAAAAAQAAAAhhcHByb3ZlZAAAAAMAAAAAAAAAB2JpbGxfaWQAAAAABgAAAAEAAAAAAAAAAmJ5AAAAAAATAAAAAQAAAAAAAAAJYXBwcm92YWxzAAAAAAAABAAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACERlY2xpbmVkAAAAAQAAAAhkZWNsaW5lZAAAAAIAAAAAAAAAB2JpbGxfaWQAAAAABgAAAAEAAAAAAAAAAmJ5AAAAAAATAAAAAQAAAAI=",
        "AAAABQAAAAAAAAAAAAAACUNhbmNlbGxlZAAAAAAAAAEAAAAJY2FuY2VsbGVkAAAAAAAAAgAAAAAAAAAHYmlsbF9pZAAAAAAGAAAAAQAAAAAAAAACYnkAAAAAABMAAAABAAAAAg==",
        "AAAABQAAAIlBIG1lbWJlciBwYWlkIGludG8gdGhlIHBvdCB0aHJvdWdoIHRoZSBhcHAgKGNyZWRpdGVkIG9uIGNoYWluKS4KRGVwb3NpdHMgdG8gYSBtZW1iZXIncyBXIGFkZHJlc3MgYXBwZWFyIGFzIHRva2VuIHRyYW5zZmVyIGV2ZW50cyBpbnN0ZWFkLgAAAAAAAAAAAAALQ29udHJpYnV0ZWQAAAAAAQAAAAtjb250cmlidXRlZAAAAAADAAAAAAAAAARmcm9tAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAAAAAABnBlcmlvZAAAAAAABgAAAAAAAAAC" ]),
      options
    )
  }
  public readonly fromJSON = {
    pay: this.txFromJSON<PayOutcome>,
        bill: this.txFromJSON<Bill>,
        info: this.txFromJSON<PotInfo>,
        bills: this.txFromJSON<Array<Bill>>,
        given: this.txFromJSON<i128>,
        cancel: this.txFromJSON<null>,
        approve: this.txFromJSON<BillStatus>,
        balance: this.txFromJSON<i128>,
        decline: this.txFromJSON<null>,
        allowance: this.txFromJSON<Allowance>,
        categories: this.txFromJSON<Array<string>>,
        contribute: this.txFromJSON<null>,
        period_now: this.txFromJSON<u64>,
        given_total: this.txFromJSON<i128>
  }
}