import {
  Account,
  Address,
  type FeeBumpTransaction,
  Keypair,
  nativeToScVal,
  Operation,
  type OperationRecord,
  type rpc,
  SorobanDataBuilder,
  type Transaction,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { USDC_SAC } from "../src/chain.js";
import { type PayerRpc, Payers } from "../src/payers.js";
import { type Channels, submitter } from "../src/submit.js";

const transfer = Operation.invokeContractFunction({
  contract: USDC_SAC,
  function: "transfer",
  args: [nativeToScVal(1n, { type: "i128" })],
});
const tick = (ms = 1) => new Promise((r) => setTimeout(r, ms));

/** What the network answers when a call needs these people's word. */
const needs = (...who: string[]) =>
  who.map(
    (addr) =>
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
          new xdr.SorobanAddressCredentials({
            address: new Address(addr).toScAddress(),
            nonce: 7n,
            signatureExpirationLedger: 0,
            signature: xdr.ScVal.scvVoid(),
          }),
        ),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
            new xdr.InvokeContractArgs({
              contractAddress: new Address(USDC_SAC).toScAddress(),
              functionName: "transfer",
              args: [],
            }),
          ),
          subInvocations: [],
        }),
      }),
  );

function network(over: { auth?: xdr.SorobanAuthorizationEntry[]; simError?: () => string | null } = {}) {
  const sent: Transaction[] = [];
  const busy = new Map<string, number>();
  const seen = { together: 0, onOneAccount: 0, simulated: 0 };
  const net = {
    getAccount: async (a: string) => {
      busy.set(a, (busy.get(a) ?? 0) + 1);
      return new Account(a, "1");
    },
    getLatestLedger: async () => ({ sequence: 100 }) as rpc.Api.GetLatestLedgerResponse,
    simulateTransaction: async () => {
      seen.simulated++;
      const error = over.simError?.();
      if (error) return { _parsed: true, id: "1", latestLedger: 100, events: [], error };
      return {
        _parsed: true,
        id: "1",
        latestLedger: 100,
        events: [],
        transactionData: new SorobanDataBuilder(),
        minResourceFee: "100",
        result: { auth: over.auth ?? [], retval: xdr.ScVal.scvVoid() },
      };
    },
    sendTransaction: async (tx: Transaction | FeeBumpTransaction) => {
      sent.push(tx as Transaction);
      return { status: "PENDING", hash: `h${sent.length}`, latestLedger: 100, latestLedgerCloseTime: 0 };
    },
  } as unknown as PayerRpc;
  return { net, sent, seen };
}

const keys = (n: number) => Array.from({ length: n }, () => Keypair.random());
const quiet = async () => {};

describe("accounts that pay the fees", () => {
  it("has one transaction on its way per account, and uses all accounts side by side", async () => {
    const { net, sent } = network();
    const two = keys(2);
    let open = 0;
    let most = 0;
    const p = new Payers(two, quiet, net, async () => {
      most = Math.max(most, ++open);
      await tick(5);
      open--;
      return { ledger: 101 };
    });
    await Promise.all(Array.from({ length: 5 }, () => p.send(transfer)));
    expect(most).toBe(2);
    expect(sent).toHaveLength(5);
    expect(new Set(sent.map((t) => t.source)).size).toBe(2);
  });

  it("signs for the people whose keys it was given, and leaves everyone else's part alone", async () => {
    const [tunde, stranger] = keys(2) as [Keypair, Keypair];
    const { net, sent, seen } = network({ auth: needs(tunde.publicKey(), stranger.publicKey()) });
    const p = new Payers(keys(1), quiet, net, async () => ({ ledger: 101 }));
    await p.send(transfer, [tunde]);
    const op = sent[0]?.operations[0] as Extract<OperationRecord, { type: "invokeHostFunction" }>;
    const signed = (op.auth ?? []).map((a) => {
      const c = a.credentials;
      return c.type === "sorobanCredentialsAddressV2" ? c.addressV2.signature.type : c.type;
    });
    expect(signed).toEqual(["scvVec", "scvVoid"]);
    expect(seen.simulated).toBe(2); // once to learn who must sign, once to price checking it
  });

  it("measures a call again and sends it once more when the pot grew in the meantime", async () => {
    const { net, sent } = network();
    let tries = 0;
    const p = new Payers(keys(1), quiet, net, async () => {
      if (++tries === 1) throw new Error('tx failed h1 {"invoke_host_function":"resource_limit_exceeded"}');
      return { ledger: 102 };
    });
    expect(await p.send(transfer)).toMatchObject({ hash: "h2", ledger: 102 });
    expect(sent).toHaveLength(2);
  });

  it("doesn't repeat a call the network undid for any other reason", async () => {
    const { net, sent } = network();
    const p = new Payers(keys(1), quiet, net, async () => {
      throw new Error('tx failed h1 {"invoke_host_function":"trapped"}');
    });
    await expect(p.send(transfer)).rejects.toThrow("trapped");
    expect(sent).toHaveLength(1);
  });

  it("passes on the contract's refusal, and the account is free again afterwards", async () => {
    let error: string | null = "HostError: Error(Contract, #24)";
    const { net, sent } = network({ simError: () => error });
    const p = new Payers(keys(1), quiet, net, async () => ({ ledger: 101 }));
    await expect(p.send(transfer)).rejects.toThrow("#24");
    expect(sent).toHaveLength(0);
    error = null;
    await expect(p.send(transfer)).resolves.toMatchObject({ ledger: 101 });
  });
});

describe("who pays for a signed call", () => {
  const call = () => ({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(USDC_SAC).toScAddress(),
        functionName: "transfer",
        args: [],
      }),
    ).toXDR("base64"),
    auth: [] as string[],
  });
  const failing = (code: string, message = "failed"): Channels => ({
    submitSorobanTransaction: async () => {
      throw Object.assign(new Error(message), { errorDetails: { code } });
    },
  });
  const ours = () => {
    const { net, sent } = network();
    return { payers: new Payers(keys(1), quiet, net, async () => ({ ledger: 101 })), sent };
  };

  it("asks OpenZeppelin Channels first", async () => {
    const { payers, sent } = ours();
    const { func, auth } = call();
    const channels: Channels = {
      submitSorobanTransaction: async () => ({ hash: "cc", status: "confirmed", transactionId: "t" }),
    };
    expect(await submitter(channels, payers)(func, auth)).toMatchObject({ hash: "cc", transactionId: "t" });
    expect(sent).toHaveLength(0);
  });

  it("pays from its own accounts with no Channels key, or when Channels can't take the call", async () => {
    const { payers, sent } = ours();
    const { func, auth } = call();
    expect(await submitter(null, payers)(func, auth)).toMatchObject({ hash: "h1", status: "confirmed" });
    expect(await submitter(failing("POOL_CAPACITY"), payers)(func, auth)).toMatchObject({ hash: "h2" });
    expect(sent).toHaveLength(2);
  });

  it("doesn't send a call again that the network turned down", async () => {
    const { payers, sent } = ours();
    const { func, auth } = call();
    await expect(submitter(failing("SIMULATION_FAILED", "#24"), payers)(func, auth)).rejects.toThrow("#24");
    await expect(submitter(failing("ONCHAIN_FAILED", "trapped"), payers)(func, auth)).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });

  it("sends it again when the pot had only outgrown what was paid for", async () => {
    const { payers, sent } = ours();
    const { func, auth } = call();
    const outgrown = failing("ONCHAIN_FAILED", "invokeHostFunctionResourceLimitExceeded");
    expect(await submitter(outgrown, payers)(func, auth)).toMatchObject({ hash: "h1" });
    expect(sent).toHaveLength(1);
  });
});
