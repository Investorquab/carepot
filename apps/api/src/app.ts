import { fairShare, isContractId, ringRequest, wAddress } from "@carepot/core";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { type AnchorBoard, type AnchorDeps, anchorRoutes } from "./anchor.js";
import { type BankDeps, bankRoutes } from "./bank.js";
import { type Bell, LANGS } from "./bell.js";
import type { Births } from "./births.js";
import { USDC_SAC as USDC_SAC_ID, whyOf } from "./chain.js";
import type { Store } from "./db.js";
import { checkDemoAct, type DemoCall, type DemoInfo } from "./demo.js";
import { checkNew, type Draft, type DraftBoard, problems } from "./drafts.js";
import type { Families } from "./families.js";
import { checkRelay, type Limiter } from "./forwarder.js";
import type { Rates } from "./fx.js";
import { type ChainReader, registerPot } from "./indexer.js";
import { signedBy } from "./passkey.js";
import { MAX_RECEIPT_BYTES, type Receipts } from "./receipts.js";
import {
  assemble,
  checkHelp,
  checkNewRequest,
  newPasskey,
  publicView,
  type RecoveryBoard,
  readyRule,
} from "./recovery.js";
import { AnchorTrouble } from "./testanchor.js";
import { readSubscription } from "./webpush.js";

export interface SubmitResult {
  hash?: string;
  status?: string;
  transactionId?: string;
}

export interface BillView {
  id: string;
  requester: string;
  to: string;
  amount: string;
  category: string;
  note: string;
  receipt: string | null;
  status: number;
  reason: number;
  approvals: string[];
  /** Held bills: how many people have to say yes, by the pot's own count. */
  needs: number | null;
  createdAt: number;
  settledAt: number;
}

/** A rule change put to the family, flattened for the app. Amounts in stroops as strings. */
export interface ProposalView {
  id: string;
  by: string;
  change:
    | { kind: "limits"; member: string; day: string; period: string }
    | { kind: "weight"; member: string; weight: number }
    | { kind: "trust"; payee: string; name: string; limit: string }
    | { kind: "payeelim"; payee: string; limit: string }
    | { kind: "emwait"; secs: number }
    | { kind: "untrust"; payee: string }
    | { kind: "reserve"; amount: string }
    | { kind: "approvals"; n: number }
    | { kind: "add"; member: string; name: string; role: number }
    | { kind: "remove"; member: string };
  yes: string[];
  no: string[];
  /** Open proposals: how many yes votes it takes, by the pot's own count. */
  needs: number | null;
  status: number;
  createdAt: number;
  closesAt: number;
  settledAt: number;
}

export interface Deps {
  store: Store;
  chain: ChainReader;
  rates: Rates;
  /** Reads bills straight from the pot (they carry the note and approvals). */
  bills(pot: string, fromId: bigint | null, limit: number): Promise<BillView[]>;
  /** The pot's most recent rule-change proposals, read from the pot. */
  proposals(pot: string): Promise<ProposalView[]>;
  /** Sends a checked request with its fee paid (see submit.ts). */
  submit(func: string, auth: string[]): Promise<SubmitResult>;
  accountWasmHash: string;
  potWasmHashes: string[];
  /** Pot wasm hashes built and attested by the repo's release workflow, with their release page. */
  verifiedBuilds: Record<string, string>;
  /** Lost-phone recovery requests, and the WebAuthn verifier new passkeys must use. */
  recovery: RecoveryBoard;
  webauthnVerifier: string;
  /** Which account a passkey opens. */
  births: Births;
  latestLedger(): Promise<number>;
  recoveryLimiter: Limiter;
  relayLimiter: Limiter;
  /** Receipt photos, and how often one address may send them. */
  receipts: Receipts;
  receiptLimiter: Limiter;
  writeLimiter: Limiter;
  /** Called when somebody opens a pot; resolves once its events are recent. */
  look?(pot: string): Promise<void>;
  /** The most family pots this server follows; demo families don't count. */
  maxPots: number;
  allowedOrigins: string[];
  /** Whose request this is, for the limiters (see site.ts). */
  ipOf(c: Context): string | Promise<string>;
  /** True when the site's own /api function passed this request on. */
  viaSite?(c: Context): Promise<boolean>;
  now(): number;
  /** Family pots being set up in the app, before the contract exists. */
  drafts?: {
    board: DraftBoard;
    limiter: Limiter;
    /** Creates the pot contract for a draft everyone agreed to. */
    create(d: Draft): Promise<{ pot: string; fromLedger: number }>;
    /** Testnet only: sends a member some test money (USDC bought on the testnet DEX). */
    testMoney?(addr: string): Promise<{ hash: string; amount: string }>;
  };
  /** The pretend naira anchor (SEP-24), on testnet. */
  anchor?: AnchorDeps & { board: AnchorBoard; limiter: Limiter };
  /** The bank side of that anchor: standing addresses for bank accounts, and money in by bank. */
  bank?: BankDeps;
  /** Rings the family's phones (see bell.ts). */
  phones?: {
    bell: Pick<Bell, "keys" | "on" | "knows" | "turnOn" | "turnOff">;
    limiter: Limiter;
    /** The passkeys on a member's account (see passkey.ts). */
    passkeys(account: string): Promise<Buffer[]>;
    /** Push services to accept besides the browsers' own (for tests). */
    services?: string[];
  };
  /** A finished family pot to show as an example. Nobody acts in it. */
  example?: string | null;
  /** The demo: a family pot of their own for every visitor. */
  demo?: {
    info: DemoInfo;
    families: Pick<Families, "ready" | "take" | "holds" | "full">;
    act(pot: string, call: DemoCall): Promise<SubmitResult>;
    /** Signs one of this family's people in at Stellar's own test anchor; answers with its pass. */
    signInAtTestAnchor(pot: string, who: string): Promise<string>;
    limiter: Limiter;
    /** How many new families one visitor may take. */
    startLimiter: Limiter;
  };
}

const json = (v: unknown) =>
  JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

/** For work that nobody waits for, or that may fail without spoiling the answer. */
const logged = (what: string) => (e: unknown) => console.error(`[api] ${what}:`, whyOf(e));

export function createApp(d: Deps): Hono {
  const app = new Hono();
  // Receipt photos are shown in <img> on the web app's origin, so they alone may
  // be loaded cross-origin; everything else keeps the default same-origin policy.
  const headers = secureHeaders();
  const receiptHeaders = secureHeaders({ crossOriginResourcePolicy: "cross-origin" });
  app.use("*", (c, next) =>
    (c.req.method === "GET" && /^\/pots\/[^/]+\/receipts\/[^/]+$/.test(c.req.path)
      ? receiptHeaders
      : headers)(c, next),
  );
  app.use(
    "*",
    cors({
      // Any wallet may use the anchor from its own site (SEP-1 and SEP-24 ask for that); the rest is ours.
      origin: (o, c) =>
        d.allowedOrigins.includes(o) ? o : /^\/(sep6|sep24|\.well-known)\//.test(c.req.path) ? "*" : null,
      allowMethods: ["GET", "POST"],
    }),
  );
  app.use("*", async (c, next) => {
    // Receipt photos are bigger than any other request; they get their own limit below.
    if (c.req.method === "POST" && /^\/pots\/[^/]+\/receipts$/.test(c.req.path)) return next();
    return bodyLimit({ maxSize: 32 * 1024, onError: (x) => x.json({ error: "request too large" }, 413) })(
      c,
      next,
    );
  });
  app.onError((err, c) => {
    console.error(`[api] ${c.req.method} ${c.req.path}:`, whyOf(err));
    return c.json({ error: "something went wrong" }, 500);
  });

  // `site`: this request came through the site's own /api, so its visitor has their own rate limits.
  app.get("/health", async (c) =>
    c.json({
      ok: true,
      site: (await d.viaSite?.(c)) ?? false,
      ...(d.demo ? { demoFamiliesReady: d.demo.families.ready() } : {}),
    }),
  );
  app.get("/fx", async (c) => c.json(await d.rates.get()));
  app.get("/proof", (c) => c.json(d.store.proof()));

  if (d.anchor) anchorRoutes(app, d.anchor, d.ipOf);
  if (d.bank) bankRoutes(app, d.bank, d.ipOf);

  // ------------------------------------------------ setting up a family pot
  if (d.drafts) {
    const dr = d.drafts;
    const withProblems = (x: Draft) => ({
      ...x,
      problems: problems(x),
      banks: d.bank?.desk.labels(x.payees.map((p) => p.addr)),
    });
    const body = async (c: Context) => (await c.req.json().catch(() => null)) as unknown;

    app.post("/drafts", async (c) => {
      if (!dr.limiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
      const v = checkNew(await body(c));
      if (!v.ok) return c.json({ error: v.error }, 400);
      const made = dr.board.create(v);
      return c.json({ ...made, draft: withProblems(made.draft) }, 201);
    });
    app.get("/drafts/:id", (c) => {
      const x = dr.board.get(c.req.param("id"), c.req.query("invite"));
      return x ? c.json(withProblems(x)) : c.json({ error: "this invite link isn't valid" }, 404);
    });
    app.post("/drafts/:id/join", async (c) => {
      if (!dr.limiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
      const r = dr.board.join(c.req.param("id"), await body(c));
      return r.ok
        ? c.json({ draft: withProblems(r.value.draft), memberKey: r.value.memberKey })
        : c.json({ error: r.error }, 400);
    });
    app.post("/drafts/:id/rules", async (c) => {
      if (!dr.limiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
      const r = dr.board.setRules(c.req.param("id"), await body(c));
      return r.ok ? c.json(withProblems(r.value)) : c.json({ error: r.error }, 400);
    });
    app.post("/drafts/:id/agree", async (c) => {
      if (!dr.limiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
      const r = dr.board.agree(c.req.param("id"), await body(c));
      return r.ok ? c.json(withProblems(r.value)) : c.json({ error: r.error }, 400);
    });
    app.post("/drafts/:id/create", async (c) => {
      if (!dr.limiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
      if (d.store.familyCount() >= d.maxPots) return c.json({ error: "this server is full" }, 503);
      const id = c.req.param("id");
      const b = (await body(c)) as { organiserKey?: unknown } | null;
      const r = dr.board.startCreate(id, b?.organiserKey);
      if (!r.ok) return c.json({ error: r.error }, 400);
      try {
        const made = await dr.create(r.value);
        await registerPot(d.store, d.chain, made.pot, d.potWasmHashes, made.fromLedger);
        dr.board.finishCreate(id, { pot: made.pot });
      } catch (e) {
        console.error("[drafts] create failed:", (e as Error).message);
        dr.board.finishCreate(id, { error: "Creating the pot on Stellar failed. Try again in a minute." });
      }
      const x = dr.board.get(id, dr.board.inviteOf(id));
      return x ? c.json(withProblems(x)) : c.json({ error: "gone" }, 404);
    });
    if (dr.testMoney) {
      const money = dr.testMoney;
      const given = new Map<string, number>();
      app.post("/testnet/money", async (c) => {
        if (!dr.limiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
        const b = (await body(c)) as { addr?: unknown; pot?: unknown } | null;
        const addr = b?.addr;
        const pot = typeof b?.pot === "string" ? d.store.pot(b.pot) : null;
        if (!pot || typeof addr !== "string" || !pot.members.some((m) => m.addr === addr && m.role === 0))
          return c.json({ error: "test money goes to a brother or sister in a pot" }, 400);
        if (pot.token !== USDC_SAC_ID) return c.json({ error: "test money is in USDC only" }, 400);
        const last = given.get(addr) ?? 0;
        if (d.now() - last < 86_400_000) return c.json({ error: "test money once a day per person" }, 429);
        given.set(addr, d.now());
        try {
          return c.json(await money(addr));
        } catch (e) {
          given.delete(addr);
          console.error("[testnet] money failed:", (e as Error).message);
          return c.json({ error: "couldn't get test money right now" }, 502);
        }
      });
    }
  }

  app.post("/pots", async (c) => {
    if (!d.writeLimiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
    const body = (await c.req.json().catch(() => null)) as { id?: unknown; fromLedger?: unknown } | null;
    const id = body?.id;
    if (typeof id !== "string" || !isContractId(id))
      return c.json({ error: "expected a pot contract id" }, 400);
    if (d.store.pot(id)) return c.json(json(d.store.pot(id)));
    if (d.store.familyCount() >= d.maxPots) return c.json({ error: "this server is full" }, 503);
    const from = typeof body?.fromLedger === "number" && body.fromLedger > 0 ? body.fromLedger : undefined;
    try {
      return c.json(json(await registerPot(d.store, d.chain, id, d.potWasmHashes, from)), 201);
    } catch (e) {
      return c.json(
        {
          error:
            (e as Error).message === "not a Carepot pot" ? "not a Carepot pot" : "could not read the pot",
        },
        400,
      );
    }
  });

  /** The family pots of an account, for whoever signs in on a phone that hasn't opened theirs yet. */
  app.get("/accounts/:addr/pots", (c) => c.json(d.store.potsOf(c.req.param("addr"))));

  app.get("/pots/:id", async (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    await d.look?.(id);
    const pot = d.store.pot(id);
    if (!pot) return c.json({ error: "unknown pot" }, 404);
    // The pot's months run from its start in steps of period_secs (as the contract counts them).
    const nowS = Math.floor(d.now() / 1000);
    const index = Math.max(0, Math.floor((nowS - pot.startedAt) / pot.config.periodSecs));
    const periodStart = pot.startedAt + index * pot.config.periodSecs;
    const t = d.store.totals(pot.id, periodStart * 1000);
    const shares = fairShare(
      // Only siblings share the cost; the parent and carers spend.
      pot.members.filter((m) => m.role === 0).map((m) => ({ addr: m.addr, weight: m.weight })),
      t.given,
    );
    return c.json(
      json({
        ...pot,
        members: pot.members.map((m) => ({
          ...m,
          wAddress: wAddress(pot.id, m.muxId),
          given: t.given.get(m.addr) ?? 0n,
          care: t.care.get(m.addr) ?? 0n,
        })),
        totals: {
          in: t.inTotal,
          out: t.outTotal,
          balance: t.inTotal - t.outTotal,
          fromOutside: t.unattributed,
          byCategory: Object.fromEntries(t.byCategory),
        },
        shares,
        // Bank accounts at the test anchor among the people this pot pays.
        banks: d.bank?.desk.labels([...(pot.payees ?? []).map((p) => p.addr), ...d.store.paidTo(id)]),
        // Whose phone rings, so whoever raises an emergency knows whom to call instead.
        rings: d.phones?.bell.on(id) ?? [],
        period: {
          index,
          start: periodStart,
          end: periodStart + pot.config.periodSecs,
          given: Object.fromEntries(t.givenThisPeriod),
          care: Object.fromEntries(t.careThisPeriod),
          out: t.outThisPeriod,
        },
      }),
    );
  });

  // ------------------------------------------------------- phones that ring

  app.get("/phones/key", (c) =>
    d.phones
      ? c.json({ key: d.phones.bell.keys.public })
      : c.json({ error: "this server rings no phones" }, 404),
  );

  // A member's passkey signs which phone rings for them. What a ring says is public anyway, but if naming a
  // member were enough, a stranger's phones could crowd out theirs, and the family would believe that an
  // emergency had reached them. In a demo family it takes the visitor's own key, as every action there does.
  app.post("/pots/:id/phones", async (c) => {
    const pot = d.store.pot(c.req.param("id"));
    if (!d.phones || !pot) return c.json({ error: "unknown pot" }, 404);
    const { bell, limiter, passkeys, services } = d.phones;
    if (!limiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const who = pot.members.find((m) => m.addr === b?.member);
    if (!who) return c.json({ error: "only the family's phones can ring" }, 400);
    const demo = d.store.isDemo(pot.id);
    if (demo && !d.demo?.families.holds(pot.id, b?.token))
      return c.json({ error: "start a demo family first" }, 403);
    if (b?.off === true && typeof b.endpoint === "string") {
      bell.turnOff(pot.id, who.addr, b.endpoint);
      return c.json({ on: false });
    }
    const phone = readSubscription(b?.phone, services);
    if (!phone) return c.json({ error: "this browser's push service isn't one we know" }, 400);
    if (!demo && !bell.knows(pot.id, who.addr, phone)) {
      const keys = await passkeys(who.addr);
      if (!signedBy(keys, ringRequest(pot.id, who.addr, phone.endpoint), b?.proof))
        return c.json({ error: "confirm with your passkey that this phone is yours" }, 403);
    }
    await bell.turnOn(pot, who, phone, { lang: LANGS.find((l) => l === b?.lang), demo });
    return c.json({ on: true }, 201);
  });

  app.get("/pots/:id/year/:year", (c) => {
    const pot = d.store.pot(c.req.param("id"));
    if (!pot) return c.json({ error: "unknown pot" }, 404);
    const y = Number(c.req.param("year"));
    if (!Number.isInteger(y) || y < 2024 || y > 2100) return c.json({ error: "which year?" }, 400);
    const t = d.store.year(pot.id, Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
    return c.json(
      json({
        year: y,
        pot: { id: pot.id, name: pot.name },
        members: pot.members.map((m) => ({
          addr: m.addr,
          name: m.name,
          role: m.role,
          city: m.city,
          weight: m.weight,
          given: t.given.get(m.addr) ?? 0n,
          care: t.care.get(m.addr) ?? 0n,
        })),
        in: t.inTotal,
        out: t.outTotal,
        fromOutside: t.fromOutside,
        byCategory: Object.fromEntries(t.byCategory),
        byMonth: t.byMonth,
        careByKind: Object.fromEntries(t.careByKind),
        counts: t.counts,
        firstActivity: t.first,
      }),
    );
  });

  // Which code the pot runs, and whether that code was built in public by the
  // repository's release workflow (SEP-55 attestation). The hash never changes
  // (pots have no upgrade), so it is read once.
  const codeOf = new Map<string, string | null>();
  app.get("/pots/:id/code", async (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    if (!codeOf.has(id)) codeOf.set(id, await d.chain.wasmHash(id));
    const wasmHash = codeOf.get(id) ?? null;
    return c.json({ wasmHash, release: wasmHash ? (d.verifiedBuilds[wasmHash] ?? null) : null });
  });

  /** What the test anchor sent on to bank accounts from this pot's payments. */
  app.get("/pots/:id/payouts", (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    return c.json(d.bank?.desk.payouts(id) ?? []);
  });

  app.get("/pots/:id/ledger", async (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    await d.look?.(id);
    const limit = Number(c.req.query("limit") ?? 50) || 50;
    const before = c.req.query("before");
    return c.json(d.store.ledger(id, limit, before && /^[0-9-]{1,40}$/.test(before) ? before : undefined));
  });

  app.get("/pots/:id/bills", async (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    // Without ?from, the latest 50 bills.
    const q = c.req.query("from");
    const from = q === undefined ? null : BigInt(Math.max(1, Number(q) || 1));
    return c.json(await d.bills(id, from, 50));
  });

  app.get("/pots/:id/proposals", async (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    return c.json(await d.proposals(id));
  });

  // ------------------------------------------------------------ lost phones

  const isMemberOf = (pot: string) => (addr: string) =>
    d.store.pot(pot)?.members.some((m) => m.addr === addr) ?? false;
  const withStatus = async (pot: string) => {
    const ledger = await d.latestLedger();
    return d.recovery.list(pot).map((r) => {
      if (r.status === "open" && ledger > r.expiration) {
        r.status = "expired";
        d.recovery.save(r);
      }
      return publicView(r);
    });
  };

  app.get("/pots/:id/recovery", async (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    return c.json({ helpers: d.store.helpers(id), requests: await withStatus(id) });
  });

  app.post("/pots/:id/recovery", async (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    if (!d.recoveryLimiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
    const ledger = await d.latestLedger();
    const check = checkNewRequest(await c.req.json().catch(() => null), {
      isMember: isMemberOf(id),
      verifier: d.webauthnVerifier,
      ledger,
    });
    if (!check.ok) return c.json({ error: check.error }, 400);
    const r = d.recovery.open(id, check.value, d.now(), await d.ipOf(c), ledger);
    return r.ok ? c.json(publicView(r.req), 201) : c.json({ error: r.error }, 429);
  });

  // The account a passkey opens, for a phone that has the passkey but not the
  // account (see births.ts).
  app.get("/passkeys/:passkey", async (c) => {
    const passkey = c.req.param("passkey");
    if (!d.births.opens(passkey)) await d.births.catchUp().catch(logged("new accounts"));
    const opens = d.births.opens(passkey);
    return opens ? c.json(opens) : c.json({ error: "no Carepot account has this passkey" }, 404);
  });

  // A member's phone names the transaction that made its account, before their
  // family can help with a new phone. Accounts made through this server are known already.
  app.post("/pots/:id/recovery/birth", async (c) => {
    const id = c.req.param("id");
    if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
    if (!d.recoveryLimiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
    const body = (await c.req.json().catch(() => null)) as {
      account?: unknown;
      birth?: { creationTransactionHash?: unknown };
    } | null;
    const account = body?.account;
    const tx = body?.birth?.creationTransactionHash;
    if (typeof account !== "string" || !isMemberOf(id)(account) || !account.startsWith("C"))
      return c.json({ error: "not a member's passkey account" }, 400);
    if (d.births.birth(account)) return c.json({ ok: true });
    if (typeof tx !== "string" || !/^[0-9a-f]{64}$/.test(tx))
      return c.json({ error: "bad transaction" }, 400);
    return (await d.births.read(tx)) === account
      ? c.json({ ok: true })
      : c.json({ error: "that transaction didn't make this account" }, 400);
  });

  app.get("/pots/:id/recovery/birth/:account", (c) => {
    const id = c.req.param("id");
    const account = c.req.param("account");
    if (!isMemberOf(id)(account)) return c.json({ error: "not a member" }, 404);
    const birth = d.births.birth(account);
    return c.json(birth ? [birth] : []);
  });

  // Requests being sent right now, so two helpers signing at once send it once.
  const sending = new Set<string>();
  app.post("/pots/:id/recovery/:rid/help", async (c) => {
    const id = c.req.param("id");
    const req = d.recovery.get(id, c.req.param("rid"));
    if (!req) return c.json({ error: "no such request" }, 404);
    if (!d.recoveryLimiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
    if (req.status !== "open") return c.json({ error: `this request is ${req.status}` }, 409);
    if ((await d.latestLedger()) > req.expiration) return c.json({ error: "this request is expired" }, 409);
    const keys = new Set(d.store.helpers(id).map((h) => h.key));
    const check = checkHelp(await c.req.json().catch(() => null), req, keys);
    if (!check.ok) return c.json({ error: check.error }, 400);
    if (sending.has(req.id)) return c.json({ error: "already being sent; try again in a minute" }, 409);
    sending.add(req.id);
    try {
      req.helps[check.value.helper] = { ...req.helps[check.value.helper], ...check.value.sigs };
      const rule = readyRule(req);
      if (rule) {
        try {
          for (const tx of assemble(req, rule)) {
            const r = await d.submit(tx.func, tx.auth);
            req.done++;
            req.hashes.push(r.hash ?? "");
            d.store.logRelay(
              "recovery",
              req.account,
              req.done === 1 ? "add_signer" : "remove_signer",
              r.hash ?? null,
              true,
            );
          }
          req.status = "recovered";
          req.error = null;
          const signer = newPasskey(req, d.webauthnVerifier);
          if (signer) await d.births.alsoOpens(signer, req.account).catch(logged("passkey"));
        } catch (e) {
          // Keep it open: another pair of helpers may still finish it.
          d.store.logRelay("recovery", req.account, null, null, false);
          req.error = (e as Error).message.slice(0, 200);
        }
      }
      d.recovery.save(req);
      return c.json(publicView(req));
    } finally {
      sending.delete(req.id);
    }
  });

  app.post(
    "/pots/:id/receipts",
    bodyLimit({
      maxSize: MAX_RECEIPT_BYTES,
      onError: (c) => c.json({ error: "the photo is too large" }, 413),
    }),
    async (c) => {
      const id = c.req.param("id");
      if (!d.store.pot(id)) return c.json({ error: "unknown pot" }, 404);
      if (!d.receiptLimiter.take(await d.ipOf(c))) return c.json({ error: "too many requests" }, 429);
      const r = d.receipts.put(id, Buffer.from(await c.req.arrayBuffer()));
      return r.ok ? c.json({ hash: r.hash }) : c.json({ error: r.error }, r.status);
    },
  );

  app.get("/pots/:id/receipts/:hash", (c) => {
    const bytes = d.receipts.get(c.req.param("id"), c.req.param("hash"));
    if (!bytes) return c.json({ error: "no such receipt" }, 404);
    return c.body(new Uint8Array(bytes), 200, {
      "content-type": "image/jpeg",
      "cache-control": "public, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'",
    });
  });

  app.post("/relay", async (c) => {
    if (!d.relayLimiter.take(await d.ipOf(c)))
      return c.json({ success: false, error: "too many requests" }, 429);
    const body = await c.req.json().catch(() => null);
    const check = checkRelay(body, {
      isPot: (id) => d.store.pot(id) !== null,
      isMember: (addr) => d.store.isMemberAnywhere(addr),
      accountWasmHash: d.accountWasmHash,
    });
    if (!check.ok) return c.json({ success: false, error: check.error }, 400);
    const { func, auth } = body as { func: string; auth: string[] };
    try {
      const r = await d.submit(func, auth);
      d.store.logRelay(check.kind, check.target, check.fn, r.hash ?? null, true);
      if (check.kind === "create-wallet") void d.births.catchUp().catch(logged("new accounts"));
      return c.json({
        success: true,
        data: { transactionId: r.transactionId, hash: r.hash, status: r.status },
      });
    } catch (e) {
      d.store.logRelay(check.kind, check.target, check.fn, null, false);
      return c.json({ success: false, error: String((e as Error).message).slice(0, 300) }, 502);
    }
  });

  // ------------------------------------------------------------ the demo

  app.get("/demo", (c) =>
    d.demo
      ? // A server first started a week after the example family's story can no longer read it.
        c.json({ ...d.demo.info, example: d.example && d.store.hasSeen(d.example) ? d.example : null })
      : c.json({ error: "no demo here" }, 404),
  );

  // Gives a visitor a family of their own, or the one they already have.
  app.post("/demo/start", async (c) => {
    const demo = d.demo;
    if (!demo) return c.json({ error: "no demo here" }, 404);
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b?.fresh && demo.families.holds(b?.pot, b?.token)) return c.json({ pot: b?.pot, token: b?.token });
    if (demo.families.ready() === 0)
      return demo.families.full()
        ? c.json(
            { error: "the demo has no more families today; the example family is still open to look at" },
            503,
          )
        : c.json({ waiting: true }, 202);
    if (!demo.startLimiter.take(await d.ipOf(c)))
      return c.json(
        { error: "you have had a lot of new families; use the one you have, or come back later" },
        429,
      );
    const family = demo.families.take();
    return family ? c.json(family, 201) : c.json({ waiting: true }, 202);
  });

  app.post("/demo/act", async (c) => {
    const demo = d.demo;
    if (!demo) return c.json({ success: false, error: "no demo here" }, 404);
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || !demo.families.holds(b.pot, b.token))
      return c.json({ success: false, error: "start a demo family first" }, 403);
    const pot = b.pot as string;
    const check = checkDemoAct(b, demo.info, {
      hasReceipt: (h) => d.receipts.has(pot, h),
      atAnchor: (addr) => addr === d.anchor?.account || !!d.bank?.desk.labels([addr])[addr],
    });
    if (!check.ok) return c.json({ success: false, error: check.error }, 400);
    if (!demo.limiter.take(await d.ipOf(c)))
      return c.json({ success: false, error: "too many demo actions, try again in a minute" }, 429);
    try {
      const r = await demo.act(pot, check.call);
      d.store.logRelay("demo-call", pot, check.call.method, r.hash ?? null, true);
      return c.json({ success: true, data: { hash: r.hash, status: r.status } });
    } catch (e) {
      d.store.logRelay("demo-call", pot, check.call.method, null, false);
      return c.json({ success: false, error: String((e as Error).message).slice(0, 300) }, 502);
    }
  });

  // A passkey account signs itself in at Stellar's test anchor. The demo's people can't: their keys are here.
  app.post("/demo/anchor", async (c) => {
    const demo = d.demo;
    if (!demo) return c.json({ error: "no demo here" }, 404);
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || !demo.families.holds(b.pot, b.token))
      return c.json({ error: "start a demo family first" }, 403);
    const who = demo.info.members.find((m) => m.addr === b.as && m.role === 0);
    if (!who) return c.json({ error: "only siblings add money in the demo" }, 400);
    if (!demo.limiter.take(await d.ipOf(c)))
      return c.json({ error: "too many demo actions, try again in a minute" }, 429);
    try {
      return c.json({ token: await demo.signInAtTestAnchor(b.pot as string, who.addr) });
    } catch (e) {
      logged("signing in at Stellar's test anchor")(e);
      const error = e instanceof AnchorTrouble ? e.message : "couldn't sign in at Stellar's test anchor";
      return c.json({ error }, 502);
    }
  });

  return app;
}
