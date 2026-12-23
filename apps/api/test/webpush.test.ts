import { createECDH, createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encrypt, MAX_MESSAGE, newPushKeys, readSubscription, vapid } from "../src/webpush.js";
import { openMessage } from "./push-service.js";

const b64 = (s: string) => Buffer.from(s, "base64url");

// RFC 8291, section 5 and appendix A.
const RFC = {
  text: "When I grow up, I want to be a watermelon",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  browserPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  browserPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  senderPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("web push encryption", () => {
  it("gives exactly the bytes of the RFC's worked example", () => {
    const sender = createECDH("prime256v1");
    sender.setPrivateKey(b64(RFC.senderPrivate));
    const body = encrypt(
      Buffer.from(RFC.text),
      { p256dh: RFC.browserPublic, auth: RFC.auth },
      { salt: b64(RFC.salt), sender },
    );
    expect(body.toString("base64url")).toBe(RFC.body);
  });

  it("can be read by that browser, differs every time, and stays small enough", () => {
    const seal = () =>
      encrypt(Buffer.from("Mama needs a yes"), { p256dh: RFC.browserPublic, auth: RFC.auth });
    const [a, b] = [seal(), seal()];
    const browser = createECDH("prime256v1");
    browser.setPrivateKey(b64(RFC.browserPrivate));
    expect(openMessage(a, browser, b64(RFC.auth))).toBe("Mama needs a yes");
    expect(a.equals(b)).toBe(false);
    expect(() =>
      encrypt(Buffer.alloc(MAX_MESSAGE + 1), { p256dh: RFC.browserPublic, auth: RFC.auth }),
    ).toThrow(/too long/);
  });

  it("signs for one push service only, for twelve hours", () => {
    const keys = newPushKeys();
    const header = vapid(
      "https://fcm.googleapis.com/fcm/send/abc",
      keys,
      "https://carepot.example",
      1_000_000,
    );
    const [, token = "", k] = /^vapid t=(\S+), k=(\S+)$/.exec(header) ?? [];
    expect(k).toBe(keys.public);
    const [head, claims, signature] = token.split(".") as [string, string, string];
    expect(JSON.parse(b64(claims).toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: 1000 + 12 * 3600,
      sub: "https://carepot.example",
    });
    const p = b64(keys.public);
    const key = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: p.subarray(1, 33).toString("base64url"),
        y: p.subarray(33).toString("base64url"),
      },
    });
    const signed = Buffer.from(`${head}.${claims}`);
    expect(verify("sha256", signed, { key, dsaEncoding: "ieee-p1363" }, b64(signature))).toBe(true);
  });
});

describe("which subscriptions are accepted", () => {
  const keys = { p256dh: RFC.browserPublic, auth: RFC.auth };
  const at = (endpoint: string) => readSubscription({ endpoint, keys });

  it("takes the browsers' own push services", () => {
    for (const e of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ])
      expect(at(e)?.endpoint).toBe(e);
  });

  it("never lets a stranger choose where this server sends requests", () => {
    for (const e of [
      "http://fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evil.example/fcm.googleapis.com",
      "https://notpush.apple.com.example/x",
      "http://localhost:8787/pots",
      "http://169.254.169.254/latest",
      "file:///etc/passwd",
      "nonsense",
    ])
      expect(at(e)).toBeNull();
    expect(
      readSubscription({ endpoint: "http://localhost:99/x", keys }, ["http://localhost:99"]),
    ).not.toBeNull();
  });

  it("wants keys that are keys", () => {
    const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
    const offCurve = Buffer.concat([Buffer.of(4), Buffer.alloc(64, 1)]).toString("base64url");
    for (const bad of [
      undefined,
      {},
      { ...keys, auth: "abc" },
      { ...keys, p256dh: "abc" },
      { ...keys, p256dh: offCurve },
    ])
      expect(readSubscription({ endpoint, keys: bad })).toBeNull();
  });
});
