import { createDecipheriv, createECDH, type ECDH, hkdfSync, randomBytes } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { Subscription } from "../src/webpush.js";

/** Reads an encrypted message the way the browser it was meant for does (RFC 8291). */
export function openMessage(body: Buffer, browser: ECDH, auth: Buffer): string {
  const salt = body.subarray(0, 16);
  const end = 21 + (body[20] as number);
  const sender = body.subarray(21, end);
  const hkdf = (secret: Buffer, s: Buffer, info: Buffer, n: number) =>
    Buffer.from(hkdfSync("sha256", secret, s, info, n));
  const both = Buffer.concat([Buffer.from("WebPush: info\0"), browser.getPublicKey(), sender]);
  const secret = hkdf(browser.computeSecret(sender), auth, both, 32);
  const d = createDecipheriv(
    "aes-128-gcm",
    hkdf(secret, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
    hkdf(secret, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  d.setAuthTag(body.subarray(-16));
  const plain = Buffer.concat([d.update(body.subarray(end, -16)), d.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString();
}

export interface Got {
  /** The phone it was for. */
  to: string;
  headers: IncomingHttpHeaders;
  message: Record<string, unknown>;
}

/**
 * Stands in for the push services of Google, Apple and Mozilla, and for the
 * phones behind them: it takes messages over HTTP and reads each one with the
 * phone's own keys.
 */
export async function pushService(onMessage: (m: Got) => unknown = () => {}) {
  const got: Got[] = [];
  /** Phones that no longer want messages. */
  const gone = new Set<string>();
  const phones = new Map<string, { key: ECDH; auth: Buffer }>();
  const http = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", () => {
      const to = decodeURIComponent(req.url?.slice(1) ?? "");
      const phone = phones.get(to);
      const missing = !phone || gone.has(to);
      if (!missing) {
        const text = openMessage(Buffer.concat(parts), phone.key, phone.auth);
        const m = { to, headers: req.headers, message: JSON.parse(text) };
        got.push(m);
        onMessage(m);
      }
      res.writeHead(missing ? 410 : 201).end();
    });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return {
    origin,
    got,
    gone,
    close: () => http.close(),
    /** A new phone, and what its browser would tell the server to reach it. */
    phone(name: string): Subscription {
      const key = createECDH("prime256v1");
      key.generateKeys();
      const auth = randomBytes(16);
      phones.set(name, { key, auth });
      return {
        endpoint: `${origin}/${encodeURIComponent(name)}`,
        keys: { p256dh: key.getPublicKey("base64url"), auth: auth.toString("base64url") },
      };
    },
  };
}
