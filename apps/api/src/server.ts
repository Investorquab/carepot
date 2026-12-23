import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { RawEvent } from "@carepot/core";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { ChannelsClient } from "@openzeppelin/relayer-plugin-channels";
import { Address, nativeToScVal, Operation, type rpc } from "@stellar/stellar-sdk";
import type { Context } from "hono";
import { once, open, ownKeys, topUp } from "./accounts.js";
import { AnchorBoard, settle } from "./anchor.js";
import { createApp } from "./app.js";
import { BankDesk } from "./bank.js";
import { Bell } from "./bell.js";
import { Births } from "./births.js";
import {
  ask,
  contractExists,
  EURC,
  EURC_SAC,
  hostCall,
  retry,
  server,
  TESTNET,
  transfer,
  USDC,
  USDC_SAC,
  whyOf,
} from "./chain.js";
import { Store } from "./db.js";
import { type DemoCall, type DemoInfo, signDemoCall } from "./demo.js";
import { constructorArgs, DraftBoard } from "./drafts.js";
import {
  CAST,
  type Cast,
  Families,
  GIFTS,
  makeFamily,
  SHOPS,
  type Shop,
  shopsAt,
  TAXI,
  WHO,
} from "./families.js";
import { checkRelay, Limiter } from "./forwarder.js";
import { cbnReader, Rates, REFLECTOR_CEX_TESTNET, reflectorReader } from "./fx.js";
import { registerPot, rpcChain, Watcher } from "./indexer.js";
import { Collector } from "./monthly.js";
import { passkeysOf } from "./passkey.js";
import { Payers } from "./payers.js";
import { createPot, putCode, readBills, readProposals, shared } from "./pots.js";
import { Receipts } from "./receipts.js";
import { RecoveryBoard } from "./recovery.js";
import { readReleases, wasmPath } from "./releases.js";
import { siteProof, siteVisitor } from "./site.js";
import { submitter } from "./submit.js";
import { customerOf, signInAtTestAnchor } from "./testanchor.js";

/** Settings, all from the environment. Secrets (the Channels key) are never logged. */
export function readConfig(from: Record<string, string | undefined> = process.env) {
  // A setting left empty in the .env file is a setting left out.
  const env = Object.fromEntries(Object.entries(from).filter(([, v]) => v)) as Record<
    string,
    string | undefined
  >;
  const list = (v: string | undefined) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  const { pot: releases, example } = readReleases();
  return {
    port: Number(env.PORT ?? 8787),
    dbPath: env.DB_PATH ?? "data/carepot.sqlite",
    channelsUrl: env.CHANNELS_URL ?? "https://channels.openzeppelin.com/testnet",
    /** Empty: the server pays the network fees itself, from accounts Friendbot funds. */
    channelsKey: env.CHANNELS_API_KEY ?? "",
    accountWasmHash:
      env.ACCOUNT_WASM_HASH ?? "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
    /** Pot code this server accepts: every release in contracts/releases, and any more listed here. */
    potWasmHashes: [...new Set([...releases.map((r) => r.wasm), ...list(env.POT_WASM_HASHES)])],
    /** The pot code new family pots are made from: the newest release. */
    potDeployHash: env.POT_DEPLOY_HASH ?? releases[0]?.wasm ?? "",
    /** Testnet only: let siblings in a USDC pot get test USDC from the app (TEST_MONEY=0 turns it off). */
    testMoney: env.TEST_MONEY !== "0",
    /** The test naira anchor: bank payees, bank pay-ins and cash-outs (ANCHOR=0 turns it off, and the demo with it). */
    anchor: env.ANCHOR !== "0",
    /** "hash=release page" pairs for pot code built by the release workflow. */
    verifiedBuilds: Object.fromEntries([
      ...releases.flatMap((r) => (r.page ? [[r.wasm, r.page]] : [])),
      ...list(env.VERIFIED_BUILDS).flatMap((p) => {
        const i = p.indexOf("=");
        return i > 0 ? [[p.slice(0, i), p.slice(i + 1)]] : [];
      }),
    ]) as Record<string, string>,
    webauthnVerifier: env.WEBAUTHN_VERIFIER ?? "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
    ngnPerUsd: env.NGN_PER_USD ? Number(env.NGN_PER_USD) : null,
    /** Read the naira rate from the Central Bank of Nigeria (set CBN_RATES=0 to turn off). */
    cbnRates: env.CBN_RATES !== "0",
    allowedOrigins: list(env.ALLOWED_ORIGINS ?? "http://localhost:5173"),
    trustProxy: env.TRUST_PROXY === "1",
    /** The Vercel project ("team/project") whose /api function may tell us a visitor's IP. */
    trustedSite: env.TRUSTED_SITE ?? "",
    /** Where the public reaches this server, e.g. https://carepot.vercel.app/api. Used in anchor links. */
    publicUrl: (env.PUBLIC_URL ?? "").replace(/\/+$/, ""),
    pollMs: Number(env.POLL_MS ?? 5000),
    maxPots: Number(env.MAX_POTS ?? 50),
    /** Pots to follow from the start, as "id" or "id:fromLedger". */
    seedPots: list(env.SEED_POTS),
    /** A finished family pot to show as an example, as "id:fromLedger". */
    example: env.EXAMPLE_POT ?? (example ? `${example.pot}:${example.fromLedger}` : ""),
    /** The demo: a family pot of their own for every visitor (DEMO=0 turns it off). */
    demo: env.DEMO !== "0",
    /** How many demo families to keep ready, and the most to make in a day. */
    demoReady: Number(env.DEMO_READY ?? 3),
    demoPerDay: Number(env.DEMO_PER_DAY ?? 300),
    /** Push services to accept besides the browsers' own. Only the end-to-end runs add one. */
    pushServices: [] as string[],
  };
}

export type Config = ReturnType<typeof readConfig>;

const REPO = "https://github.com/Investorquab/carepot";
const MARKET_RECEIPT = fileURLToPath(new URL("../demo-receipts/market.jpg", import.meta.url));

export async function start(cfg: Config) {
  const dataDir = cfg.dbPath === ":memory:" ? null : dirname(cfg.dbPath);
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const store = new Store(cfg.dbPath);
  const receipts = new Receipts(dataDir && join(dataDir, "receipts"));
  const chain = rpcChain(server, TESTNET.rpcUrl, TESTNET.passphrase);
  const bell = new Bell(store.db, {
    site: cfg.publicUrl ? new URL(cfg.publicUrl).origin : REPO,
    bills: (pot) => retry(() => readBills(pot, null, 50), 3, 500),
    perUsd: async () =>
      Object.fromEntries(Object.entries(await rates.get()).map(([code, r]) => [code, r.perUsd])),
  });
  const watcher = new Watcher(store, chain, cfg.pollMs, Date.now, bell);

  // ------------------------------------------------ whose request is it
  const caller = (c: Context) => {
    if (cfg.trustProxy) {
      const fwd = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
      if (fwd) return fwd;
    }
    return getConnInfo(c).remote.address ?? "unknown";
  };
  const visitor = siteVisitor(cfg.trustedSite ? siteProof(cfg.trustedSite) : null);
  const ipOf = async (c: Context) => (await visitor(c)) ?? caller(c);

  // ------------------------------------------------ sending transactions
  const keys = ownKeys(dataDir);
  const payers = new Payers(
    keys.payers,
    once(async () => {
      await Promise.all(keys.payers.map((k) => open(k)));
    }),
  );
  const channels = cfg.channelsKey
    ? new ChannelsClient({ baseUrl: cfg.channelsUrl, apiKey: cfg.channelsKey })
    : null;
  if (!channels) console.log("[api] no CHANNELS_API_KEY: paying network fees from our own testnet accounts");
  const bills = shared(
    (pot: string, from: bigint | null, limit: number) => retry(() => readBills(pot, from, limit), 3, 500),
    1500,
  );
  const proposals = shared((pot: string) => retry(() => readProposals(pot), 3, 500), 1500);
  const pay = submitter(channels, payers);
  const submit = async (func: string, auth: string[]) => {
    try {
      return await pay(func, auth);
    } finally {
      bills.forget();
      proposals.forget();
    }
  };
  /** The code new pots are made from. Uploaded again if the network has lost it (testnet is reset now and then). */
  const potCode = once(async () => {
    const release = readReleases().pot.find((r) => r.wasm === cfg.potDeployHash);
    const file = release && wasmPath(release);
    if (await putCode(payers, cfg.potDeployHash, () => (file ? readFileSync(file) : null)))
      console.log(`[api] uploaded the pot code ${release?.version}`);
  });

  // ------------------------------------------------ the test anchor and its bank
  const rates = new Rates(
    reflectorReader(),
    cfg.ngnPerUsd,
    5 * 60_000,
    Date.now,
    cfg.cbnRates ? cbnReader() : null,
    12 * 3600_000,
    reflectorReader(REFLECTOR_CEX_TESTNET),
    (m) => console.log(`[fx] ${m}`),
  );
  const ngnPer = async (asset: "USDC" | "EURC") => {
    const r = await rates.get();
    const ngn = r.NGN?.perUsd;
    const base = asset === "EURC" ? r.EUR?.perUsd : 1;
    return ngn && base ? ngn / base : null;
  };
  const potAsset = (pot: string) => {
    const t = store.pot(pot)?.token;
    return t === USDC_SAC ? "USDC" : t === EURC_SAC ? "EURC" : null;
  };
  const anchor = keys.anchor.publicKey();
  const anchorBoard = new AnchorBoard(store.db);
  const desk = new BankDesk(store.db, anchor, Buffer.from(keys.anchor.rawSecretKey()));
  const anchorReady = once(async () => {
    await open(keys.anchor, [USDC, EURC]);
    await topUp(anchor, 300, "3000");
  });
  /** Test USDC from the anchor's account, which tops itself up on the testnet DEX. */
  const sendUsdc = async (to: string, usdc: string) => {
    await anchorReady();
    const { hash } = await payers.send(transfer(USDC_SAC, anchor, to, usdc), [keys.anchor]);
    void topUp(anchor, 300, "3000").catch((e) => console.error("[anchor]", (e as Error).message));
    return { hash };
  };

  // ------------------------------------------------ the demo families
  const cast: Cast = {
    people: keys.people,
    shops: shopsAt((bank, number) => desk.addressFor(bank, number)),
    taxi: keys.taxi.publicKey(),
  };
  const demoInfo: DemoInfo = {
    members: WHO.map((w) => ({ name: CAST[w].name, addr: keys.people[w].publicKey(), role: CAST[w].role })),
    payees: [
      ...(Object.keys(SHOPS) as Shop[]).map((s) => ({ name: SHOPS[s].name, addr: cast.shops[s] })),
      { name: TAXI, addr: cast.taxi },
    ],
  };
  const peopleReady = once(async () => {
    await Promise.all([
      anchorReady(),
      open(keys.taxi, [USDC]),
      ...WHO.map((w) => open(keys.people[w], [USDC])),
    ]);
  });
  const familyWithMoney = async () => {
    await Promise.all([peopleReady(), potCode()]);
    await Promise.all(
      (Object.keys(GIFTS) as (keyof typeof GIFTS)[]).map((w) =>
        topUp(keys.people[w].publicKey(), 300, "2000"),
      ),
    );
    return makeFamily({
      payers,
      cast,
      wasmHash: cfg.potDeployHash,
      receiptFor: (pot) => {
        const r = receipts.put(pot, readFileSync(MARKET_RECEIPT));
        return r.ok ? r.hash : undefined;
      },
    });
  };
  const families =
    cfg.demo && cfg.anchor
      ? new Families(
          store.db,
          async () => {
            const { pot, fromLedger } = await familyWithMoney();
            await registerPot(store, chain, pot, cfg.potWasmHashes, fromLedger, true);
            await watcher.look(pot);
            return pot;
          },
          { ready: cfg.demoReady, perDay: cfg.demoPerDay },
        )
      : null;
  const keyOf = (member: string) => {
    const kp = WHO.map((w) => keys.people[w]).find((k) => k.publicKey() === member);
    if (!kp) throw new Error("not a demo member");
    return kp;
  };
  /** Signs a visitor's action as the member they chose, then gives it the checks a wallet's request gets. */
  const act = async (pot: string, call: DemoCall) => {
    const kp = keyOf(call.signer);
    const signed = await signDemoCall(pot, call, kp, {
      rpcUrl: TESTNET.rpcUrl,
      passphrase: TESTNET.passphrase,
    });
    const check = checkRelay(signed, {
      isPot: (id) => id === pot,
      isMember: () => false,
      accountWasmHash: cfg.accountWasmHash,
    });
    if (!check.ok) throw new Error(check.error);
    return submit(signed.func, signed.auth);
  };

  const drafts = new DraftBoard(store.db);
  drafts.recover();
  const app = createApp({
    ...(cfg.anchor
      ? {
          anchor: {
            account: anchor,
            ...(cfg.publicUrl ? { publicUrl: cfg.publicUrl } : {}),
            board: anchorBoard,
            limiter: new Limiter(20, 2000),
            potAsset,
            isSpender: (pot: string, addr: string) =>
              !!store.pot(pot)?.members.some((m) => m.addr === addr && (m.role === 1 || m.role === 2)),
            ngnPer,
            now: Date.now,
          },
          bank: {
            desk,
            limiter: new Limiter(20, 2000),
            potAsset,
            isDepositId: (pot: string, id: bigint) =>
              !!store.pot(pot)?.members.some((m) => BigInt(m.muxId) === id),
            perUsd: async (currency: string) =>
              (await rates.get())[currency as "GBP" | "EUR" | "CAD"]?.perUsd ?? null,
            send: sendUsdc,
            now: Date.now,
          },
        }
      : {}),
    drafts: {
      board: drafts,
      limiter: new Limiter(20, 2000),
      create: async (d) => {
        await potCode();
        const args = constructorArgs(d, d.token === "EURC" ? EURC_SAC : USDC_SAC);
        const made = await createPot(payers, cfg.potDeployHash, args);
        console.log(`[drafts] created pot ${made.pot} for draft ${d.id}`);
        return made;
      },
      ...(cfg.testMoney
        ? { testMoney: async (addr: string) => ({ ...(await sendUsdc(addr, "50")), amount: "50" }) }
        : {}),
    },
    store,
    chain,
    rates,
    bills,
    proposals,
    submit,
    look: (pot) => watcher.look(pot),
    accountWasmHash: cfg.accountWasmHash,
    potWasmHashes: cfg.potWasmHashes,
    verifiedBuilds: cfg.verifiedBuilds,
    relayLimiter: new Limiter(20, 2000),
    recovery: new RecoveryBoard(store.db),
    births: new Births(store.db, { hostCall, exists: contractExists }, cfg.accountWasmHash),
    webauthnVerifier: cfg.webauthnVerifier,
    latestLedger: async () => (await server.getLatestLedger()).sequence,
    recoveryLimiter: new Limiter(6, 300),
    receipts,
    receiptLimiter: new Limiter(10, 500),
    writeLimiter: new Limiter(5, 200),
    maxPots: cfg.maxPots,
    allowedOrigins: cfg.allowedOrigins,
    ipOf,
    viaSite: async (c) => (await visitor(c)) !== null,
    now: Date.now,
    phones: {
      bell,
      limiter: new Limiter(20, 5000, Date.now, 200),
      passkeys: passkeysOf,
      services: cfg.pushServices,
    },
    example: cfg.example.split(":")[0] || null,
    ...(families
      ? {
          demo: {
            info: demoInfo,
            families,
            act,
            signInAtTestAnchor: async (pot: string, who: string) =>
              signInAtTestAnchor(keyOf(who), customerOf(pot)),
            limiter: new Limiter(20, 5000, Date.now, 500),
            startLimiter: new Limiter(4, cfg.demoPerDay, Date.now, 25),
          },
        }
      : {}),
  });

  // Pots to follow from the start: the example family (ours, like the demo's) and any in SEED_POTS.
  const [example] = cfg.example.split(":");
  if (example) receipts.put(example, readFileSync(MARKET_RECEIPT));
  for (const entry of [cfg.example, ...cfg.seedPots]) {
    const [id, from] = entry.split(":");
    if (!id || store.pot(id)) continue;
    try {
      await registerPot(store, chain, id, cfg.potWasmHashes, from ? Number(from) : undefined, id === example);
      console.log(`[api] following pot ${id}`);
    } catch (e) {
      console.error(`[api] could not add pot ${id}:`, (e as Error).message);
    }
  }

  // ------------------------------------------------ what runs in the background
  let stopped = false;
  const every = (name: string, ms: number, round: () => Promise<unknown>) => {
    void (async () => {
      while (!stopped) {
        await round().catch((e) => console.error(`[${name}]`, whyOf(e).slice(0, 300)));
        await new Promise((r) => setTimeout(r, ms));
      }
    })();
  };
  every("indexer", cfg.pollMs, () => watcher.round());
  const collector = new Collector({
    pots: () => store.pots(),
    holds: async (token, who) =>
      (await retry(() => ask<bigint>(token, "balance", new Address(who).toScVal()))) ?? 0n,
    collect: (pot, from) =>
      payers.send(
        Operation.invokeContractFunction({
          contract: pot,
          function: "collect",
          args: [new Address(from).toScVal()],
        }),
      ),
    refresh: async (pot) => store.addPot(await retry(() => chain.potInfo(pot)), 0),
    missed: (pot, m, has) => bell.missed(pot, m, has),
    now: Date.now,
  });
  every("monthly", 3 * cfg.pollMs, () => collector.round());
  if (families) every("demo", 3000, async () => families.tend());
  if (cfg.anchor) {
    // Cash-outs (SEP-24): the anchor looks for the payments it is owed among the pot's bills.
    every("anchor", 8000, async () => {
      for (const w of anchorBoard.open()) {
        const found = w.status === "pending_user_transfer_start" ? await bills(w.pot, null, 30) : [];
        const next = settle(w, found, anchor, Date.now(), anchorBoard.billsTaken(w.pot, w.id));
        if (next !== w) anchorBoard.save(next);
      }
    });
    // Bank payees: every payment into the anchor's account that carries a bank account's id is sent on.
    const paidToAnchor: rpc.Server.GetEventsRequest["filters"] = [
      {
        type: "contract",
        contractIds: [USDC_SAC, EURC_SAC],
        topics: [
          [
            nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"),
            "*",
            new Address(anchor).toScVal().toXDR("base64"),
            "**",
          ],
        ],
      },
    ];
    every("bank", cfg.pollMs, async () => {
      const latest = await chain.latestLedger();
      const from = desk.nextLedger();
      // The first time there is nothing to catch up on; after a week away the network has forgotten the rest.
      const startLedger = from === null || latest - from > 100_000 ? latest : from;
      const events: RawEvent[] = [];
      let page = await chain.events({ startLedger, filters: paidToAnchor, limit: 100 });
      events.push(...page.events);
      while (page.events.length === 100 && page.cursor) {
        page = await chain.events({ cursor: page.cursor, filters: paidToAnchor, limit: 100 });
        events.push(...page.events);
      }
      if (events.length) {
        const usd = await ngnPer("USDC");
        const eur = await ngnPer("EURC");
        if (!usd) throw new Error("no naira rate, so the payouts wait");
        const n = desk.payOut(events, (asset) => (asset === "EURC" ? (eur ?? usd) : usd));
        if (n) console.log(`[bank] sent on ${n} payment${n === 1 ? "" : "s"} (no real naira)`);
      }
      desk.setNextLedger(Math.max(startLedger, page.latestLedger));
    });
  }

  const http = serve({ fetch: app.fetch, port: cfg.port });
  console.log(`[api] listening on ${cfg.port}`);
  return {
    store,
    app,
    keys,
    /** Makes a family with the demo's people without giving it to anyone (for the example pot and scripts). */
    makeFamily: familyWithMoney,
    stop: () => {
      stopped = true;
      http.close();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await start(readConfig());
}
