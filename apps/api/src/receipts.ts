import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Receipt photos. The app sends a JPEG; the pot records its sha256 with the
 * payment, so a receipt can't be swapped later without the hash on Stellar
 * showing it. Files are named by that hash and tied to the pot they were sent
 * for. With no directory (tests), they are kept in memory.
 */
export const MAX_RECEIPT_BYTES = 1_500_000;
const HASH = /^[0-9a-f]{64}$/;

export type PutResult = { ok: true; hash: string } | { ok: false; error: string; status: 400 | 413 | 507 };

export class Receipts {
  private mem = new Map<string, Buffer>();
  private used = 0;

  constructor(
    private dir: string | null,
    /** Total bytes kept, across all pots. Uploads past it are refused. */
    private capBytes = 300_000_000,
  ) {
    if (dir) {
      mkdirSync(dir, { recursive: true });
      for (const f of readdirSync(dir)) this.used += statSync(join(dir, f)).size;
    }
  }

  private path(pot: string, hash: string) {
    return join(this.dir ?? "", `${pot}-${hash}.jpg`);
  }

  put(pot: string, bytes: Buffer): PutResult {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
      return { ok: false, error: "send the receipt as a JPEG photo", status: 400 };
    if (bytes.length > MAX_RECEIPT_BYTES) return { ok: false, error: "the photo is too large", status: 413 };
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (this.has(pot, hash)) return { ok: true, hash };
    if (this.used + bytes.length > this.capBytes)
      return { ok: false, error: "receipt storage is full", status: 507 };
    if (this.dir) writeFileSync(this.path(pot, hash), bytes, { mode: 0o600 });
    else this.mem.set(`${pot}-${hash}`, bytes);
    this.used += bytes.length;
    return { ok: true, hash };
  }

  has(pot: string, hash: string): boolean {
    if (!HASH.test(hash)) return false;
    return this.dir ? existsSync(this.path(pot, hash)) : this.mem.has(`${pot}-${hash}`);
  }

  get(pot: string, hash: string): Buffer | null {
    if (!this.has(pot, hash)) return null;
    return this.dir ? readFileSync(this.path(pot, hash)) : (this.mem.get(`${pot}-${hash}`) ?? null);
  }
}
