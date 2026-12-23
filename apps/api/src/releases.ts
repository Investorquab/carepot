import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * What contracts/releases/index.json lists: every published version of the pot
 * contract, newest first, and the family pot the README and the landing page
 * show as an example. New pots are made from the newest version.
 */
export interface PotRelease {
  version: string;
  /** sha256 (hex) of the wasm, which is also what the network calls the code. */
  wasm: string;
  /** The release page, with the wasm and its build attestation, once there is one. */
  page?: string;
  /** The wasm itself, next to index.json, for a network that doesn't have it. */
  file?: string;
}

export interface Releases {
  pot: PotRelease[];
  example: { pot: string; fromLedger: number } | null;
}

const DIR = new URL("../../../contracts/releases/", import.meta.url);

export function readReleases(dir = DIR): Releases {
  return JSON.parse(readFileSync(new URL("index.json", dir), "utf8")) as Releases;
}

/** Where a release's wasm is kept in the repository, or null for the old ones that aren't. */
export function wasmPath(r: PotRelease, dir = DIR): string | null {
  return r.file ? fileURLToPath(new URL(r.file, dir)) : null;
}
