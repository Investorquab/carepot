import {
  Address,
  authorizeEntry,
  type Keypair,
  Operation,
  type OperationRecord,
  rpc,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { retry, server, TESTNET, waitFor } from "./chain.js";

/** The most we offer for getting into a ledger, in stroops (0.1 XLM). The network takes what it needs. */
const INCLUSION_FEE = "1000000";
/** How long a signature on a call stays good, in ledgers of about five seconds. */
const SIGNED_FOR = 60;

/** How the network says a call needed more resources than its simulation found. */
export const OUTGROWN = /resource_?limit_?exceeded/i;

type Op = xdr.Operation | ((payer: string) => xdr.Operation);

export interface Done {
  hash: string;
  ledger: number;
  /** What the contract returned. */
  value: xdr.ScVal | undefined;
}

/** The parts of an RPC server the payers use. */
export type PayerRpc = Pick<
  rpc.Server,
  "getAccount" | "simulateTransaction" | "sendTransaction" | "getLatestLedger"
>;

/**
 * Testnet accounts, funded by Friendbot, that pay the network fee themselves.
 * An account can only have one transaction on its way at a time, so each call
 * borrows an account, and several calls go out side by side.
 *
 * The app's wallets are sponsored through OZ Channels. This is for what the
 * server does on its own (making family pots), and it stands in when Channels
 * has no key set or doesn't answer.
 */
export class Payers {
  private free: Keypair[];
  private waiting: ((k: Keypair) => void)[] = [];

  constructor(
    keys: Keypair[],
    /** Makes sure the accounts have money; asked before every call, so it should remember. */
    private funded: () => Promise<void> = async () => {},
    private net: PayerRpc = server,
    private settled: (hash: string) => Promise<{ ledger: number; returnValue?: xdr.ScVal }> = waitFor,
    private passphrase = TESTNET.passphrase,
  ) {
    if (!keys.length) throw new Error("no accounts to pay fees with");
    this.free = [...keys];
  }

  private async lend<T>(fn: (payer: Keypair) => Promise<T>): Promise<T> {
    await this.funded();
    const payer = this.free.shift() ?? (await new Promise<Keypair>((r) => this.waiting.push(r)));
    try {
      return await fn(payer);
    } finally {
      const next = this.waiting.shift();
      if (next) next(payer);
      else this.free.push(payer);
    }
  }

  /**
   * Sends one operation, signed by `signers` where the contract asks for them, and
   * waits for its ledger. `op` may be a function when it has to name the payer.
   * `reads`: the ledger entries an operation is about when it can't say so itself
   * (extending how long they are kept).
   *
   * A pot can grow while a call is on its way, say because a vote passed in the
   * same ledger, and then the call needs more room than was paid for. The network
   * undoes it completely, so it is measured again and sent once more.
   */
  async send(op: Op, signers: Keypair[] = [], reads: xdr.LedgerKey[] = []): Promise<Done> {
    try {
      return await this.attempt(op, signers, reads);
    } catch (e) {
      if (!OUTGROWN.test((e as Error).message)) throw e;
      return this.attempt(op, signers, reads);
    }
  }

  private attempt(op: Op, signers: Keypair[], reads: xdr.LedgerKey[]): Promise<Done> {
    return this.lend(async (payer) => {
      const build = async (o: xdr.Operation) => {
        const b = new TransactionBuilder(await retry(() => this.net.getAccount(payer.publicKey())), {
          fee: INCLUSION_FEE,
          networkPassphrase: this.passphrase,
        }).addOperation(o);
        if (reads.length) b.setSorobanData(new SorobanDataBuilder().setReadOnly(reads).build());
        return b.setTimeout(60).build();
      };
      const simulate = async (t: Awaited<ReturnType<typeof build>>) => {
        const s = await retry(() => this.net.simulateTransaction(t));
        if (rpc.Api.isSimulationError(s)) throw new Error(s.error);
        return s;
      };
      let tx = await build(typeof op === "function" ? op(payer.publicKey()) : op);
      let sim = await simulate(tx);
      if (signers.length) {
        const until = (await retry(() => this.net.getLatestLedger())).sequence + SIGNED_FOR;
        const auth = await Promise.all(
          (sim.result?.auth ?? []).map((entry) => {
            const who = signerOf(entry);
            const kp = signers.find((k) => k.publicKey() === who);
            return kp ? authorizeEntry(entry, kp, until, this.passphrase) : entry;
          }),
        );
        const { func } = tx.operations[0] as Extract<OperationRecord, { type: "invokeHostFunction" }>;
        // Simulate again with the signatures in place, so the fee covers checking them.
        tx = await build(Operation.invokeHostFunction({ func, auth }));
        sim = await simulate(tx);
      }
      const ready = rpc.assembleTransaction(tx, sim).build();
      ready.sign(payer);
      const sent = await retry(async () => {
        const r = await this.net.sendTransaction(ready);
        if (r.status === "TRY_AGAIN_LATER") throw new Error("the network is busy, try again");
        return r;
      });
      if (sent.status === "ERROR")
        throw new Error(`the network refused the transaction (${sent.errorResult?.result.type ?? "?"})`);
      const done = await this.settled(sent.hash);
      return { hash: sent.hash, ledger: done.ledger, value: done.returnValue };
    });
  }

  /** Sends a call that its signer has already signed, such as a passkey wallet's. */
  submit(func: string, auth: string[]): Promise<Done> {
    return this.send(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.fromXDR(func, "base64"),
        auth: auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64")),
      }),
    );
  }
}

/** The plain account an authorization waits for, or null (contracts sign their own way). */
function signerOf(entry: xdr.SorobanAuthorizationEntry): string | null {
  const c = entry.credentials;
  const waitsFor =
    c.type === "sorobanCredentialsAddressV2"
      ? c.addressV2.address
      : c.type === "sorobanCredentialsAddress"
        ? c.address.address
        : null;
  const who = waitsFor && Address.fromScAddress(waitsFor).toString();
  return who?.startsWith("G") ? who : null;
}
