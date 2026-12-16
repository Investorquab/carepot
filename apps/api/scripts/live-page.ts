// Browser half of the live pot test: Mama's passkey wallet (virtual authenticator).
import { Client } from "@carepot/pot-client";
import { MemoryStorage, SmartAccountKit } from "smart-account-kit";

interface Cfg {
  rpcUrl: string;
  passphrase: string;
  relayerUrl: string;
  simSource: string;
  accountWasmHash: string;
  webauthnVerifier: string;
}
let kit: SmartAccountKit;
let wallet = "";
let cfg: Cfg;

declare global {
  interface Window {
    createMama: (c: Cfg) => Promise<string>;
    payAsMama: (pot: string, to: string, amount: string, note: string) => Promise<unknown>;
  }
}

window.createMama = async (c) => {
  cfg = c;
  kit = new SmartAccountKit({
    rpcUrl: c.rpcUrl,
    networkPassphrase: c.passphrase,
    accountWasmHash: c.accountWasmHash,
    webauthnVerifierAddress: c.webauthnVerifier,
    relayerUrl: c.relayerUrl,
    storage: new MemoryStorage(),
    rpId: "localhost",
    rpName: "Carepot",
  });
  const created = await kit.createWallet("Carepot", "Mama Adeyemi", { autoSubmit: true });
  wallet = created.contractId;
  return wallet;
};

window.payAsMama = async (pot, to, amount, note) => {
  const client = new Client({
    contractId: pot,
    rpcUrl: cfg.rpcUrl,
    networkPassphrase: cfg.passphrase,
    publicKey: cfg.simSource,
  });
  const tx = await client.pay({
    spender: wallet,
    to,
    amount: BigInt(amount),
    category: "medicine",
    note,
    receipt: undefined,
  });
  const res = await kit.signAndSubmit(tx);
  return JSON.parse(
    JSON.stringify({ ...res, simulated: tx.result }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
};
