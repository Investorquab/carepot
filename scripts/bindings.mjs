// The TypeScript client of the pot contract, generated from the contract's own code.
//   pnpm bindings     builds the contract and writes packages/pot-client/src/index.ts
//   … --check         fails when that file isn't what the contract gives today
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Run from contracts/, where rust-toolchain.toml picks the compiler.
const cwd = fileURLToPath(new URL("../contracts", import.meta.url));
const stellar = (...args) => {
  const r = spawnSync("stellar", ["contract", ...args], { cwd, encoding: "utf8" });
  if (r.status === 0) return;
  console.error(r.error?.message ?? r.stderr);
  process.exit(1);
};
stellar("build", "--quiet");
stellar(
  "bindings",
  "typescript",
  "--wasm=target/wasm32v1-none/release/carepot_pot.wasm",
  "--output-dir=target/bindings",
  "--overwrite",
);

// Three types are imported as values. Marked as types, the file also compiles
// where verbatimModuleSyntax is on, as it is here.
const made = readFileSync(new URL("../contracts/target/bindings/src/index.ts", import.meta.url), "utf8")
  .replace("  ClientOptions as ContractClientOptions,", "  type ClientOptions as ContractClientOptions,")
  .replace("  MethodOptions,\n  Result,", "  type MethodOptions,\n  type Result,");
const client = new URL("../packages/pot-client/src/index.ts", import.meta.url);

if (!process.argv.includes("--check")) writeFileSync(client, made);
else if (readFileSync(client, "utf8") !== made) {
  console.error("packages/pot-client/src/index.ts doesn't match the contract; run `pnpm bindings`");
  process.exit(1);
}
