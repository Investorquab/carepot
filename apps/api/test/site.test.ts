import { generateKeyPairSync, sign } from "node:crypto";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { Limiter } from "../src/forwarder.js";
import { IP_HEADER, PROOF_HEADER, siteProof, siteVisitor } from "../src/site.js";

const T0 = Date.parse("2026-12-24T12:00:00Z");
const SITE = "our-team/carepot";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }] };

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const claims = {
  iss: "https://oidc.vercel.com/our-team",
  aud: "https://vercel.com/our-team",
  sub: "owner:our-team:project:carepot:environment:production",
  nbf: T0 / 1000 - 10,
  exp: T0 / 1000 + 3600,
};
function token(over: object = {}, header: object = { alg: "RS256", kid: "k1" }, key = privateKey) {
  const body = `${b64(header)}.${b64({ ...claims, ...over })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}

function checker() {
  const seen: string[] = [];
  let t = T0;
  const check = siteProof(
    SITE,
    async (url) => {
      seen.push(url);
      return jwks;
    },
    () => t,
  );
  return { check, seen, at: (ms: number) => (t = ms) };
}

describe("the site's token", () => {
  it("is accepted when Vercel signed it for this project's live site, and the keys are read once", async () => {
    const { check, seen } = checker();
    expect(await check(token())).toBe(true);
    expect(await check(token({ jti: "another" }))).toBe(true);
    expect(seen).toEqual(["https://oidc.vercel.com/our-team/.well-known/jwks"]);
  });

  it("is accepted from Vercel's shared issuer too, with that issuer's keys", async () => {
    const { check, seen } = checker();
    expect(await check(token({ iss: "https://oidc.vercel.com" }))).toBe(true);
    expect(seen).toEqual(["https://oidc.vercel.com/.well-known/jwks"]);
  });

  it("is refused for another project, a preview, another issuer or audience", async () => {
    const { check } = checker();
    for (const over of [
      { sub: "owner:our-team:project:other:environment:production" },
      { sub: "owner:our-team:project:carepot:environment:preview" },
      { iss: "https://oidc.vercel.com/someone-else" },
      { iss: "https://oidc.vercel.com.evil.example" },
      { aud: "https://vercel.com/someone-else" },
      { nbf: T0 / 1000 + 600 },
      { exp: undefined },
    ])
      expect(await check(token(over)), JSON.stringify(over)).toBe(false);
  });

  it("is refused when it is signed by anyone else, changed, unsigned or not a token", async () => {
    const { check } = checker();
    const [h, , s] = token().split(".");
    expect(await check(token({}, { alg: "RS256", kid: "k1" }, stranger.privateKey))).toBe(false);
    expect(await check(`${h}.${b64({ ...claims, exp: 9e9 })}.${s}`)).toBe(false);
    expect(await check(`${b64({ alg: "none", kid: "k1" })}.${b64(claims)}.`)).toBe(false);
    expect(await check(token({}, { alg: "HS256", kid: "k1" }))).toBe(false);
    for (const junk of ["", "a.b.c", "x", `${token()}.more`]) expect(await check(junk)).toBe(false);
  });

  it("runs out, and a token that was good stops being good", async () => {
    const { check, at } = checker();
    const tk = token();
    expect(await check(tk)).toBe(true);
    at(T0 + 3_600_000);
    expect(await check(tk)).toBe(false);
  });

  it("looks for a new key at most once a minute", async () => {
    const { check, seen, at } = checker();
    const unknown = token({}, { alg: "RS256", kid: "k2" });
    for (let i = 0; i < 5; i++) expect(await check(unknown)).toBe(false);
    expect(seen).toHaveLength(1);
    at(T0 + 61_000);
    expect(await check(unknown)).toBe(false);
    expect(seen).toHaveLength(2);
  });
});

describe("rate limits behind the site", () => {
  const app = (proof = true) => {
    const limiter = new Limiter(2, 100);
    const visitor = siteVisitor(proof ? checker().check : null);
    const a = new Hono();
    a.get("/", async (c) => c.text("ok", limiter.take((await visitor(c)) ?? "9.9.9.9") ? 200 : 429));
    const get = async (headers: Record<string, string> = {}) => (await a.request("/", { headers })).status;
    return get;
  };

  it("counts each visitor of the site on their own", async () => {
    const get = app();
    const from = (ip: string) => ({ [IP_HEADER]: ip, [PROOF_HEADER]: token() });
    expect([await get(from("1.1.1.1")), await get(from("1.1.1.1")), await get(from("1.1.1.1"))]).toEqual([
      200, 200, 429,
    ]);
    expect(await get(from("2.2.2.2"))).toBe(200);
  });

  it("does not give someone calling the server directly a new allowance for a made-up IP", async () => {
    const get = app();
    const forged = (n: number) => ({
      [IP_HEADER]: `10.0.0.${n}`,
      "x-forwarded-for": `10.0.0.${n}`,
      ...(n % 2 ? { [PROOF_HEADER]: token({}, { alg: "RS256", kid: "k1" }, stranger.privateKey) } : {}),
    });
    expect([await get(forged(1)), await get(forged(2)), await get(forged(3)), await get(forged(4))]).toEqual([
      200, 200, 429, 429,
    ]);
  });

  it("ignores the headers altogether when no site is trusted", async () => {
    const get = app(false);
    const h = { [IP_HEADER]: "1.1.1.1", [PROOF_HEADER]: token() };
    expect([await get(h), await get(h), await get({ ...h, [IP_HEADER]: "2.2.2.2" })]).toEqual([
      200, 200, 429,
    ]);
  });
});
