import {
  Account,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { config } from "./config";

const SIM_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** A token balance read by simulation (no account or signature needed). */
export async function tokenBalance(token: string, who: string): Promise<bigint> {
  const server = new rpc.Server(config.rpcUrl);
  const tx = new TransactionBuilder(new Account(SIM_SOURCE, "0"), {
    fee: "100",
    networkPassphrase: config.passphrase,
  })
    .addOperation(new Contract(token).call("balance", nativeToScVal(who, { type: "address" })))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result) return 0n;
  return BigInt(scValToNative(sim.result.retval) as bigint);
}
