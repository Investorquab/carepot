import { createPublicKey, type JsonWebKey, type KeyObject, verify } from "node:crypto";
import type { Context } from "hono";

/**
 * The site and this server share one public address: the site's own /api
 * function (apps/web/api/index.ts) passes requests on to us. It adds the
 * visitor's IP, which our rate limits need, and the signed token Vercel gives
 * every function of the project. We believe the IP only when that token is
 * good, so nobody can call this server directly and make up addresses.
 */
export const IP_HEADER = "x-carepot-client-ip";
export const PROOF_HEADER = "x-carepot-site-token";

interface Jwks {
  keys: (JsonWebKey & { kid?: string })[];
}

const part = (s: string | undefined) =>
  JSON.parse(Buffer.from(s ?? "", "base64url").toString("utf8")) as Record<string, unknown>;

/**
 * Checks that a token was issued by Vercel to the production deployment of
 * `site` ("team/project"). Returns false for anything else, never throws.
 */
export function siteProof(
  site: string,
  readKeys: (url: string) => Promise<Jwks> = async (url) => (await fetch(url)).json() as Promise<Jwks>,
  now: () => number = Date.now,
): (token: string) => Promise<boolean> {
  const [team, project] = site.split("/");
  if (!team || !project) throw new Error('TRUSTED_SITE must look like "team/project"');
  // A project's tokens come from the team's own issuer, or from Vercel's shared one (its "issuer mode").
  const issuers = [`https://oidc.vercel.com/${team}`, "https://oidc.vercel.com"];
  const audience = `https://vercel.com/${team}`;
  const subject = `owner:${team}:project:${project}:environment:production`;
  const keys = new Map<string, { at: number; byId: Map<string, KeyObject> }>();
  /** Tokens already checked, with when they run out (ms). One token serves many requests. */
  const good = new Map<string, number>();

  const keyFor = async (issuer: string, kid: string): Promise<KeyObject | undefined> => {
    // Vercel changes its keys now and then; look again for a new one, at most once a minute.
    const known = keys.get(issuer);
    if (known && (known.byId.has(kid) || now() - known.at < 60_000)) return known.byId.get(kid);
    const byId = new Map(known?.byId);
    keys.set(issuer, { at: now(), byId });
    for (const k of (await readKeys(`${issuer}/.well-known/jwks`)).keys)
      if (k.kid) byId.set(k.kid, createPublicKey({ key: k, format: "jwk" }));
    return byId.get(kid);
  };

  return async (token) => {
    const until = good.get(token);
    if (until !== undefined) return until > now();
    try {
      const [h, p, sig, extra] = token.split(".");
      if (!sig || extra !== undefined) return false;
      const header = part(h);
      const c = part(p);
      const issuer = issuers.find((i) => i === c.iss);
      if (!issuer || header.alg !== "RS256" || typeof header.kid !== "string") return false;
      const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
      const exp = Number(c.exp) * 1000;
      if (c.sub !== subject || !aud.includes(audience)) return false;
      if (!(exp > now()) || Number(c.nbf ?? 0) * 1000 > now() + 60_000) return false;
      const key = await keyFor(issuer, header.kid);
      if (!key || !verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(sig, "base64url")))
        return false;
      if (good.size >= 200) good.clear();
      good.set(token, exp);
      return true;
    } catch (e) {
      console.error("[site] could not check a token:", (e as Error).message);
      return false;
    }
  };
}

/** The visitor's IP, when this request came through our own site; null for any other caller. */
export function siteVisitor(proof: ((token: string) => Promise<boolean>) | null) {
  return async (c: Context): Promise<string | null> => {
    const ip = c.req.header(IP_HEADER);
    const token = c.req.header(PROOF_HEADER);
    return proof && ip && token && (await proof(token)) ? ip : null;
  };
}
