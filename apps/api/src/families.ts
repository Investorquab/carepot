import { randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { toUnits, wAddress } from "@carepot/core";
import { type Change, Role } from "@carepot/pot-client";
import { type Keypair, nativeToScVal, Operation } from "@stellar/stellar-sdk";
import { USDC_SAC } from "./chain.js";
import type { Payers } from "./payers.js";
import { callPot, createPot } from "./pots.js";

/**
 * The demo families. Everyone who opens the demo gets a family pot of their own
 * on Stellar testnet, so nobody finds a limit already used up or a vote already
 * decided by the visitor before them. The people and the shops are the same in
 * every family; the pot, its money and its history are new.
 *
 * Making one takes about half a minute, so a few are kept ready.
 */

export const CAST = {
  tunde: { name: "Tunde", city: "London", role: Role.Sibling, weight: 3, day: "0", period: "0" },
  bisi: { name: "Bisi", city: "Houston", role: Role.Sibling, weight: 3, day: "0", period: "0" },
  kemi: { name: "Kemi", city: "Toronto", role: Role.Sibling, weight: 2, day: "0", period: "0" },
  dayo: { name: "Dayo", city: "Ibadan", role: Role.Carer, weight: 1, day: "10", period: "80" },
  mama: { name: "Mama", city: "Ibadan", role: Role.Parent, weight: 0, day: "20", period: "150" },
} as const;
export type Who = keyof typeof CAST;
export const WHO = Object.keys(CAST) as Who[];

/**
 * Who the demo family pays. The first four are bank accounts at the test
 * anchor, with made-up numbers; the family trusts them from the start. Ade has
 * his own Stellar wallet, and the family votes on him.
 */
export const SHOPS = {
  pharmacy: { name: "Oja Pharmacy", bank: "GTBank", account: "0000004821", limit: "0" },
  clinic: { name: "Ring Road Clinic", bank: "First Bank", account: "0000007730", limit: "60" },
  market: { name: "Bodija market stall", bank: "Opay", account: "0000001164", limit: "0" },
  power: { name: "Estate power vendor", bank: "Access Bank", account: "0000009052", limit: "0" },
} as const;
export const TAXI = "Ade's taxi";
export type Shop = keyof typeof SHOPS;

export interface Cast {
  people: Record<Who, Keypair>;
  /** Where each shop is paid: an address at the test anchor with the shop's own id. */
  shops: Record<Shop, string>;
  taxi: string;
}

export interface NewFamily {
  pot: string;
  fromLedger: number;
  /** What was done, with its transaction, for the evidence file. */
  steps: { what: string; hash: string }[];
}

const U = toUnits;

/** What each sibling puts in, and so what they must have before a family is made. */
export const GIFTS = { tunde: "40", bisi: "30", kemi: "20" } as const;

/**
 * Makes one demo family with a first stretch of real activity: money in by
 * three routes, a payment within Mama's limits, a bill that waits, one rule
 * change passed and one still open. Steps that don't touch each other go out
 * together.
 */
export async function makeFamily(d: {
  payers: Payers;
  cast: Cast;
  wasmHash: string;
  /** sha256 (hex) of a receipt photo for the market bill, kept by the server for the new pot. */
  receiptFor?(pot: string): string | undefined;
}): Promise<NewFamily> {
  const { payers, cast } = d;
  const steps: NewFamily["steps"] = [];
  const addr = Object.fromEntries(WHO.map((w) => [w, cast.people[w].publicKey()])) as Record<Who, string>;
  const made = await createPot(payers, d.wasmHash, {
    token: USDC_SAC,
    config: {
      name: "Adeyemi family",
      day_secs: 86_400n,
      period_secs: 2_592_000n,
      approvals_needed: 1,
      reserve: U("25"),
      // Demo only: an emergency nobody answers can pay itself after ten minutes. A family would pick hours.
      emergency_wait: 600n,
    },
    members: WHO.map((w) => ({
      addr: addr[w],
      name: CAST[w].name,
      city: CAST[w].city,
      role: CAST[w].role,
      weight: CAST[w].weight,
      day_limit: U(CAST[w].day),
      period_limit: U(CAST[w].period),
    })),
    payees: (Object.keys(SHOPS) as Shop[]).map((s) => ({
      addr: cast.shops[s],
      name: SHOPS[s].name,
      limit: U(SHOPS[s].limit),
    })),
  });
  const { pot, fromLedger } = made;
  steps.push({ what: "The family's pot is created", hash: made.hash });

  const did = async (what: string, sent: Promise<{ hash: string }>) => {
    steps.push({ what, hash: (await sent).hash });
  };
  const act = (what: string, who: Who, fn: string, args: Record<string, unknown>) =>
    did(what, callPot(payers, pot, cast.people[who], fn, args));
  const toOwnAddress = (who: Who, amount: string) =>
    did(
      `${CAST[who].name} sends ${amount} USDC to their own deposit address`,
      payers.send(
        Operation.invokeContractFunction({
          contract: USDC_SAC,
          function: "transfer",
          args: [
            nativeToScVal(addr[who], { type: "address" }),
            nativeToScVal(wAddress(pot, WHO.indexOf(who) + 1), { type: "address" }),
            nativeToScVal(U(amount), { type: "i128" }),
          ],
        }),
        [cast.people[who]],
      ),
    );
  const ask = (what: string, who: Who, change: Change) =>
    act(what, who, "propose", { by: addr[who], change });
  const vote = (who: Who, id: bigint, on: string) =>
    act(`${CAST[who].name} votes yes on ${on}`, who, "vote", { by: addr[who], id, yes: true });

  await Promise.all([
    toOwnAddress("tunde", GIFTS.tunde),
    toOwnAddress("bisi", GIFTS.bisi),
    act(`Kemi adds ${GIFTS.kemi} USDC in the app`, "kemi", "contribute", {
      from: addr.kemi,
      amount: U(GIFTS.kemi),
    }),
    act("Dayo logs a visit to Mama", "dayo", "log_care", {
      by: addr.dayo,
      kind: "visit",
      minutes: 90,
      note: "Morning visit, checked her blood pressure",
    }),
    ask("Bisi asks the family to trust Ade's taxi", "bisi", {
      tag: "TrustPayee",
      values: [cast.taxi, TAXI, 0n],
    }),
  ]);
  const receipt = d.receiptFor?.(pot);
  await Promise.all([
    act("Mama pays 6 USDC to Bodija market stall", "mama", "pay", {
      spender: addr.mama,
      to: cast.shops.market,
      amount: U("6"),
      category: "food",
      note: "Rice and beans",
      receipt: receipt ? Buffer.from(receipt, "hex") : undefined,
    }),
    vote("tunde", 1n, "Ade's taxi"),
    ask("Bisi asks to raise Mama's daily limit to 30 USDC", "bisi", {
      tag: "SetLimits",
      values: [addr.mama, U("30"), U(CAST.mama.period)],
    }),
  ]);
  await Promise.all([
    act("Dayo's bill of 15 USDC for the generator waits for the family", "dayo", "pay", {
      spender: addr.dayo,
      to: cast.shops.power,
      amount: U("15"),
      category: "bills",
      note: "Generator service",
      receipt: undefined,
    }),
    vote("kemi", 2n, "Mama's new daily limit"),
  ]);
  await vote("kemi", 1n, "Ade's taxi, and the change passes");
  return { pot, fromLedger, steps };
}

/** A family made longer ago than this goes stale: its open vote would soon run out. */
const FRESH_MS = 48 * 3_600_000;

/** Which family pots are ready, and which visitor has which. */
export class Families {
  private making = 0;
  private failures = 0;
  private notBefore = 0;

  constructor(
    private db: DatabaseSync,
    private make: () => Promise<string>,
    /** How many to keep ready, and the most to make in a day. */
    private want: { ready: number; perDay: number },
    private now: () => number = Date.now,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS demo_pots (
      pot TEXT PRIMARY KEY,
      token TEXT NOT NULL,
      made_at INTEGER NOT NULL,
      taken_at INTEGER
    );`);
  }

  private count(where: string, ...args: number[]): number {
    const r = this.db.prepare(`SELECT COUNT(*) AS n FROM demo_pots WHERE ${where}`).get(...args);
    return Number((r as { n: number }).n);
  }

  ready(): number {
    return this.count("taken_at IS NULL AND made_at > ?", this.now() - FRESH_MS);
  }

  /** How many visitors have had a family. */
  taken(): number {
    return this.count("taken_at IS NOT NULL");
  }

  /** Too many were made today; nothing new until tomorrow. */
  full(): boolean {
    return this.count("made_at > ?", this.now() - 86_400_000) >= this.want.perDay;
  }

  /** Gives a visitor the family that has waited longest, or null when none is ready. */
  take(): { pot: string; token: string } | null {
    const r = this.db
      .prepare(
        "SELECT pot, token FROM demo_pots WHERE taken_at IS NULL AND made_at > ? ORDER BY made_at LIMIT 1",
      )
      .get(this.now() - FRESH_MS) as { pot: string; token: string } | undefined;
    if (!r) return null;
    this.db.prepare("UPDATE demo_pots SET taken_at = ? WHERE pot = ?").run(this.now(), r.pot);
    return { pot: r.pot, token: r.token };
  }

  /** Is `token` the one given out with this pot? */
  holds(pot: unknown, token: unknown): boolean {
    if (typeof pot !== "string" || typeof token !== "string") return false;
    const r = this.db
      .prepare("SELECT token FROM demo_pots WHERE pot = ? AND taken_at IS NOT NULL")
      .get(pot) as { token: string } | undefined;
    const a = Buffer.from(r?.token ?? "");
    const b = Buffer.from(token);
    return !!r && a.length === b.length && timingSafeEqual(a, b);
  }

  /** Starts making what is missing, two at a time. Call it every few seconds. */
  tend(): void {
    while (
      this.making < 2 &&
      this.ready() + this.making < this.want.ready &&
      this.now() >= this.notBefore &&
      !this.full()
    ) {
      this.making++;
      void this.make()
        .then((pot) => {
          this.failures = 0;
          this.db
            .prepare("INSERT INTO demo_pots (pot, token, made_at) VALUES (?, ?, ?)")
            .run(pot, randomBytes(16).toString("base64url"), this.now());
          console.log(`[demo] family ${pot} is ready`);
        })
        .catch((e: Error) => {
          this.failures++;
          this.notBefore = this.now() + Math.min(300_000, 10_000 * 2 ** this.failures);
          console.error(`[demo] could not make a family: ${e.message.slice(0, 300)}`);
        })
        .finally(() => {
          this.making--;
        });
    }
  }
}
