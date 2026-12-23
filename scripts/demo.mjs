// The demo, from a fresh clone, with nothing to set up:
//   pnpm demo          the web app here, on Carepot's hosted server
//   pnpm demo:local    the server here too, with testnet accounts it makes itself
// No keys, no .env, no wallet. Everything happens on Stellar testnet.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer as listen } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";

const HOSTED = (process.env.CAREPOT_API ?? "https://carepot.vercel.app/api").replace(/\/+$/, "");
const say = (...a) => console.log("[demo]", ...a);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** The demo's description from a server, or null when it doesn't answer. */
const demoAt = (api) =>
  fetch(`${api}/demo`, { signal: AbortSignal.timeout(15_000) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

const freePort = () =>
  new Promise((ok, no) => {
    const s = listen();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

/** Carepot's server on this machine. It opens its own testnet accounts, so the first start takes a while. */
async function startServer() {
  const port = await freePort();
  const api = `http://localhost:${port}`;
  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd: fileURLToPath(new URL("../apps/api", import.meta.url)),
    env: { DEMO_READY: "1", DB_PATH: "data/demo.sqlite", ...process.env, PORT: String(port) },
    stdio: "inherit",
  });
  process.on("exit", () => child.kill());
  child.on("exit", (code) => {
    say(`the server stopped (${code})`);
    process.exit(code ?? 1);
  });
  say("making testnet accounts and a first family pot; about a minute the first time");
  for (let i = 0; ; i++) {
    const health = await fetch(`${api}/health`)
      .then((r) => r.json())
      .catch(() => null);
    if (health?.demoFamiliesReady) return api;
    if (i % 10 === 9) say(`still working, ${(i + 1) * 2} seconds so far`);
    await pause(2000);
  }
}

let hosted = !process.argv.includes("--local");
if (hosted && !(await demoAt(HOSTED))) {
  say(`${HOSTED} doesn't answer, so this starts a server here instead`);
  hosted = false;
}
process.env.CAREPOT_API = hosted ? HOSTED : await startServer();
const web = fileURLToPath(new URL("../apps/web", import.meta.url));
const vite = createRequire(new URL("../apps/web/package.json", import.meta.url)).resolve("vite");
const { createServer } = await import(pathToFileURL(vite).href);
const site = await createServer({ root: web, logLevel: "warn" });
await site.listen();
const url = site.resolvedUrls?.local[0] ?? "http://localhost:5173/";
console.log(`
  Carepot is running, with ${hosted ? `the server at ${HOSTED}` : "its server on this machine"}.

  Open   ${url}demo

  Choose Mama, and a bar at the top leads you through six steps.
  Stop it with Ctrl+C.
`);
