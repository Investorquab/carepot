import { ringRequest } from "@carepot/core";
import { describe, expect, it } from "vitest";
import { signedBy } from "../src/passkey.js";
import { softPasskey } from "./soft-passkey.js";

describe("a request signed by a member's passkey", () => {
  const mine = softPasskey();
  const request = ringRequest("CPOT", "CTUNDE", "https://push.example/tunde");
  const proof = mine.sign(request);

  it("counts when any of the account's passkeys signed it", () => {
    expect(signedBy([mine.key], request, proof)).toBe(true);
    expect(signedBy([softPasskey().key, mine.key], request, proof)).toBe(true);
  });

  it("counts for that phone, that person and that pot only", () => {
    for (const other of [
      ringRequest("CPOT", "CTUNDE", "https://push.example/a-stranger"),
      ringRequest("CPOT", "CBISI", "https://push.example/tunde"),
      ringRequest("COTHER", "CTUNDE", "https://push.example/tunde"),
    ])
      expect(signedBy([mine.key], other, proof)).toBe(false);
  });

  it("doesn't count from someone else's passkey, or when the account has none", () => {
    expect(signedBy([softPasskey().key], request, proof)).toBe(false);
    expect(signedBy([], request, proof)).toBe(false);
  });

  it("doesn't count for another use of the passkey, or without its owner's finger, face or code", () => {
    expect(signedBy([mine.key], request, mine.sign(request, { type: "webauthn.create" }))).toBe(false);
    expect(signedBy([mine.key], request, mine.sign(request, { flags: 1 }))).toBe(false);
    expect(signedBy([mine.key], request, mine.sign(request, { flags: 0 }))).toBe(false);
  });

  it("answers no to anything broken, without failing", () => {
    const broken = [
      undefined,
      null,
      "proof",
      {},
      { ...proof, signature: "AAAA" },
      { ...proof, signature: undefined },
      { ...proof, clientDataJSON: "bm90IGpzb24" },
      { ...proof, clientDataJSON: Buffer.from("null").toString("base64url") },
      { ...proof, authenticatorData: "" },
      { ...proof, authenticatorData: "A".repeat(5000) },
    ];
    for (const p of broken) expect(signedBy([mine.key], request, p)).toBe(false);
    expect(signedBy([Buffer.alloc(65, 4)], request, proof)).toBe(false);
  });
});
