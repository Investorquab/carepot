import { createHash, generateKeyPairSync, sign } from "node:crypto";

/** A passkey without a phone: the same P-256 key and the same signed bytes that a browser hands back. */
export function softPasskey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x = "", y = "" } = publicKey.export({ format: "jwk" });
  const sha256 = (v: string | Buffer) => createHash("sha256").update(v).digest();
  return {
    /** The key as an account on Stellar keeps it, without the credential id that follows it there. */
    key: Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]),
    /** `flags`: 1 is "somebody was there", 4 is "it was them". */
    sign(request: string, { type = "webauthn.get", flags = 5 } = {}) {
      const challenge = sha256(request).toString("base64url");
      const client = Buffer.from(JSON.stringify({ type, challenge, origin: "https://carepot.example" }));
      const authenticator = Buffer.concat([sha256("carepot.example"), Buffer.from([flags, 0, 0, 0, 1])]);
      return {
        authenticatorData: authenticator.toString("base64url"),
        clientDataJSON: client.toString("base64url"),
        signature: sign("sha256", Buffer.concat([authenticator, sha256(client)]), privateKey).toString(
          "base64url",
        ),
      };
    },
  };
}
