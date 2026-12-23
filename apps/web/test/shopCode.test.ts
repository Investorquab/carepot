import { describe, expect, it } from "vitest";
import { readShopCode, shopLink } from "../src/lib/shopCode";

// An address with an id at the test bank's account, as the shop's page gets it.
const OJA = "MADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOAAAAAAAAAAS2VIJQ";
const code = { to: OJA, name: "Oja Pharmacy", category: "medicine", ngn: "", note: "" };
const read = (link: string) => readShopCode(new URL(link).search);

describe("a shop's code", () => {
  it("comes back as it went in, for the counter and for one bill", () => {
    const counter = shopLink(code, "https://carepot.example");
    expect(counter).toBe(`https://carepot.example/pay?to=${OJA}&name=Oja+Pharmacy&for=medicine`);
    expect(read(counter)).toEqual(code);
    const bill = { ...code, ngn: "8000", note: "Insulin & strips" };
    expect(read(shopLink(bill, "https://carepot.example"))).toEqual(bill);
  });

  it("isn't a code without an address the pot can pay and a name", () => {
    for (const q of ["", "name=Oja", `to=${OJA}`, `to=${OJA}&name=%20%20`, "to=0000004821&name=Oja"])
      expect(readShopCode(q), q).toBeNull();
    expect(readShopCode(`to=${OJA.slice(0, -1)}A&name=Oja`)).toBeNull();
  });

  it("leaves out what makes no sense, and keeps the name to one short line", () => {
    const odd = `to=${OJA}&for=yachts&name=${encodeURIComponent("Oja\n Pharmacy, Ring Road\u202e")}`;
    expect(readShopCode(odd)).toMatchObject({ name: "Oja Pharmacy Ring Road", category: "other" });
    for (const ngn of ["-5", "0", "1e9", "free", "1234567890"])
      expect(readShopCode(`to=${OJA}&name=Oja&ngn=${ngn}`)?.ngn, ngn).toBe("");
    expect(readShopCode(`to=${OJA}&name=${"x".repeat(80)}`)?.name).toHaveLength(40);
  });
});
