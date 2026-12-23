import { whyOf } from "./chain.js";
import type { PotRecord } from "./db.js";

export type Monthly = NonNullable<PotRecord["monthly"]>[number];

/** How long to leave a payment alone after it couldn't be taken. */
const AGAIN_MS = 10 * 60_000;
/** The pot's answer when this month's money has been taken already (see error.rs). */
const TAKEN = /Contract, #47\)/;
/** The token's answer when the giver no longer lets the pot take the money. */
const NOT_ALLOWED = /Contract, #9\)/;

/**
 * Takes the monthly payments that are due. The pot lets anyone do that, because it
 * can only do what the giver signed for. So this server holds no key of theirs and
 * isn't trusted with anything: it is only the one that remembers.
 */
export class Collector {
  private notBefore = new Map<string, number>();
  private told = new Set<string>();

  constructor(
    private d: {
      pots(): PotRecord[];
      /** What an account holds of a pot's money. */
      holds(token: string, who: string): Promise<bigint>;
      collect(pot: string, from: string): Promise<unknown>;
      /** Reads a pot again, once its record is out of date. */
      refresh(pot: string): Promise<unknown>;
      /**
       * Tells the giver that this month's money couldn't go in: their account has only
       * `has`, or (null) the token no longer lets the pot take it.
       */
      missed(pot: PotRecord, m: Monthly, has: bigint | null): Promise<unknown>;
      now(): number;
    },
  ) {}

  /** Looks once at every pot. Returns how many payments it took. */
  async round(): Promise<number> {
    let taken = 0;
    for (const pot of this.d.pots())
      for (const m of pot.monthly ?? []) {
        const now = this.d.now();
        if (!m.left || m.next * 1000 > now || now < (this.notBefore.get(keyOf(pot, m)) ?? 0)) continue;
        if (await this.take(pot, m)) taken++;
        else this.notBefore.set(keyOf(pot, m), now + AGAIN_MS);
      }
    return taken;
  }

  private async take(pot: PotRecord, m: Monthly): Promise<boolean> {
    try {
      const has = await this.d.holds(pot.token, m.by);
      if (has < BigInt(m.amount)) {
        await this.missed(pot, m, has);
        return false;
      }
      await this.d.collect(pot.id, m.by);
      await this.d.refresh(pot.id);
      return true;
    } catch (e) {
      const why = whyOf(e);
      if (TAKEN.test(why)) await this.d.refresh(pot.id).catch(() => {});
      else if (NOT_ALLOWED.test(why)) await this.missed(pot, m, null);
      else console.error(`[monthly] ${pot.id}:`, why.slice(0, 300));
      return false;
    }
  }

  /** Once for each month that couldn't go in. */
  private async missed(pot: PotRecord, m: Monthly, has: bigint | null) {
    const month = `${keyOf(pot, m)} ${m.next}`;
    if (this.told.has(month)) return;
    this.told.add(month);
    await this.d.missed(pot, m, has).catch((e) => console.error("[monthly]", (e as Error).message));
  }
}

const keyOf = (pot: PotRecord, m: Monthly) => `${pot.id} ${m.by}`;
