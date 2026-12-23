import { randomBytes } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import type { Context, Hono } from "hono";

/**
 * A pretend naira anchor that speaks SEP-24 (interactive withdraw), so Mama can
 * turn pot money into naira in her bank account. Everything about the Stellar
 * side is real: the wallet finds the anchor through stellar.toml, starts an
 * interactive withdrawal, the person gives bank details on the anchor's own
 * page, and the pot pays the anchor's account on testnet, under the family's
 * rules. What is mocked is the bank: no naira moves, and the anchor marks the
 * payout done with a made-up reference. It also skips SEP-10/SEP-45 sign-in:
 * each withdrawal is reached only through its own unguessable id and token.
 *
 * The pot can't attach a Stellar memo to a contract payment, so the anchor's
 * reference rides in the bill's note instead, and the anchor matches the
 * pot's bill to the withdrawal by that reference and the amount.
 */

export const FEE_PERCENT = 1;
const EXPIRES_S = 3_600;

export type Status =
  "incomplete" | "pending_user_transfer_start" | "pending_anchor" | "completed" | "expired" | "error";

export interface Withdrawal {
  id: string;
  token: string;
  pot: string;
  account: string;
  asset: "USDC" | "EURC";
  /** 7-decimal units of the pot's money. */
  amountIn: string;
  status: Status;
  ref: string;
  bank: string | null;
  /** The last four digits of the bank account. This bank pays nobody, so it keeps no more than it shows. */
  last4: string | null;
  ngnPerUnit: number | null;
  billId: string | null;
  payout: string | null;
  message: string;
  startedAt: number;
  completedAt: number | null;
}

/** What the anchor needs from the rest of the server. */
export interface AnchorDeps {
  /** The anchor's testnet account, which receives the pot's payment. */
  account: string;
  /** Where the public reaches this server, without a slash at the end (PUBLIC_URL). */
  publicUrl?: string;
  /** The pot's money code, if the pot is known here. */
  potAsset(pot: string): "USDC" | "EURC" | null;
  isSpender(pot: string, addr: string): boolean;
  /** Naira for one unit of USDC or EURC, from the guarded rates. */
  ngnPer(asset: "USDC" | "EURC"): Promise<number | null>;
  now(): number;
}

const SCALE = 10_000_000;
export const BANKS = ["Access Bank", "First Bank", "GTBank", "Opay", "Moniepoint", "UBA", "Zenith Bank"];

/** "4500000000" -> "450.0000000" */
const dec = (units: string) => {
  const n = BigInt(units);
  return `${n / 10_000_000n}.${(n % 10_000_000n).toString().padStart(7, "0")}`;
};

export function quote(amountIn: string, ngnPerUnit: number) {
  const value = Number(amountIn) / SCALE;
  const fee = (value * FEE_PERCENT) / 100;
  return {
    amount_in: value.toFixed(2),
    amount_fee: fee.toFixed(2),
    amount_out: Math.floor((value - fee) * ngnPerUnit).toFixed(0),
  };
}

export class AnchorBoard {
  constructor(private db: import("node:sqlite").DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS sep24 (
      id TEXT PRIMARY KEY,
      pot TEXT NOT NULL,
      account TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sep24_account ON sep24 (account, started_at);
    -- Databases from when whole account numbers and names were kept.
    UPDATE sep24 SET body = json_remove(
      json_set(body, '$.last4', substr(json_extract(body, '$.accountNo'), -4)), '$.accountNo', '$.accountName')
      WHERE json_extract(body, '$.accountNo') IS NOT NULL;`);
  }

  get(id: string): Withdrawal | null {
    const r = this.db.prepare("SELECT body FROM sep24 WHERE id = ?").get(id) as { body: string } | undefined;
    return r ? (JSON.parse(r.body) as Withdrawal) : null;
  }

  save(w: Withdrawal) {
    this.db
      .prepare(
        "INSERT INTO sep24 (id, pot, account, started_at, body) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body",
      )
      .run(w.id, w.pot, w.account, w.startedAt, JSON.stringify(w));
  }

  /** Bill ids that the pot's other cash-outs have already claimed. */
  billsTaken(pot: string, except: string): Set<string> {
    const rows = this.db.prepare("SELECT id, body FROM sep24 WHERE pot = ?").all(pot) as {
      id: string;
      body: string;
    }[];
    const out = new Set<string>();
    for (const r of rows) {
      const bid = (JSON.parse(r.body) as Withdrawal).billId;
      if (r.id !== except && bid) out.add(bid);
    }
    return out;
  }

  open(): Withdrawal[] {
    const rows = this.db.prepare("SELECT body FROM sep24 ORDER BY started_at DESC LIMIT 200").all() as {
      body: string;
    }[];
    return rows
      .map((r) => JSON.parse(r.body) as Withdrawal)
      .filter((w) => w.status === "incomplete" || w.status === "pending_user_transfer_start");
  }

  countRecent(account: string, sinceMs: number): number {
    return (
      this.db
        .prepare("SELECT COUNT(*) AS n FROM sep24 WHERE account = ? AND started_at >= ?")
        .get(account, sinceMs) as { n: number }
    ).n;
  }
}

/**
 * Settles withdrawals from the pot's bills: a bill to the anchor whose note
 * carries the reference and whose amount matches. Paid: the naira payout is
 * (pretend) sent. Held: still waiting for the family. Declined or cancelled,
 * or nothing sent within the hour: the withdrawal ends.
 */
export function settle(
  w: Withdrawal,
  bills: { id: string; to: string; amount: string; note: string; status: number; settledAt: number }[],
  anchorAccount: string,
  nowMs: number,
  /** Bills other cash-outs already claimed: one payment settles one cash-out. */
  taken: Set<string> = new Set(),
): Withdrawal {
  if (w.status !== "pending_user_transfer_start") {
    if (w.status === "incomplete" && nowMs - w.startedAt > EXPIRES_S * 1000)
      return { ...w, status: "expired", message: "The bank details weren't given in time." };
    return w;
  }
  const words = (note: string) => note.split(/[^A-Za-z0-9]+/);
  const bill = bills.find(
    (b) =>
      b.to === anchorAccount &&
      b.amount === w.amountIn &&
      words(b.note).includes(w.ref) &&
      (!taken.has(b.id) || b.id === w.billId),
  );
  if (!bill) {
    if (nowMs - w.startedAt > EXPIRES_S * 1000)
      return { ...w, status: "expired", message: "Nothing was sent from the pot within an hour." };
    return w;
  }
  if (bill.status === 0)
    return { ...w, billId: bill.id, message: "The pot's payment is waiting for the family to approve it." };
  if (bill.status === 1)
    return {
      ...w,
      billId: bill.id,
      status: "completed",
      payout: `MOCK-${w.ref}`,
      completedAt: bill.settledAt ? bill.settledAt * 1000 : nowMs,
      message: `Pretend payout sent to ${w.bank} ••••${w.last4 ?? ""}. No real naira moved: this anchor is a test mock.`,
    };
  return {
    ...w,
    billId: bill.id,
    status: "error",
    message: "The family declined the payment, or it was cancelled, so nothing was paid out.",
  };
}

/** The transaction as SEP-24 describes it. Bank details stay masked. */
export function sep24View(w: Withdrawal, anchorAccount: string, origin: string) {
  const q = w.ngnPerUnit ? quote(w.amountIn, w.ngnPerUnit) : null;
  return {
    id: w.id,
    kind: "withdrawal",
    status: w.status,
    more_info_url: `${origin}/sep24/more_info?id=${w.id}`,
    amount_in: q?.amount_in ?? (Number(w.amountIn) / SCALE).toFixed(2),
    amount_in_asset: `stellar:${w.asset}`,
    amount_out: q?.amount_out ?? null,
    amount_out_asset: "iso4217:NGN",
    amount_fee: q?.amount_fee ?? null,
    started_at: new Date(w.startedAt).toISOString(),
    completed_at: w.completedAt ? new Date(w.completedAt).toISOString() : null,
    withdraw_anchor_account: w.status === "incomplete" ? null : anchorAccount,
    withdraw_memo: w.status === "incomplete" ? null : w.ref,
    withdraw_memo_type: "text",
    from: w.pot,
    to: w.last4 ? `${w.bank} ••••${w.last4}` : null,
    external_transaction_id: w.payout,
    message: w.message,
    // Carepot extras: which pot bill carries the payment, and that this anchor is a mock.
    bill_id: w.billId,
    mock: true,
  };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:17px/1.5 system-ui,sans-serif;margin:0;background:#f6f1e7;color:#1d1b16}
main{max-width:26rem;margin:0 auto;padding:1.5rem 1.1rem}
.mock{background:#fde9b8;border-radius:.6rem;padding:.6rem .8rem;font-size:.9rem}
label{display:block;margin:.9rem 0 .25rem;font-weight:600}
input,select{width:100%;box-sizing:border-box;font:inherit;padding:.7rem;border:1px solid #bdb3a2;border-radius:.6rem;background:#fff}
button{margin-top:1.2rem;width:100%;font:inherit;font-weight:700;padding:.85rem;border:0;border-radius:.7rem;background:#2b2a6b;color:#fff}
.quote{background:#fff;border-radius:.7rem;padding:.8rem;margin-top:1rem}.err{color:#a3261b}
</style></head><body><main>${body}</main></body></html>`;
}

const SAMPLE = "This is a test anchor: no bank account is ever paid, so made-up details work fine.";

export function anchorRoutes(
  app: Hono,
  d: AnchorDeps & { board: AnchorBoard; limiter: { take(k: string): boolean } },
  ipOf: (c: Context) => string | Promise<string>,
) {
  /** Where people reach this anchor: the site's address in public, else the one they used. */
  const originOf = (c: Context) => {
    if (d.publicUrl) return d.publicUrl;
    const u = new URL(c.req.url);
    const proto = c.req.header("x-forwarded-proto") ?? u.protocol.replace(":", "");
    return `${proto}://${c.req.header("host") ?? u.host}`;
  };

  app.get("/.well-known/stellar.toml", (c) => {
    c.header("content-type", "text/plain; charset=utf-8");
    return c.body(
      [
        'NETWORK_PASSPHRASE="Test SDF Network ; September 2015"',
        `TRANSFER_SERVER="${originOf(c)}/sep6"`,
        `TRANSFER_SERVER_SEP0024="${originOf(c)}/sep24"`,
        `ACCOUNTS=["${d.account}"]`,
        "",
        "[DOCUMENTATION]",
        'ORG_NAME="Carepot test naira anchor (mock)"',
        'ORG_DESCRIPTION="A pretend anchor for Stellar testnet. It pays nothing out in naira."',
        "",
      ].join("\n"),
    );
  });

  app.get("/sep24/info", (c) =>
    c.json({
      deposit: {},
      withdraw: Object.fromEntries(
        ["USDC", "EURC"].map((a) => [
          a,
          { enabled: true, fee_percent: FEE_PERCENT, min_amount: 1, max_amount: 2000 },
        ]),
      ),
      fee: { enabled: false },
      features: { account_creation: false, claimable_balances: false },
    }),
  );

  app.post("/sep24/transactions/withdraw/interactive", async (c) => {
    if (!d.limiter.take(await ipOf(c))) return c.json({ error: "too many requests" }, 429);
    const ct = c.req.header("content-type") ?? "";
    const b = (
      ct.includes("json") ? await c.req.json().catch(() => ({})) : await c.req.parseBody().catch(() => ({}))
    ) as Record<string, unknown>;
    const asset = b.asset_code;
    const account = b.account;
    const pot = b.pot;
    if (asset !== "USDC" && asset !== "EURC")
      return c.json({ error: "asset_code must be USDC or EURC" }, 400);
    if (typeof pot !== "string" || d.potAsset(pot) !== asset)
      return c.json({ error: "unknown pot for this asset" }, 400);
    if (
      typeof account !== "string" ||
      !(StrKey.isValidContract(account) || StrKey.isValidEd25519PublicKey(account)) ||
      !d.isSpender(pot, account)
    )
      return c.json({ error: "only the pot's parent or carer can cash out" }, 403);
    const amount =
      typeof b.amount === "string" && /^\d{1,7}(\.\d{1,2})?$/.test(b.amount) ? Number(b.amount) : NaN;
    if (!(amount >= 1 && amount <= 2000)) return c.json({ error: "amount must be between 1 and 2000" }, 400);
    if (d.board.countRecent(account, d.now() - 3_600_000) >= 10)
      return c.json({ error: "too many cash-outs in an hour" }, 429);
    const w: Withdrawal = {
      id: randomBytes(16).toString("hex"),
      token: randomBytes(16).toString("base64url"),
      pot,
      account,
      asset,
      amountIn: String(Math.round(amount * 100) * 100_000),
      status: "incomplete",
      ref: randomBytes(4).toString("hex").toUpperCase(),
      bank: null,
      last4: null,
      ngnPerUnit: null,
      billId: null,
      payout: null,
      message: "Waiting for bank details.",
      startedAt: d.now(),
      completedAt: null,
    };
    d.board.save(w);
    return c.json({
      type: "interactive_customer_info_needed",
      url: `${originOf(c)}/sep24/interactive?id=${w.id}&token=${w.token}`,
      id: w.id,
    });
  });

  app.get("/sep24/transaction", (c) => {
    const w = d.board.get(c.req.query("id") ?? "");
    return w
      ? c.json({ transaction: sep24View(w, d.account, originOf(c)) })
      : c.json({ error: "not found" }, 404);
  });

  app.get("/sep24/more_info", (c) => {
    const w = d.board.get(c.req.query("id") ?? "");
    if (!w) return c.html(page("Not found", "<h1>Not found</h1>"), 404);
    const v = sep24View(w, d.account, originOf(c));
    return c.html(
      page(
        "Cash-out",
        `<h1>Cash-out ${esc(w.ref)}</h1><p class="mock">${SAMPLE}</p>
<div class="quote"><p>Status: <b>${esc(w.status)}</b></p><p>${esc(w.message)}</p>
<p>${esc(v.amount_in)} ${w.asset} from the pot${v.amount_out ? ` → ₦${Number(v.amount_out).toLocaleString("en-NG")}` : ""}</p></div>`,
      ),
    );
  });

  // The anchor's own page, where the person gives their bank details.
  app.get("/sep24/interactive", async (c) => {
    const w = d.board.get(c.req.query("id") ?? "");
    if (!w || c.req.query("token") !== w.token)
      return c.html(page("Not found", "<h1>This link isn't valid</h1>"), 404);
    if (w.status !== "incomplete")
      return c.html(
        page("Done", "<h1>All set</h1><p>Go back to Carepot to send the money from the pot.</p>"),
      );
    const rate = await d.ngnPer(w.asset);
    if (!rate)
      return c.html(
        page("Try later", "<h1>No naira rate right now</h1><p>Try again in a few minutes.</p>"),
        503,
      );
    const q = quote(w.amountIn, rate);
    const sym = w.asset === "EURC" ? "€" : "$";
    return c.html(
      page(
        "Cash out to naira",
        `<h1>Cash out to naira</h1><p class="mock">${SAMPLE}</p>
<div class="quote">You send <b>${sym}${esc(q.amount_in)}</b> from the pot.<br>Fee ${FEE_PERCENT}%: ${sym}${esc(q.amount_fee)}.<br>
Arrives: <b>₦${Number(q.amount_out).toLocaleString("en-NG")}</b></div>
<form method="post" action="interactive">
<input type="hidden" name="id" value="${esc(w.id)}"><input type="hidden" name="token" value="${esc(w.token)}">
<label for="bank">Bank</label><select id="bank" name="bank">${BANKS.map((b) => `<option>${esc(b)}</option>`).join("")}</select>
<label for="no">Account number (10 digits)</label><input id="no" name="account_no" inputmode="numeric" pattern="[0-9]{10}" required>
<button type="submit">Continue</button></form>`,
      ),
    );
  });

  app.post("/sep24/interactive", async (c) => {
    if (!d.limiter.take(await ipOf(c))) return c.html(page("Slow down", "<h1>Too many tries</h1>"), 429);
    const b = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
    const w = typeof b.id === "string" ? d.board.get(b.id) : null;
    if (!w || b.token !== w.token) return c.html(page("Not found", "<h1>This link isn't valid</h1>"), 404);
    if (w.status !== "incomplete") return c.html(page("Done", "<h1>All set</h1><p>Go back to Carepot.</p>"));
    const bank = typeof b.bank === "string" && BANKS.includes(b.bank) ? b.bank : null;
    const no = typeof b.account_no === "string" && /^\d{10}$/.test(b.account_no) ? b.account_no : null;
    if (!bank || !no)
      return c.html(
        page(
          "Check the details",
          '<h1>Check the details</h1><p class="err">Choose a bank, and give a 10-digit account number.</p><p>Go back and try again.</p>',
        ),
        400,
      );
    const rate = await d.ngnPer(w.asset);
    if (!rate) return c.html(page("Try later", "<h1>No naira rate right now</h1>"), 503);
    d.board.save({
      ...w,
      bank,
      last4: no.slice(-4),
      ngnPerUnit: rate,
      status: "pending_user_transfer_start",
      startedAt: d.now(),
      message: `Send ${dec(w.amountIn)} ${w.asset} from the pot to the anchor, with reference ${w.ref}.`,
    });
    return c.html(
      page(
        "Thank you",
        `<h1>Thank you</h1><p>Go back to Carepot and send the money from the pot with your passkey. You can close this page.</p>
<script>setTimeout(function(){window.close()},1500)</script>`,
      ),
    );
  });
}
