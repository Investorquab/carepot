// Testnet proof of family recovery on an OpenZeppelin smart account
// (stellar-accounts v0.8.0): two siblings' recovery keys add a new key for
// Mama after she loses her phone; one sibling alone can't.
//   pnpm --filter @carepot/web e2e:recovery-rules
import { Keypair, Operation, rpc, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import { createCallContractContext, createDelegatedSigner } from "smart-account-kit";
import { Client as Account } from "smart-account-kit-bindings";
import { accountEntry, entryAccount, signAsHelper } from "../src/lib/recoveryAuth";

const RPC = "https://soroban-testnet.stellar.org";
const PASS = "Test SDF Network ; September 2015";
const ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const server = new rpc.Server(RPC);
const log = (...a: unknown[]) => console.log("[recovery]", ...a);

const fund = async (kp: Keypair) => {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok && r.status !== 400) throw new Error(`friendbot ${r.status}`);
};

async function sendAsAccount(
  source: Keypair,
  account: string,
  func: xdr.HostFunction,
  ruleId: number,
  keys: Keypair[],
) {
  const draft = new TransactionBuilder(await server.getAccount(source.publicKey()), {
    fee: "1000000",
    networkPassphrase: PASS,
  })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(draft);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate: ${sim.error}`);
  const expiration = (await server.getLatestLedger()).sequence + 600;
  const auth: xdr.SorobanAuthorizationEntry[] = [];
  for (const entry of sim.result?.auth ?? []) {
    if (entryAccount(entry) !== account) {
      auth.push(entry);
      continue;
    }
    const filled = accountEntry(
      entry,
      expiration,
      ruleId,
      keys.map((k) => k.publicKey()),
    );
    auth.push(filled);
    for (const k of keys) auth.push(signAsHelper(PASS, filled, expiration, ruleId, k));
  }
  const tx = new TransactionBuilder(await server.getAccount(source.publicKey()), {
    fee: "1000000",
    networkPassphrase: PASS,
  })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(120)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(source);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error("send refused");
  for (let i = 0; i < 30; i++) {
    const t = await server.getTransaction(sent.hash);
    if (t.status === "SUCCESS") return sent.hash;
    if (t.status === "FAILED") throw new Error(`failed ${sent.hash}`);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("timeout");
}

// biome-ignore lint/suspicious/noExplicitAny: binding result
const funcOf = async (p: Promise<any>): Promise<xdr.HostFunction> => (await p).built.operations[0].func;

const payer = Keypair.random();
const mamaOld = Keypair.random();
const mamaNew = Keypair.random();
const tunde = Keypair.random();
const bisi = Keypair.random();
await Promise.all([fund(payer), fund(mamaOld), fund(mamaNew), fund(tunde), fund(bisi)]);
log("funded");

const signTransaction = async (x: string) => {
  const t = TransactionBuilder.fromXDR(x, PASS);
  t.sign(payer);
  return { signedTxXdr: t.toXDR() };
};
const deployed = await Account.deploy(
  { signers: [createDelegatedSigner(mamaOld.publicKey())], policies: new Map() },
  {
    wasmHash: ACCOUNT_WASM,
    rpcUrl: RPC,
    networkPassphrase: PASS,
    publicKey: payer.publicKey(),
    signTransaction,
  },
);
const account = (await deployed.signAndSend()).result.options.contractId as string;
log("Mama's account", account);
const acct = new Account({
  contractId: account,
  rpcUrl: RPC,
  networkPassphrase: PASS,
  publicKey: payer.publicKey(),
});

const addRule = await funcOf(
  acct.add_context_rule({
    context_type: createCallContractContext(account),
    name: "Help Tunde+Bisi",
    valid_until: null,
    signers: [createDelegatedSigner(tunde.publicKey()), createDelegatedSigner(bisi.publicKey())],
    policies: new Map(),
  }),
);
log("Mama adds the recovery rule", await sendAsAccount(payer, account, addRule, 0, [mamaOld]));

const addNew = await funcOf(
  acct.add_signer({ context_rule_id: 0, signer: createDelegatedSigner(mamaNew.publicKey()) }),
);
const alone = await sendAsAccount(payer, account, addNew, 1, [tunde]).then(
  () => "accepted",
  (e: Error) => e.message.split("\n")[0] ?? "",
);
log(`Tunde alone: ${alone}`);
log("Tunde and Bisi add Mama's new key", await sendAsAccount(payer, account, addNew, 1, [tunde, bisi]));
const lostId = (await acct.get_signer_id({ signer: createDelegatedSigner(mamaOld.publicKey()) }))
  .result as number;
const removeLost = await funcOf(acct.remove_signer({ context_rule_id: 0, signer_id: lostId }));
log("Tunde and Bisi remove the lost key", await sendAsAccount(payer, account, removeLost, 1, [tunde, bisi]));

const rename = await funcOf(acct.update_context_rule_name({ context_rule_id: 1, name: "Family recovery" }));
log("Mama's new key signs alone", await sendAsAccount(payer, account, rename, 0, [mamaNew]));
// The account itself has to say no; a lost connection doesn't count as a refusal.
const refused = alone.includes("Error(Auth");
log(refused ? "all checks passed" : "FAIL: the account didn't refuse one sibling alone");
process.exit(refused ? 0 : 1);
