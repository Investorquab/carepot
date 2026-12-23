import { createHmac, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { depositFromEvent, mAddress, parseMAddress, parseWAddress, type RawEvent } from "@carepot/core";
import type { Context, Hono } from "hono";
import { BANKS, FEE_PERCENT } from "./anchor.js";
import { EURC_SAC, USDC_SAC } from "./chain.js";

/**
 * The bank side of the test anchor, for shops and relatives that have a bank
 * account and no wallet.
 *
 * Out of the pot: the anchor gives every bank account an id, and with it an
 * address (M…: the anchor's account plus that id). The pot treats each address
 * as a payee of its own, so a family can trust the pharmacy's bank account
 * without trusting everyone else the anchor pays. The anchor reads the id from
 * the payment and sends the money on in naira.
 *
 * Into the pot: a sibling sends a bank transfer, and the anchor pays the same
 * amount in USDC to that sibling's own deposit address (W…).
 *
 * The routes follow SEP-6 (non-interactive deposit and withdrawal), with POST
 * in place of GET so bank details stay out of access logs. Two things are
 * pretend: no real bank transfer happens on either side, and there is no
 * SEP-10 sign-in. Every USDC movement is a real testnet transaction.
 *
 * A bank account's number is never stored: only the bank and the last four
 * digits, for showing. The id is worked out from the number with the anchor's
 * own key, so the same bank account always gets the same address.
 */
export const PAY_IN = { min: 1, max: 50, perPotDay: 6, perDay: 300 } as const;
const PAY_IN_EXPIRES_MS = 3_600_000;

export interface BankView {
  /** "GTBank ••4821" */
  label: string;
  /** What the family called this payee, if they were asked before it was trusted. */
  name: string | null;
}

export interface Payout {
  billId: string | null;
  tx: string;
  to: string;
  label: string;
  /** Naira sent, in whole naira. */
  ngn: number;
  feePercent: number;
  ref: string;
  at: string;
}

interface PayIn {
  id: string;
  pot: string;
  account: string;
  amount: string;
  currency: string;
  pays: string;
  ref: string;
  status: "pending_user_transfer_start" | "pending_anchor" | "completed" | "expired" | "error";
  hash: string | null;
  started_at: number;
}

export class BankDesk {
  constructor(
    private db: DatabaseSync,
    /** The anchor's Stellar account. */
    readonly account: string,
    private key: Buffer,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS bank_accounts (
      id TEXT PRIMARY KEY, bank TEXT NOT NULL, last4 TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bank_names (
      pot TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (pot, id)
    );
    CREATE TABLE IF NOT EXISTS bank_payouts (
      event_id TEXT PRIMARY KEY, tx TEXT NOT NULL, pot TEXT NOT NULL, id TEXT NOT NULL,
      amount TEXT NOT NULL, ngn INTEGER NOT NULL, ref TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bank_payouts_pot ON bank_payouts (pot);
    CREATE TABLE IF NOT EXISTS bank_state (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pay_ins (
      id TEXT PRIMARY KEY, pot TEXT NOT NULL, account TEXT NOT NULL, amount TEXT NOT NULL,
      currency TEXT NOT NULL, pays TEXT NOT NULL, ref TEXT NOT NULL, status TEXT NOT NULL,
      hash TEXT, started_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pay_ins_pot ON pay_ins (pot, started_at);`);
  }

  /** The id for a bank account: 63 bits nobody can work backwards from. */
  private idFor(bank: string, number: string): string {
    const h = createHmac("sha256", this.key).update(`${bank}|${number}`).digest();
    return (h.readBigUInt64BE(0) >> 1n).toString();
  }

  /** The address that pays one bank account, remembered with its bank and last four digits. */
  addressFor(bank: string, number: string, asked?: { pot: string; name: string }): string {
    const id = this.idFor(bank, number);
    this.db
      .prepare("INSERT OR IGNORE INTO bank_accounts (id, bank, last4) VALUES (?, ?, ?)")
      .run(id, bank, number.slice(-4));
    if (asked)
      this.db
        .prepare(
          "INSERT INTO bank_names (pot, id, name) VALUES (?, ?, ?) ON CONFLICT(pot, id) DO UPDATE SET name = excluded.name",
        )
        .run(asked.pot, id, asked.name);
    return mAddress(this.account, id);
  }

  private idIn(address: string): string | null {
    try {
      const p = parseMAddress(address);
      return p.account === this.account ? p.id.toString() : null;
    } catch {
      return null;
    }
  }

  private labelOf(id: string): string | null {
    const r = this.db.prepare("SELECT bank, last4 FROM bank_accounts WHERE id = ?").get(id) as
      | { bank: string; last4: string }
      | undefined;
    return r ? `${r.bank} ••${r.last4}` : null;
  }

  /** What to show for these addresses in this pot; addresses that aren't bank accounts here are left out. */
  describe(pot: string, addresses: string[]): Record<string, BankView> {
    const out: Record<string, BankView> = {};
    for (const a of new Set(addresses)) {
      const id = this.idIn(a);
      const label = id && this.labelOf(id);
      if (!id || !label) continue;
      const n = this.db.prepare("SELECT name FROM bank_names WHERE pot = ? AND id = ?").get(pot, id) as
        | { name: string }
        | undefined;
      out[a] = { label, name: n?.name ?? null };
    }
    return out;
  }

  /** Where to read the anchor's incoming payments from next. */
  nextLedger(): number | null {
    const r = this.db.prepare("SELECT v FROM bank_state WHERE k = 'next_ledger'").get() as
      | { v: number }
      | undefined;
    return r?.v ?? null;
  }

  setNextLedger(v: number) {
    this.db
      .prepare(
        "INSERT INTO bank_state (k, v) VALUES ('next_ledger', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
      )
      .run(v);
  }

  /**
   * Sends on the payments in these events that carry a bank account's id. Each
   * event is paid out once, however often it is read. Returns how many were new.
   */
  payOut(events: RawEvent[], ngnPer: (asset: "USDC" | "EURC") => number): number {
    let n = 0;
    for (const e of events) {
      if (e.contractId !== USDC_SAC && e.contractId !== EURC_SAC) continue;
      const d = depositFromEvent(e, this.account);
      if (!d || d.muxId === null) continue;
      const id = d.muxId.toString();
      if (!this.labelOf(id)) continue;
      const value = Number(d.amount) / 1e7;
      const ngn = Math.floor(
        value * (1 - FEE_PERCENT / 100) * ngnPer(e.contractId === USDC_SAC ? "USDC" : "EURC"),
      );
      const r = this.db
        .prepare(
          "INSERT OR IGNORE INTO bank_payouts (event_id, tx, pot, id, amount, ngn, ref, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          e.id,
          e.txHash,
          d.from,
          id,
          d.amount.toString(),
          ngn,
          `TEST-${randomBytes(4).toString("hex").toUpperCase()}`,
          e.ledgerClosedAt,
        );
      n += Number(r.changes);
    }
    return n;
  }

  /** What the anchor sent on from this pot's payments, newest first. */
  payouts(pot: string): Payout[] {
    const rows = this.db
      .prepare(
        `SELECT p.*, b.bank, b.last4,
           (SELECT a.bill_id FROM activity a WHERE a.tx = p.tx AND a.pot = p.pot AND a.kind = 'paid' LIMIT 1) AS bill_id
         FROM bank_payouts p JOIN bank_accounts b ON b.id = p.id
         WHERE p.pot = ? ORDER BY p.event_id DESC LIMIT 200`,
      )
      .all(pot) as Record<string, string | number | null>[];
    return rows.map((r) => ({
      billId: r.bill_id === null ? null : String(r.bill_id),
      tx: String(r.tx),
      to: mAddress(this.account, String(r.id)),
      label: `${r.bank} ••${r.last4}`,
      ngn: Number(r.ngn),
      feePercent: FEE_PERCENT,
      ref: String(r.ref),
      at: String(r.at),
    }));
  }

  // ------------------------------------------------------------- money in

  payIn(id: string): PayIn | null {
    return (this.db.prepare("SELECT * FROM pay_ins WHERE id = ?").get(id) as PayIn | undefined) ?? null;
  }

  private paidInSince(ms: number, pot?: string): number {
    const r = this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM pay_ins WHERE started_at > ? AND status IN ('pending_anchor', 'completed') AND (? IS NULL OR pot = ?)",
      )
      .get(ms, pot ?? null, pot ?? null) as { n: number };
    return Number(r.n);
  }

  startPayIn(p: Pick<PayIn, "pot" | "account" | "amount" | "currency" | "pays">, now: number): PayIn {
    const row: PayIn = {
      ...p,
      id: randomBytes(12).toString("hex"),
      ref: `CP-${randomBytes(3).toString("hex").toUpperCase()}`,
      status: "pending_user_transfer_start",
      hash: null,
      started_at: now,
    };
    this.db
      .prepare(
        "INSERT INTO pay_ins (id, pot, account, amount, currency, pays, ref, status, hash, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(row.id, row.pot, row.account, row.amount, row.currency, row.pays, row.ref, row.status, null, now);
    return row;
  }

  /** "The bank transfer arrived": claims the pay-in so it is paid once, or says why not. */
  claimPayIn(id: string, now: number): { ok: true; row: PayIn } | { ok: false; error: string } {
    const row = this.payIn(id);
    if (!row) return { ok: false, error: "no such transfer" };
    if (row.status !== "pending_user_transfer_start")
      return { ok: false, error: "this transfer has already been dealt with" };
    if (now - row.started_at > PAY_IN_EXPIRES_MS) {
      this.setPayIn(id, "expired", null);
      return { ok: false, error: "this transfer ran out of time; start again" };
    }
    if (this.paidInSince(now - 86_400_000, row.pot) >= PAY_IN.perPotDay)
      return { ok: false, error: `the test bank takes ${PAY_IN.perPotDay} transfers a day for one pot` };
    if (this.paidInSince(now - 86_400_000) >= PAY_IN.perDay)
      return { ok: false, error: "the test bank has no more test money today" };
    this.setPayIn(id, "pending_anchor", null);
    return { ok: true, row };
  }

  setPayIn(id: string, status: PayIn["status"], hash: string | null) {
    this.db.prepare("UPDATE pay_ins SET status = ?, hash = ? WHERE id = ?").run(status, hash, id);
  }
}

export interface BankDeps {
  desk: BankDesk;
  limiter: { take(key: string): boolean };
  potAsset(pot: string): "USDC" | "EURC" | null;
  /** Is this number the deposit id of someone in the pot? */
  isDepositId(pot: string, id: bigint): boolean;
  /** Units of `currency` for one US dollar, or null when there is no rate. */
  perUsd(currency: string): Promise<number | null>;
  /** Sends USDC from the anchor's account on testnet. */
  send(to: string, usdc: string): Promise<{ hash: string }>;
  now(): number;
}

const MOCK = "Test bank: no real bank transfer is made or received.";
export const PAY_IN_CURRENCIES = ["GBP", "USD", "CAD", "EUR"];

export function bankRoutes(app: Hono, d: BankDeps, ipOf: (c: Context) => string | Promise<string>) {
  const body = async (c: Context) =>
    ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  app.get("/sep6/info", (c) =>
    c.json({
      deposit: {
        USDC: {
          enabled: true,
          authentication_required: false,
          min_amount: PAY_IN.min,
          max_amount: PAY_IN.max,
        },
      },
      withdraw: Object.fromEntries(
        ["USDC", "EURC"].map((a) => [
          a,
          {
            enabled: true,
            authentication_required: false,
            fee_percent: FEE_PERCENT,
            types: { bank_account: { banks: BANKS } },
          },
        ]),
      ),
      features: { account_creation: false, claimable_balances: false },
      mock: MOCK,
    }),
  );

  /** A bank account's standing address. Asking twice for the same account gives the same answer. */
  app.post("/sep6/withdraw", async (c) => {
    if (!d.limiter.take(await ipOf(c))) return c.json({ error: "too many requests" }, 429);
    const b = await body(c);
    if (b.type !== "bank_account") return c.json({ error: "type must be bank_account" }, 400);
    if (typeof b.dest_extra !== "string" || !BANKS.includes(b.dest_extra))
      return c.json({ error: "choose a bank from the list" }, 400);
    if (typeof b.dest !== "string" || !/^\d{10}$/.test(b.dest))
      return c.json({ error: "a Nigerian account number has 10 digits" }, 400);
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (name.length > 40) return c.json({ error: "the name is too long" }, 400);
    const pot = typeof b.pot === "string" && d.potAsset(b.pot) ? b.pot : null;
    const address = d.desk.addressFor(b.dest_extra, b.dest, pot && name ? { pot, name } : undefined);
    const { account, id } = parseMAddress(address);
    return c.json({
      id: id.toString(),
      account_id: account,
      memo_type: "id",
      memo: id.toString(),
      fee_percent: FEE_PERCENT,
      extra_info: { message: MOCK },
      // Beyond SEP-6: the account and id as one address, and how to show it.
      address,
      label: `${b.dest_extra} ••${b.dest.slice(-4)}`,
    });
  });

  /** Where to send a bank transfer so that a sibling's money reaches the pot. */
  app.post("/sep6/deposit", async (c) => {
    if (!d.limiter.take(await ipOf(c))) return c.json({ error: "too many requests" }, 429);
    const b = await body(c);
    if (b.asset_code !== "USDC") return c.json({ error: "the test bank pays out in USDC only" }, 400);
    let to: { contractId: string; muxId: bigint };
    try {
      to = parseWAddress(String(b.account));
    } catch {
      return c.json({ error: "account must be a deposit address (W…) of a pot" }, 400);
    }
    if (d.potAsset(to.contractId) !== "USDC" || !d.isDepositId(to.contractId, to.muxId))
      return c.json({ error: "no such deposit address in a US dollar pot here" }, 400);
    const amount =
      typeof b.amount === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(b.amount) ? Number(b.amount) : 0;
    if (!(amount >= PAY_IN.min && amount <= PAY_IN.max))
      return c.json({ error: `the test bank takes ${PAY_IN.min} to ${PAY_IN.max} USDC at a time` }, 400);
    const currency = PAY_IN_CURRENCIES.includes(String(b.currency)) ? String(b.currency) : "USD";
    const rate = currency === "USD" ? 1 : await d.perUsd(currency);
    if (!rate) return c.json({ error: `there is no safe ${currency} rate right now; try US dollars` }, 503);
    const row = d.desk.startPayIn(
      {
        pot: to.contractId,
        account: String(b.account),
        amount: amount.toFixed(2),
        currency,
        pays: (Math.ceil(amount * rate * 100) / 100).toFixed(2),
      },
      d.now(),
    );
    return c.json({
      id: row.id,
      how: `Send ${row.pays} ${currency} to the account below, with the reference ${row.ref}.`,
      instructions: {
        "organization.bank_name": { value: "Carepot Test Bank", description: "Bank" },
        "organization.bank_account_number": { value: "00000000", description: "Account number" },
        external_transfer_memo: { value: row.ref, description: "Reference" },
      },
      amount_in: row.pays,
      amount_in_asset: `iso4217:${currency}`,
      amount_out: row.amount,
      extra_info: { message: MOCK },
    });
  });

  /** The pretend part: "the transfer arrived". From here on it is a real USDC payment. */
  app.post("/sep6/mock/arrived", async (c) => {
    if (!d.limiter.take(await ipOf(c))) return c.json({ error: "too many requests" }, 429);
    const b = await body(c);
    const got = d.desk.claimPayIn(String(b.id ?? ""), d.now());
    if (!got.ok) return c.json({ error: got.error }, 400);
    try {
      const { hash } = await d.send(got.row.account, got.row.amount);
      d.desk.setPayIn(got.row.id, "completed", hash);
      return c.json({ status: "completed", amount_out: got.row.amount, stellar_transaction_id: hash });
    } catch (e) {
      console.error("[bank] pay-in failed:", (e as Error).message.slice(0, 300));
      d.desk.setPayIn(got.row.id, "error", null);
      return c.json({ error: "the test bank couldn't send the money on; try again" }, 502);
    }
  });

  app.get("/sep6/transaction", (c) => {
    const p = d.desk.payIn(c.req.query("id") ?? "");
    if (!p) return c.json({ error: "not found" }, 404);
    return c.json({
      transaction: {
        id: p.id,
        kind: "deposit",
        status: p.status,
        amount_in: p.pays,
        amount_in_asset: `iso4217:${p.currency}`,
        amount_out: p.amount,
        to: p.account,
        started_at: new Date(p.started_at).toISOString(),
        stellar_transaction_id: p.hash,
        message: MOCK,
      },
    });
  });
}
