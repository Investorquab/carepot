// Live check of the demo family through the real API: GET /demo, demo actions
// signed with the server-held testnet keys and sent through OZ Channels, and the
// keeper. Needs data/demo-keys.json from `pnpm seed:demo`. Prints no secrets.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { waitFor } from "../src/chain.js";
import { readConfig, start } from "../src/server.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const wasmHash = createHash("sha256")
  .update(readFileSync(`${root}contracts/target/wasm32v1-none/release/carepot_pot.wasm`))
  .digest("hex");
const log = (...a: unknown[]) => console.log("[demo]", ...a);
const failures: string[] = [];
const check = (what: string, ok: boolean, detail = "") => {
  log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures.push(what);
};

const gen = (await (await fetch("https://channels.openzeppelin.com/testnet/gen")).json()) as Record<
  string,
  string
>;
const channelsKey = gen.apiKey ?? gen.api_key ?? gen.key ?? gen.token;
if (!channelsKey) throw new Error("no Channels key");
const PORT = 5194;
const API = `http://localhost:${PORT}`;
const api = await start({
  ...readConfig({}),
  port: PORT,
  dbPath: ":memory:",
  channelsKey,
  potWasmHashes: [wasmHash],
  demoFile: fileURLToPath(new URL("../data/demo-keys.json", import.meta.url)),
  keeperMs: 0,
  pollMs: 2000,
});

const demo = (await (await fetch(`${API}/demo`)).json()) as {
  pot: string;
  members: { name: string; addr: string; role: number }[];
  payees: { name: string; addr: string }[];
};
check("GET /demo lists the family", demo.members.length === 5, demo.members.map((m) => m.name).join(", "));
const who = (n: string) => demo.members.find((m) => m.name === n)?.addr;
const act = async (body: Record<string, unknown>) => {
  const r = await fetch(`${API}/demo/act`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    status: r.status,
    body: (await r.json()) as { success: boolean; data?: { hash?: string }; error?: string },
  };
};
const hashes: Record<string, string> = {};

const give = await act({ method: "contribute", as: who("Kemi"), amount: "5" });
check(
  "Kemi adds 5 through /demo/act (sponsored)",
  give.body.success,
  give.body.data?.hash ?? give.body.error,
);
if (give.body.data?.hash) hashes.kemiAdds5 = give.body.data.hash;

const market = demo.payees.find((p) => p.name === "Bodija market stall")?.addr;
const pay = await act({
  method: "pay",
  as: who("Dayo"),
  to: market,
  amount: "2",
  category: "food",
  note: "Bananas",
});
check("Dayo pays 2 through /demo/act", pay.body.success, pay.body.data?.hash ?? pay.body.error);
if (pay.body.data?.hash) hashes.dayoPays2 = pay.body.data.hash;

const capped = await act({
  method: "pay",
  as: who("Mama"),
  to: market,
  amount: "500",
  category: "food",
  note: "",
});
check("a large demo payment is refused before signing", capped.status === 400, capped.body.error);
const stranger = await act({
  method: "pay",
  as: who("Mama"),
  to: who("Tunde"),
  amount: "5",
  category: "food",
});
check("paying someone outside the demo payees is refused", stranger.status === 400, stranger.body.error);

// Approve the waiting bill, then let the keeper raise a new one.
const bills = (await (await fetch(`${API}/pots/${demo.pot}/bills`)).json()) as {
  id: string;
  status: number;
}[];
const held = bills.filter((b) => b.status === 0);
check("one bill is waiting", held.length === 1);
if (held[0]) {
  const ok = await act({ method: "approve", as: who("Bisi"), billId: held[0].id });
  check(`Bisi approves bill ${held[0].id}`, ok.body.success, ok.body.data?.hash ?? ok.body.error);
  if (ok.body.data?.hash) {
    hashes.bisiApproves = ok.body.data.hash;
    await waitFor(ok.body.data.hash).catch(() => undefined);
  }
}
await new Promise((r) => setTimeout(r, 6000));
await api.keeper();
await new Promise((r) => setTimeout(r, 6000));
const after = (await (await fetch(`${API}/pots/${demo.pot}/bills`)).json()) as {
  id: string;
  status: number;
  note: string;
}[];
const newHeld = after.filter((b) => b.status === 0);
check("the keeper raised a new held bill", newHeld.length === 1, newHeld[0]?.note);

await new Promise((r) => setTimeout(r, 5000));
const proof = (await (await fetch(`${API}/proof`)).json()) as Record<string, number>;
check("proof counts sponsored demo actions", (proof.sponsored ?? 0) >= 3, JSON.stringify(proof));
const ledger = (await (await fetch(`${API}/pots/${demo.pot}/ledger?limit=100`)).json()) as unknown[];
check("the ledger holds the seeded history", ledger.length >= 25, `${ledger.length} rows`);

writeFileSync(
  `${root}private/evidence/live-demo.json`,
  `${JSON.stringify({ at: new Date().toISOString(), pot: demo.pot, hashes, proof, failures }, null, 2)}\n`,
);
api.stop();
log(failures.length ? `FAILED: ${failures.join("; ")}` : "all checks passed");
process.exit(failures.length ? 1 : 0);
