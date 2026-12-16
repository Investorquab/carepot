import { Networks } from "@stellar/stellar-sdk";

const env = import.meta.env;

export const config = {
  apiUrl: (env.VITE_API_URL as string | undefined) ?? "http://localhost:8787",
  rpcUrl: (env.VITE_RPC_URL as string | undefined) ?? "https://soroban-testnet.stellar.org",
  passphrase: Networks.TESTNET,
  accountWasmHash:
    (env.VITE_ACCOUNT_WASM_HASH as string | undefined) ??
    "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  webauthnVerifier:
    (env.VITE_WEBAUTHN_VERIFIER as string | undefined) ??
    "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
  explorer: "https://stellar.expert/explorer/testnet",
};

export const txLink = (hash: string) => `${config.explorer}/tx/${hash}`;
export const contractLink = (id: string) => `${config.explorer}/contract/${id}`;
