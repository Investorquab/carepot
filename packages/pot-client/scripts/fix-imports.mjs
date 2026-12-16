// The generated bindings import three types as values; mark them type-only so
// packages compiled with verbatimModuleSyntax can include this file.
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../src/index.ts", import.meta.url);
const src = readFileSync(file, "utf8")
  .replace("  ClientOptions as ContractClientOptions,", "  type ClientOptions as ContractClientOptions,")
  .replace("  MethodOptions,\n  Result,", "  type MethodOptions,\n  type Result,");
writeFileSync(file, src);
