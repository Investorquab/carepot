import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  createPublicKey,
  type ECDH,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";

/**
 * Web Push, the browsers' own way to reach a phone whose app is closed. A
 * message is encrypted for one browser (RFC 8291) and handed to the push service
 * that browser chose, with a signature that says who sends it (RFC 8292).
 * Google, Mozilla, Apple or Microsoft deliver it without being able to read it.
 */
export interface Subscription {
  /** The browser's address at its push service. */
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** The key pair that identifies this server to the push services. */
export interface PushKeys {
  /** Uncompressed P-256 point, base64url: the browser subscribes with it. */
  public: string;
  private: string;
}

const CURVE = "prime256v1";
const bytes = (s: string) => Buffer.from(s, "base64url");

export function newPushKeys(): PushKeys {
  const k = createECDH(CURVE);
  k.generateKeys();
  return { public: k.getPublicKey("base64url"), private: k.getPrivateKey("base64url") };
}

const hkdf = (secret: Buffer, salt: Buffer, info: Buffer, length: number) =>
  Buffer.from(hkdfSync("sha256", secret, salt, info, length));

/** The largest message every push service takes. */
export const MAX_MESSAGE = 3000;

/** Encrypts one message for one browser. `fixed` is for checking against the RFC's example. */
export function encrypt(
  message: Buffer,
  keys: Subscription["keys"],
  fixed?: { salt: Buffer; sender: ECDH },
): Buffer {
  if (message.length > MAX_MESSAGE) throw new Error("the message is too long for a notification");
  const salt = fixed?.salt ?? randomBytes(16);
  const sender = fixed?.sender ?? createECDH(CURVE);
  if (!fixed) sender.generateKeys();
  const [browser, mine] = [bytes(keys.p256dh), sender.getPublicKey()];

  const both = Buffer.concat([Buffer.from("WebPush: info\0"), browser, mine]);
  const secret = hkdf(sender.computeSecret(browser), bytes(keys.auth), both, 32);
  const key = hkdf(secret, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(secret, salt, Buffer.from("Content-Encoding: nonce\0"), 12);

  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  // 0x02 marks the last (here the only) record.
  const sealed = Buffer.concat([cipher.update(message), cipher.update(Buffer.of(2)), cipher.final()]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.of(mine.length), mine, sealed, cipher.getAuthTag()]);
}

/** Says who sends: a token for this one push service, valid for 12 hours, signed with the server's key. */
export function vapid(endpoint: string, keys: PushKeys, contact: string, nowMs: number): string {
  const point = bytes(keys.public);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33).toString("base64url"),
    d: keys.private,
  };
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(nowMs / 1000) + 12 * 3600,
    sub: contact,
  };
  const token = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
  const signature = sign("sha256", Buffer.from(token), {
    key: createPrivateKey({ key: jwk, format: "jwk" }),
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${token}.${signature.toString("base64url")}, k=${keys.public}`;
}

/** The push services of Chrome, Firefox, Safari and Edge. */
const SERVICES = [
  /^fcm\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)notify\.windows\.com$/,
];

/**
 * A subscription we can use, or null. The endpoint is an address a stranger asks
 * this server to call, so only the browsers' own push services are accepted
 * (`more` adds hosts, for tests).
 */
export function readSubscription(v: unknown, more: string[] = []): Subscription | null {
  const s = v as Partial<Subscription> | null;
  if (!s || typeof s.endpoint !== "string" || s.endpoint.length > 1000) return null;
  let url: URL;
  try {
    url = new URL(s.endpoint);
  } catch {
    return null;
  }
  const known = url.protocol === "https:" && !url.port && SERVICES.some((h) => h.test(url.hostname));
  if (!known && !more.includes(url.origin)) return null;
  const { p256dh, auth } = s.keys ?? {};
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  if (bytes(auth).length !== 16 || !onCurve(p256dh)) return null;
  return { endpoint: url.href, keys: { p256dh, auth } };
}

function onCurve(point: string): boolean {
  const p = bytes(point);
  if (p.length !== 65 || p[0] !== 4) return false;
  try {
    createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: p.subarray(1, 33).toString("base64url"),
        y: p.subarray(33).toString("base64url"),
      },
    });
    return true;
  } catch {
    return false;
  }
}

/** Hands a message to the browser's push service. "gone": that browser no longer wants any. */
export async function push(
  to: Subscription,
  message: unknown,
  from: { keys: PushKeys; contact: string; now?: () => number },
  /** `topic`: a newer message about the same thing replaces one still waiting for a phone that is off. */
  o: { urgent?: boolean; topic?: string } = {},
): Promise<"sent" | "gone"> {
  const r = await fetch(to.endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: {
      authorization: vapid(to.endpoint, from.keys, from.contact, (from.now ?? Date.now)()),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(24 * 3600),
      urgency: o.urgent ? "high" : "normal",
      ...(o.topic ? { topic: o.topic } : {}),
    },
    body: new Uint8Array(encrypt(Buffer.from(JSON.stringify(message)), to.keys)),
  });
  await r.body?.cancel();
  if (r.status === 404 || r.status === 410) return "gone";
  if (!r.ok) throw new Error(`the push service answered ${r.status}`);
  return "sent";
}
