import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  Operation,
  rpc,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

export const TESTNET = {
  rpcUrl: process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
  horizonUrl: process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org",
  friendbot: "https://friendbot.stellar.org",
  passphrase: Networks.TESTNET,
};

/** Circle's testnet USDC on Stellar. */
export const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
export const USDC_SAC = USDC.contractId(Networks.TESTNET);
/** Circle's testnet EURC on Stellar. A family can keep its pot in euros instead. */
export const EURC = new Asset("EURC", "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO");
export const EURC_SAC = EURC.contractId(Networks.TESTNET);
/** The money a pot may hold. Anything else is refused when a pot is registered. */
export const POT_TOKENS = [USDC_SAC, EURC_SAC];
export const XLM_SAC = Asset.native().contractId(Networks.TESTNET);

export const server = new rpc.Server(TESTNET.rpcUrl);
export const horizon = new Horizon.Server(TESTNET.horizonUrl);

const PASSING =
  /queue full|retry later|try again|timeout|timed out|fetch failed|ECONNRESET|ETIMEDOUT|50[234]|429/i;

/** Runs `fn` again, waiting longer each time, when testnet has one of its passing hiccups. */
export async function retry<T>(fn: () => Promise<T>, tries = 4, waitMs = 1500): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const msg = (e as Error).message;
      if (i >= tries || !PASSING.test(msg)) throw e;
      console.error(`[stellar] ${msg.slice(0, 200)}; trying again`);
      await new Promise((r) => setTimeout(r, waitMs * i));
    }
  }
}

/** Gives a new testnet account 10,000 XLM. An account that exists already is left as it is. */
export async function friendbot(publicKey: string): Promise<void> {
  await retry(async () => {
    const r = await fetch(`${TESTNET.friendbot}/?addr=${encodeURIComponent(publicKey)}`);
    if (!r.ok && r.status !== 400) throw new Error(`friendbot ${r.status}`);
  });
}

/** Submits classic operations from `kp` through Horizon and waits. Returns the tx hash. */
export async function classic(kp: Keypair, ops: ReturnType<typeof Operation.payment>[]): Promise<string> {
  const account = await horizon.loadAccount(kp.publicKey());
  const b = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase });
  for (const op of ops) b.addOperation(op);
  const tx = b.setTimeout(60).build();
  tx.sign(kp);
  const res = await horizon.submitTransaction(tx);
  return res.hash;
}

/** Trustline for USDC, then buy `usdc` USDC with XLM on the testnet DEX. */
export async function getUsdc(kp: Keypair, usdc: string): Promise<string> {
  await classic(kp, [Operation.changeTrust({ asset: USDC })]);
  return classic(kp, [
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: "5000",
      destination: kp.publicKey(),
      destAsset: USDC,
      destAmount: usdc,
    }),
  ]);
}

/**
 * Buys test USDC on the testnet DEX with a new Friendbot account's XLM and
 * delivers it to `to`, which must already trust USDC. Returns the tx hash.
 */
export async function buyUsdcFor(to: string, usdc: string): Promise<string> {
  const kp = Keypair.random();
  await friendbot(kp.publicKey());
  return classic(kp, [
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: "9900",
      destination: to,
      destAsset: USDC,
      destAmount: usdc,
    }),
  ]);
}

export async function trustUsdc(kp: Keypair): Promise<string> {
  return classic(kp, [Operation.changeTrust({ asset: USDC })]);
}

export async function waitFor(hash: string): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  for (let i = 0; i < 60; i++) {
    const r = await retry(() => server.getTransaction(hash));
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return r;
    if (r.status === rpc.Api.GetTransactionStatus.FAILED)
      throw new Error(`tx failed ${hash} ${JSON.stringify(r.resultXdr.result)}`);
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error(`tx timeout ${hash}`);
}
