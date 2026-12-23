import type { DatabaseSync } from "node:sqlite";
import { Address, hash, Networks, StrKey, xdr } from "@stellar/stellar-sdk";

/**
 * Which account a passkey opens, and the transaction that made that account.
 *
 * A phone can have someone's passkey and never have seen their account: their
 * passkeys synced to a second phone, or they cleared the browser. To sign in,
 * the wallet kit then wants to know where the account was made. This server
 * sent that transaction, so it can tell, and nobody has to ask a third party.
 * All of it is read from Stellar, never taken from a request, and the phone
 * checks it on Stellar once more.
 */

export interface Birth {
  birthWasmHash: string;
  creationTransactionHash: string;
  creationLedger: number;
  birthConstructorArgsHash: string;
}

/** An account and the passkey it was made for (base64url: the credential id, and its public key). */
export interface NewAccount {
  account: string;
  passkey: string;
  key: string;
  wasm: string;
  args: string;
}

export interface Opens {
  account: string;
  key: string;
  /** True for the passkey the account was made with, false for one added after a lost phone. */
  first: boolean;
  birth: Birth;
}

/** The wallet kit's shared deployer. An account's address follows from it and the passkey's id. */
const DEPLOYER = "GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N";

const base64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

function addressMadeFrom(contractIdPreimage: xdr.ContractIdPreimage): string {
  const networkId = hash(Buffer.from(Networks.TESTNET));
  const preimage = new xdr.HashIdPreimageContractId({ networkId, contractIdPreimage });
  return StrKey.encodeContract(hash(xdr.HashIdPreimage.envelopeTypeContractId(preimage).toXDR()));
}

/** The address of the account this passkey makes for itself, whether or not it did. */
export const ownAccountOf = (passkey: string): string =>
  addressMadeFrom(
    xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({
        address: Address.fromString(DEPLOYER).toScAddress(),
        salt: hash(Buffer.from(passkey, "base64url")),
      }),
    ),
  );

/** What a signer keeps: a 65-byte P-256 key, then the passkey's id. */
const splitKey = (b: Uint8Array) =>
  b.length > 65 && b[0] === 4
    ? { key: base64url(b.subarray(0, 65)), passkey: base64url(b.subarray(65)) }
    : null;

/** The account a call makes, if it makes one for a passkey. */
export function accountMadeBy(f: xdr.HostFunction): NewAccount | null {
  if (f.type !== "hostFunctionTypeCreateContractV2") return null;
  const { contractIdPreimage, constructorArgs, executable } = f.createContractV2;
  if (executable.type !== "contractExecutableWasm") return null;
  const signers = constructorArgs[0]?.type === "scvVec" ? (constructorArgs[0].vec ?? []) : [];
  const key = signers[0]?.type === "scvVec" ? signers[0].vec?.[2] : undefined;
  const of = signers.length === 1 && key?.type === "scvBytes" ? splitKey(key.bytes.toBytes()) : null;
  return (
    of && {
      ...of,
      account: addressMadeFrom(contractIdPreimage),
      wasm: hex(executable.wasmHash.toBytes()),
      args: hex(hash(xdr.ScVal.scvVec(constructorArgs).toXDR())),
    }
  );
}

export interface Network {
  /** What a transaction that went through asked for, and in which ledger. */
  hostCall(tx: string): Promise<{ ledger: number; func: xdr.HostFunction } | null>;
  /** Is there a contract at this address? */
  exists(address: string): Promise<boolean>;
}

/** New accounts are read this many at a time, newest first. */
const AT_ONCE = 20;

export class Births {
  private reading: Promise<void> | null = null;

  constructor(
    private db: DatabaseSync,
    private net: Network,
    private accountWasm: string,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS passkeys (
      passkey TEXT PRIMARY KEY,
      key TEXT NOT NULL,
      account TEXT NOT NULL,
      tx TEXT,
      birth TEXT
    );
    CREATE INDEX IF NOT EXISTS passkeys_account ON passkeys (account);`);
  }

  /** Reads the account a transaction made, and keeps it. Null when it made none of ours. */
  async read(tx: string): Promise<string | null> {
    const call = await this.net.hostCall(tx);
    const made = call && accountMadeBy(call.func);
    if (!made || made.wasm !== this.accountWasm) return null;
    const birth: Birth = {
      birthWasmHash: made.wasm,
      creationTransactionHash: tx,
      creationLedger: call.ledger,
      birthConstructorArgsHash: made.args,
    };
    this.db
      .prepare("INSERT OR REPLACE INTO passkeys (passkey, key, account, tx, birth) VALUES (?, ?, ?, ?, ?)")
      .run(made.passkey, made.key, made.account, tx, JSON.stringify(birth));
    return made.account;
  }

  /** Reads the accounts this server made and hasn't read yet. */
  catchUp(): Promise<void> {
    this.reading ??= this.readNew().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async readNew(): Promise<void> {
    const rows = this.db
      .prepare(
        `SELECT hash FROM relayed WHERE kind = 'create-wallet' AND ok = 1 AND hash IS NOT NULL
         AND hash NOT IN (SELECT tx FROM passkeys WHERE tx IS NOT NULL) ORDER BY id DESC LIMIT ?`,
      )
      .all(AT_ONCE) as { hash: string }[];
    await Promise.all(rows.map((r) => this.read(r.hash)));
  }

  /** Where an account was made, if this server knows. */
  birth(account: string): Birth | null {
    const r = this.db
      .prepare("SELECT birth FROM passkeys WHERE account = ? AND birth IS NOT NULL")
      .get(account) as { birth: string } | undefined;
    return r ? (JSON.parse(r.birth) as Birth) : null;
  }

  /** The account a passkey opens. */
  opens(passkey: string): Opens | null {
    const r = this.db.prepare("SELECT account, key, birth FROM passkeys WHERE passkey = ?").get(passkey) as
      | { account: string; key: string; birth: string | null }
      | undefined;
    const birth = r && this.birth(r.account);
    return birth ? { account: r.account, key: r.key, first: r.birth !== null, birth } : null;
  }

  /**
   * A passkey that was added to an account after a lost phone opens it from now
   * on. A passkey with an account of its own keeps opening that one: otherwise
   * anybody could "recover" their account with someone else's passkey, whose key
   * is public, and that person's next sign-in would land in the wrong account.
   */
  async alsoOpens(signer: Uint8Array, account: string): Promise<void> {
    const of = splitKey(signer);
    if (!of || (await this.net.exists(ownAccountOf(of.passkey)))) return;
    this.db
      .prepare("INSERT OR IGNORE INTO passkeys (passkey, key, account) VALUES (?, ?, ?)")
      .run(of.passkey, of.key, account);
  }
}
