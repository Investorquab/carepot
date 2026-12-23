// Checks the pot contract: format, lints, tests, the wasm build, and that the
// TypeScript client in packages/pot-client is the one this contract gives.
// It needs Rust and stellar-cli. Where one is missing it says what it left out;
// a check that didn't run is never reported as passed, and in CI it fails.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../contracts", import.meta.url));
const run = (cmd, ...args) => spawnSync(cmd, args, { cwd, stdio: "inherit" }).status === 0;
const has = (cmd) => spawnSync(cmd, ["--version"], { cwd, stdio: "ignore" }).status === 0;
const skipped = [];

function step(what, needs, howToGetIt, ...command) {
  if (!has(needs)) {
    skipped.push(`${what}: ${needs} isn't installed. ${howToGetIt}`);
    return;
  }
  console.log(`[contracts] ${what}`);
  if (!run(...command)) {
    console.error(`[contracts] FAILED: ${what}`);
    process.exit(1);
  }
}

const RUST = "See https://rustup.rs; contracts/rust-toolchain.toml picks the version.";
const CLI = "See https://github.com/stellar/stellar-cli/releases/tag/v30.0.1";
step("format", "cargo", RUST, "cargo", "fmt", "--check");
step("lints", "cargo", RUST, "cargo", "clippy", "--all-targets", "--", "-D", "warnings");
step("tests", "cargo", RUST, "cargo", "test", "--quiet");
step("wasm build", "stellar", CLI, "stellar", "contract", "build", "--quiet");
step("TypeScript client", "stellar", CLI, process.execPath, "../scripts/bindings.mjs", "--check");

if (skipped.length) {
  console.log(`\n[contracts] NOT CHECKED on this machine:\n  ${skipped.join("\n  ")}`);
  console.log("  The same checks run on every push: https://github.com/Investorquab/carepot/actions\n");
  process.exit(process.env.CI ? 1 : 0);
}
console.log("[contracts] all checked");
