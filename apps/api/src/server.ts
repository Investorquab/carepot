import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toUnits } from "@carepot/core";
import { type Change, Client } from "@carepot/pot-client";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { ChannelsClient } from "@openzeppelin/relayer-plugin-channels";
import { contract, Keypair, nativeToScVal, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Context } from "hono";
import { AnchorBoard, settle } from "./anchor.js";
import { type BillView, createApp, type ProposalView } from "./app.js";
import {
  classic,
  EURC,
  EURC_SAC,
  friendbot,
  getUsdc,
  horizon,
  server,
  TESTNET,
  USDC,
  USDC_SAC,
  waitFor,
} from "./chain.js";
import { Store } from "./db.js";
import { type DemoCall, type LoadedDemo, loadDemo, signDemoCall } from "./demo.js";
import { constructorArgs, type Draft, DraftBoard } from "./drafts.js";
import { checkRelay, Limiter } from "./forwarder.js";
import { cbnReader, Rates, REFLECTOR_CEX_TESTNET, reflectorReader } from "./fx.js";
import { pollOnce, registerPot, rpcChain } from "./indexer.js";
import { planKeeper } from "./keeper.js";
import { Receipts } from "./receipts.js";
import { RecoveryBoard } from "./recovery.js";
import { siteProof, siteVisitor } from "./site.js";

/** Settings, all from the environment. Secrets (the Channels key) are never logged. */
export function readConfig(env = process.env) {
  const list = (v: string | undefined) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    port: Number(env.PORT ?? 8787),
    dbPath: env.DB_PATH ?? "data/carepot.sqlite",
    channelsUrl: env.CHANNELS_URL ?? "https://channels.openzeppelin.com/testnet",
    channelsKey: env.CHANNELS_API_KEY ?? "",
    accountWasmHash:
      env.ACCOUNT_WASM_HASH ?? "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
    potWasmHashes: list(env.POT_WASM_HASHES),
    /**
     * The pot code new family pots are made from (already uploaded to the network).
     * Defaults to the first of POT_WASM_HASHES. Empty: families can't start pots here.
     */
    potDeployHash: env.POT_DEPLOY_HASH ?? list(env.POT_WASM_HASHES)[0] ?? "",
    /** Testnet only: let siblings in a USDC pot get test USDC from the app (TEST_MONEY=0 turns it off). */
    testMoney: env.TEST_MONEY !== "0",
    /** The pretend naira anchor (SEP-24) for testnet cash-outs (ANCHOR=0 turns it off). */
    anchor: env.ANCHOR !== "0",
    /** "hash=release page" pairs for pot code built by the release workflow. */
    verifiedBuilds: Object.fromEntries(
      list(env.VERIFIED_BUILDS).flatMap((p) => {
        const i = p.indexOf("=");
        return i > 0 ? [[p.slice(0, i), p.slice(i + 1)]] : [];
      }),
    ),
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
    seedPots: list(env.SEED_POTS),
    /** The demo family's testnet keys (git-ignored). Missing file: no demo. */
    demoFile: env.DEMO_FILE ?? "data/demo-keys.json",
    /** How often the demo keeper runs; 0 turns it off. */
    keeperMs: Number(env.KEEPER_MS ?? 10 * 60_000),
  };
}

export type Config = ReturnType<typeof readConfig>;

/** Runs `fn` up to `tries` times, waiting longer each time, for testnet's passing hiccups. */
async function retry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const msg = (e as Error).message;
      if (i >= tries || !/queue full|retry later|timeout|ECONNRESET|503|429/i.test(msg)) throw e;
      console.error(`[api] ${msg}; trying again`);
      await new Promise((r) => setTimeout(r, 3000 * i));
    }
  }
}

async function readBills(pot: string, fromId: bigint | null, limit: number): Promise<BillView[]> {
  const client = new Client({
    contractId: pot,
    rpcUrl: TESTNET.rpcUrl,
    networkPassphrase: TESTNET.passphrase,
  });
  let from = fromId;
  if (from === null) {
    const next = (await client.info()).result.next_bill_id;
    from = next > BigInt(limit) ? next - BigInt(limit) : 1n;
  }
  return client.bills({ from_id: from, limit }).then((r) =>
    r.result.map((b) => ({
      id: b.id.toString(),
      requester: b.requester,
      to: b.to,
      amount: b.amount.toString(),
      category: b.category,
      note: b.note,
      receipt: b.receipt ? Buffer.from(b.receipt).toString("hex") : null,
      status: b.status,
      reason: b.reason,
      approvals: b.approvals,
      createdAt: Number(b.created_at),
      settledAt: Number(b.settled_at),
    })),
  );
}

function changeView(c: Change): ProposalView["change"] {
  switch (c.tag) {
    case "SetLimits":
      return {
        kind: "limits",
        member: c.values[0],
        day: c.values[1].toString(),
        period: c.values[2].toString(),
      };
    case "SetWeight":
      return { kind: "weight", member: c.values[0], weight: c.values[1] };
    case "TrustPayee":
      return { kind: "trust", payee: c.values[0], name: c.values[1], limit: c.values[2].toString() };
    case "SetPayeeLimit":
      return { kind: "payeelim", payee: c.values[0], limit: c.values[1].toString() };
    case "SetEmergencyWait":
      return { kind: "emwait", secs: Number(c.values[0]) };
    case "RemovePayee":
      return { kind: "untrust", payee: c.values[0] };
    case "SetReserve":
      return { kind: "reserve", amount: c.values[0].toString() };
    case "SetApprovals":
      return { kind: "approvals", n: c.values[0] };
    case "AddMember":
      return { kind: "add", member: c.values[0].addr, name: c.values[0].name, role: c.values[0].role };
    case "RemoveMember":
      return { kind: "remove", member: c.values[0] };
  }
}

/** The last 20 proposals, newest last. */
async function readProposals(pot: string): Promise<ProposalView[]> {
  const client = new Client({
    contractId: pot,
    rpcUrl: TESTNET.rpcUrl,
    networkPassphrase: TESTNET.passphrase,
  });
  const next = (await client.info()).result.next_proposal_id;
  if (next <= 1n) return [];
  const from = next > 20n ? next - 20n : 1n;
  const r = await client.proposals({ from_id: from, limit: 20 });
  return r.result.map((p) => ({
    id: p.id.toString(),
    by: p.by,
    change: changeView(p.change),
    yes: p.yes,
    no: p.no,
    status: p.status,
    createdAt: Number(p.created_at),
    closesAt: Number(p.closes_at),
    settledAt: Number(p.settled_at),
  }));
}

const DEMO_RECEIPTS = fileURLToPath(new URL("../demo-receipts/", import.meta.url));

export async function start(cfg: Config) {
  if (cfg.dbPath !== ":memory:") mkdirSync(dirname(cfg.dbPath), { recursive: true });
  const store = new Store(cfg.dbPath);
  const receipts = new Receipts(cfg.dbPath === ":memory:" ? null : join(dirname(cfg.dbPath), "receipts"));
  const chain = rpcChain(server, TESTNET.rpcUrl, TESTNET.passphrase);
  if (!cfg.channelsKey) throw new Error("CHANNELS_API_KEY is not set");
  const channels = new ChannelsClient({ baseUrl: cfg.channelsUrl, apiKey: cfg.channelsKey });

  const caller = (c: Context) => {
    if (cfg.trustProxy) {
      const fwd = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
      if (fwd) return fwd;
    }
    return getConnInfo(c).remote.address ?? "unknown";
  };
  const visitor = siteVisitor(cfg.trustedSite ? siteProof(cfg.trustedSite) : null);
  const ipOf = async (c: Context) => (await visitor(c)) ?? caller(c);

  const submit = async (func: string, auth: string[]) => {
    const r = await channels.submitSorobanTransaction({ func, auth });
    return {
      hash: r.hash ?? undefined,
      status: r.status ?? undefined,
      transactionId: r.transactionId ?? undefined,
    };
  };

  let demo: LoadedDemo | null = null;
  // Made-up receipts for the keeper's food runs, stored for the demo pot.
  const foodReceipts: (string | undefined)[] = [];
  if (cfg.demoFile && existsSync(cfg.demoFile)) {
    try {
      const file = cfg.demoFile;
      // Testnet RPC sometimes turns requests away for a moment ("queue full"); try a few times.
      const d = await retry(async () => {
        const x = await loadDemo(file, async (pot) => (await chain.potInfo(pot)).members);
        if (!store.pot(x.info.pot))
          await registerPot(store, chain, x.info.pot, cfg.potWasmHashes, x.fromLedger);
        return x;
      });
      demo = d;
      console.log(`[api] demo family pot ${d.info.pot}`);
      for (let i = 0; existsSync(join(DEMO_RECEIPTS, `food-${i}.jpg`)); i++) {
        const r = receipts.put(d.info.pot, readFileSync(join(DEMO_RECEIPTS, `food-${i}.jpg`)));
        foodReceipts.push(r.ok ? r.hash : undefined);
      }
    } catch (e) {
      console.error("[api] demo off:", (e as Error).message);
    }
  }
  const act = async (call: DemoCall) => {
    if (!demo) throw new Error("no demo");
    const kp = demo.keys.get(call.signer);
    if (!kp) throw new Error("not a demo member");
    const signed = await signDemoCall(demo.info.pot, call, kp, {
      rpcUrl: TESTNET.rpcUrl,
      passphrase: TESTNET.passphrase,
    });
    // The same checks a wallet's request gets.
    const check = checkRelay(signed, {
      isPot: (id) => id === demo?.info.pot,
      isMember: () => false,
      accountWasmHash: cfg.accountWasmHash,
    });
    if (!check.ok) throw new Error(check.error);
    return submit(signed.func, signed.auth);
  };

  const drafts = new DraftBoard(store.db);
  drafts.recover();
  /**
   * Creates a family pot from a draft everyone agreed to. A throwaway testnet
   * key, funded by Friendbot, deploys it: the contract has no admin, so the
   * deployer gets no power over the pot. (On mainnet the organiser's own
   * account would deploy it.)
   */
  const createPot = async (d: Draft) => {
    if (!cfg.potDeployHash) throw new Error("POT_DEPLOY_HASH is not set");
    const deployer = Keypair.random();
    await friendbot(deployer.publicKey());
    const tx = await Client.deploy(constructorArgs(d, d.token === "EURC" ? EURC_SAC : USDC_SAC), {
      rpcUrl: TESTNET.rpcUrl,
      networkPassphrase: TESTNET.passphrase,
      publicKey: deployer.publicKey(),
      ...contract.basicNodeSigner(deployer, TESTNET.passphrase),
      wasmHash: cfg.potDeployHash,
    });
    const sent = await tx.signAndSend();
    const hash = sent.sendTransactionResponse?.hash ?? "";
    const fromLedger = (await waitFor(hash)).ledger;
    console.log(`[drafts] created pot ${sent.result.options.contractId} for draft ${d.id}`);
    return { pot: sent.result.options.contractId, fromLedger };
  };
  /** Testnet only: buys 50 test USDC on the testnet DEX with a Friendbot account and sends it. */
  // Testnet sometimes drops a transaction; try the whole thing once more before giving up.
  const testMoney = async (addr: string) => {
    try {
      return await testMoneyOnce(addr);
    } catch (e) {
      console.error("[testnet] money, trying again:", (e as Error).message);
      return testMoneyOnce(addr);
    }
  };
  const testMoneyOnce = async (addr: string) => {
    const kp = Keypair.random();
    await friendbot(kp.publicKey());
    await getUsdc(kp, "50");
    const acct = await server.getAccount(kp.publicKey());
    let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: TESTNET.passphrase })
      .addOperation(
        Operation.invokeContractFunction({
          contract: USDC_SAC,
          function: "transfer",
          args: [
            nativeToScVal(kp.publicKey(), { type: "address" }),
            nativeToScVal(addr, { type: "address" }),
            nativeToScVal(toUnits("50"), { type: "i128" }),
          ],
        }),
      )
      .setTimeout(60)
      .build();
    tx = await server.prepareTransaction(tx);
    tx.sign(kp);
    const s = await server.sendTransaction(tx);
    await waitFor(s.hash);
    return { hash: s.hash, amount: "50" };
  };

  // The pretend anchor's testnet account: made once, kept next to the database.
  let anchorAccount: string | null = null;
  const anchorBoard = new AnchorBoard(store.db);
  if (cfg.anchor) {
    try {
      const file = cfg.dbPath === ":memory:" ? null : join(dirname(cfg.dbPath), "anchor-key.json");
      let kp: Keypair | null = null;
      if (file && existsSync(file)) kp = Keypair.fromSecret(JSON.parse(readFileSync(file, "utf8")).secret);
      if (!kp) {
        kp = Keypair.random();
        await friendbot(kp.publicKey());
        await classic(kp, [Operation.changeTrust({ asset: USDC }), Operation.changeTrust({ asset: EURC })]);
        if (file) writeFileSync(file, `${JSON.stringify({ secret: kp.secret() })}\n`, { mode: 0o600 });
      }
      anchorAccount = kp.publicKey();
      console.log(`[anchor] pretend naira anchor ${anchorAccount}`);
      // In the demo, the anchor is one more place the demo family may pay.
      if (demo && !demo.info.payees.some((p) => p.addr === anchorAccount))
        demo.info.payees.push({ name: "Naira cash-out (test anchor)", addr: anchorAccount });
    } catch (e) {
      console.error("[anchor] off:", (e as Error).message);
    }
  }
  const rates = new Rates(
    reflectorReader(server, TESTNET.passphrase),
    cfg.ngnPerUsd,
    5 * 60_000,
    Date.now,
    cfg.cbnRates ? cbnReader() : null,
    12 * 3600_000,
    reflectorReader(server, TESTNET.passphrase, REFLECTOR_CEX_TESTNET),
    (m) => console.log(`[fx] ${m}`),
  );

  const app = createApp({
    anchor: anchorAccount
      ? {
          account: anchorAccount,
          ...(cfg.publicUrl ? { publicUrl: cfg.publicUrl } : {}),
          board: anchorBoard,
          limiter: new Limiter(20, 2000),
          potAsset: (pot) => {
            const t = store.pot(pot)?.token;
            return t === USDC_SAC ? "USDC" : t === EURC_SAC ? "EURC" : null;
          },
          isSpender: (pot, addr) =>
            !!store.pot(pot)?.members.some((m) => m.addr === addr && (m.role === 1 || m.role === 2)),
          ngnPer: async (asset) => {
            const r = await rates.get();
            const ngn = r.NGN?.perUsd;
            const base = asset === "EURC" ? r.EUR?.perUsd : 1;
            return ngn && base ? ngn / base : null;
          },
          now: Date.now,
        }
      : undefined,
    drafts: {
      board: drafts,
      limiter: new Limiter(20, 2000),
      create: createPot,
      ...(cfg.testMoney ? { testMoney } : {}),
    },
    store,
    chain,
    rates,
    bills: readBills,
    proposals: readProposals,
    submit,
    accountWasmHash: cfg.accountWasmHash,
    potWasmHashes: cfg.potWasmHashes,
    verifiedBuilds: cfg.verifiedBuilds,
    relayLimiter: new Limiter(20, 2000),
    recovery: new RecoveryBoard(store.db),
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
    demo: demo ? { info: demo.info, act, limiter: new Limiter(6, 300) } : undefined,
  });

  // Pots to index from the start, as "id" or "id:fromLedger" (the demo family).
  for (const entry of cfg.seedPots) {
    const [id, from] = entry.split(":");
    if (!id || store.pot(id)) continue;
    try {
      await registerPot(store, chain, id, cfg.potWasmHashes, from ? Number(from) : undefined);
      console.log(`[api] indexing pot ${id}`);
    } catch (e) {
      console.error(`[api] could not add pot ${id}:`, (e as Error).message);
    }
  }

  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      try {
        const n = await pollOnce(store, chain);
        if (n) console.log(`[indexer] ${n} new events`);
      } catch (e) {
        console.error("[indexer]", (e as Error).message);
      }
      await new Promise((r) => setTimeout(r, cfg.pollMs));
    }
  };
  void loop();

  let lastRoutine: string | null = null;
  const keeper = async () => {
    if (!demo) return;
    const pot = new Client({
      contractId: demo.info.pot,
      rpcUrl: TESTNET.rpcUrl,
      networkPassphrase: TESTNET.passphrase,
    });
    const parent = demo.info.members.find((m) => m.role === 1);
    if (!parent) return;
    const next = Number((await pot.info()).result.next_bill_id);
    const bills =
      next > 1 ? (await pot.bills({ from_id: BigInt(Math.max(1, next - 50)), limit: 50 })).result : [];
    const siblings = await Promise.all(
      demo.info.members
        .filter((m) => m.role === 0)
        .map(async (m) => {
          const a = await horizon.loadAccount(m.addr);
          const b = a.balances.find(
            (x) => "asset_code" in x && x.asset_code === USDC.code && x.asset_issuer === USDC.issuer,
          );
          return { addr: m.addr, usdc: BigInt(Math.round(Number(b?.balance ?? 0) * 1e7)) };
        }),
    );
    const plan = planKeeper(
      {
        balance: (await pot.balance()).result,
        held: bills.filter((b) => b.status === 0).map((b) => ({ id: b.id, requester: b.requester })),
        parentDayLeft: await pot
          .allowance({ who: parent.addr })
          .then(({ result: a }) => (a.day_left < a.period_left ? a.day_left : a.period_left)),
        siblings,
        day: new Date().toISOString().slice(0, 10),
        lastRoutine,
        foodReceipts,
      },
      demo.info,
    );
    for (const addr of plan.refill) {
      const kp = demo.keys.get(addr);
      if (kp) await getUsdc(kp, "60");
    }
    for (const call of plan.calls) {
      const r = await act(call);
      store.logRelay("demo-keeper", demo.info.pot, call.method, r.hash ?? null, true);
      await new Promise((res) => setTimeout(res, 8000));
    }
    if (plan.routine) lastRoutine = new Date().toISOString().slice(0, 10);
    if (plan.calls.length) console.log(`[keeper] ${plan.calls.map((c) => c.method).join(", ")}`);
  };
  const keeperLoop = async () => {
    while (!stopped && demo && cfg.keeperMs > 0) {
      try {
        await keeper();
      } catch (e) {
        console.error("[keeper]", (e as Error).message);
      }
      await new Promise((r) => setTimeout(r, cfg.keeperMs));
    }
  };
  void keeperLoop();

  // The pretend anchor watches the pot's bills for the payments it is owed.
  const anchorLoop = async () => {
    while (!stopped && anchorAccount) {
      try {
        for (const w of anchorBoard.open()) {
          const bills = w.status === "pending_user_transfer_start" ? await readBills(w.pot, null, 30) : [];
          const next = settle(w, bills, anchorAccount, Date.now(), anchorBoard.billsTaken(w.pot, w.id));
          if (next !== w) {
            anchorBoard.save(next);
            if (next.status !== w.status) console.log(`[anchor] ${w.id.slice(0, 8)} ${next.status}`);
          }
        }
      } catch (e) {
        console.error("[anchor]", (e as Error).message);
      }
      await new Promise((r) => setTimeout(r, 8000));
    }
  };
  void anchorLoop();

  const http = serve({ fetch: app.fetch, port: cfg.port });
  console.log(`[api] listening on ${cfg.port}`);
  return {
    store,
    app,
    /** Runs the demo keeper once (for tests and scripts). */
    keeper,
    stop: () => {
      stopped = true;
      http.close();
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await start(readConfig());
}
