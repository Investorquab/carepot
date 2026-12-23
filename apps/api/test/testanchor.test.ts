import { Keypair, Transaction, WebAuth } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { TESTNET } from "../src/chain.js";
import { AnchorTrouble, customerOf, signInAtTestAnchor } from "../src/testanchor.js";

const HOME = "testanchor.stellar.org";
const anchor = Keypair.random();
const tunde = Keypair.random();
const customer = customerOf("CPOT");

/** An anchor that asks whom it was told to, signed by whom it was told to. */
function anchorThat(o: { signs?: Keypair; asks?: string; memo?: string; door?: string } = {}) {
  const got: { url: string; signed?: Transaction }[] = [];
  const ask = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("stellar.toml"))
      return new Response(
        `SIGNING_KEY = "${anchor.publicKey()}"\nWEB_AUTH_ENDPOINT = "${o.door ?? `https://${HOME}/auth`}"\n`,
      );
    if (init?.method === "POST") {
      const { transaction } = JSON.parse(String(init.body)) as { transaction: string };
      got.push({ url, signed: new Transaction(transaction, TESTNET.passphrase) });
      return Response.json({ token: "a pass" });
    }
    got.push({ url });
    const transaction = WebAuth.buildChallengeTx(
      o.signs ?? anchor,
      o.asks ?? tunde.publicKey(),
      HOME,
      300,
      TESTNET.passphrase,
      HOME,
      o.memo ?? customer,
    );
    return Response.json({ transaction });
  }) as typeof fetch;
  return { ask, got };
}

describe("signing in at Stellar's test anchor", () => {
  it("gives every demo family a customer number of its own, which stays the same", () => {
    expect(customerOf("CPOT")).toBe(customer);
    expect(customerOf("COTHER")).not.toBe(customer);
    expect(BigInt(customer)).toBeLessThan(2n ** 63n);
  });

  it("signs the anchor's challenge and brings back its pass", async () => {
    const { ask, got } = anchorThat();
    expect(await signInAtTestAnchor(tunde, customer, ask)).toBe("a pass");
    const q = new URL(got[0]?.url ?? "").searchParams;
    expect([q.get("account"), q.get("memo"), q.get("home_domain")]).toEqual([
      tunde.publicKey(),
      customer,
      HOME,
    ]);
    expect(WebAuth.verifyTxSignedBy(got[1]?.signed as Transaction, tunde.publicKey())).toBe(true);
  });

  it("signs nothing that isn't this anchor's challenge for this customer", async () => {
    for (const wrong of [
      { signs: Keypair.random() },
      { asks: Keypair.random().publicKey() },
      { memo: "42" },
      { door: "https://elsewhere.example/auth" },
    ]) {
      const { ask, got } = anchorThat(wrong);
      await expect(signInAtTestAnchor(tunde, customer, ask)).rejects.toThrow(AnchorTrouble);
      expect(got.some((g) => g.signed)).toBe(false);
    }
  });

  it("says so when the anchor doesn't answer", async () => {
    const down = (async () => new Response("", { status: 503 })) as typeof fetch;
    await expect(signInAtTestAnchor(tunde, customer, down)).rejects.toThrow(/didn't answer/);
    const gone = (async () => Promise.reject(new Error("ECONNREFUSED"))) as unknown as typeof fetch;
    await expect(signInAtTestAnchor(tunde, customer, gone)).rejects.toThrow(/didn't answer/);
  });
});
