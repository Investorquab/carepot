// A shop's code, on Stellar testnet. The pharmacy makes one for its counter. A
// visitor who has no pot opens the link it holds and pays as Mama: her family
// trusts that account, so it is paid at once. Then somebody puts a code with the
// pharmacy's name and another account in its place: Mama is warned, the pot holds
// the payment, and Tunde is warned too and says no. After that the other account is
// nowhere to be picked, typing it in by hand gives the same warning, and so does a
// vote to trust it. Last, the pharmacy sends one bill as a link, with its amount
// filled in.
//   pnpm --filter @carepot/web e2e:shop
import { stage } from "./stage.js";

const s = await stage("shop", { demo: true, demoReady: 1 });
const { check, said, shopCode, shot } = s;
const txs: Record<string, string> = {};

// ------------------------------------------------- the code, made by the shop
const pharmacy = { name: "Oja Pharmacy", bank: "GTBank", number: "0000004821" };
const counter = await s.phone("the shop");
const oja = await shopCode(counter, pharmacy);
await shot(counter, "shop-code");
const poster = (await counter.getByTestId("poster").textContent()) ?? "";
check("the code shows the bank and the last four digits", poster.includes("GTBank ••4821"), poster);
check("the link holds the shop's address, not its account number", !oja.includes("0000004821"), oja);

// ------------------------------------------------- a customer scans it
const phone = await s.phone("Mama");
await phone.goto(oja);
await phone.getByRole("heading", { name: "Pay Oja Pharmacy" }).waitFor({ timeout: 60_000 });
await shot(phone, "shop-no-pot");
await phone.getByRole("button", { name: "Try it in a demo family" }).click();
const card = phone.getByTestId("shop-code");
await card.getByText("Your family trusts this account.").waitFor({ timeout: 180_000 });
const home = phone.url().split("/pay")[0] ?? "";
check(
  "a visitor without a pot lands on Pay as Mama, with the shop filled in",
  /\/pot\/C[A-Z2-7]{55}$/.test(home) && (await card.textContent())?.includes("GTBank ••4821") === true,
  home,
);
await phone.locator(".amount-input input").fill("5000");
await phone.getByTestId("preview").getByText("This goes through at once.").waitFor({ timeout: 30_000 });
await shot(phone, "shop-pay");
await phone.getByRole("button", { name: "Pay ₦5,000" }).click();
txs.paid = (await said(phone, "Paid")).tx;
check("she pays ₦5,000 at the counter and it is paid at once", !!txs.paid, txs.paid);

// ------------------------------------------------- a code stuck over it
const swapped = await shopCode(await s.phone("a thief"), {
  ...pharmacy,
  bank: "Opay",
  number: "8012345678",
});
await phone.goto(swapped);
await card.getByText(/this is not the Oja Pharmacy your family trusts/).waitFor({ timeout: 60_000 });
check("the same name on another account: Mama is warned", true, await card.textContent());
await phone.locator(".amount-input input").fill("6000");
await phone
  .getByTestId("preview")
  .getByText(/This will wait for the family/)
  .waitFor({ timeout: 30_000 });
await shot(phone, "shop-swapped");
await phone.getByRole("button", { name: "Ask the family for ₦6,000" }).click();
txs.swapped = (await said(phone, "Sent to the family")).tx;
check("if she pays it anyway, no money leaves the pot", !!txs.swapped, txs.swapped);

await s.become(phone, "Tunde");
await phone.goto(home);
const bill = phone.locator("article.bill").filter({ hasText: "Opay ••5678" });
await bill.getByTestId("lookalike").waitFor({ timeout: 60_000 });
await shot(phone, "shop-swapped-tunde");
await bill.getByRole("button", { name: "Decline" }).click();
txs.declined = (await said(phone, "Declined")).tx;
check("Tunde is warned too, and turns it down", !!txs.declined, txs.declined);

// ------------------------------------------------- it doesn't come back by another way
await s.become(phone, "Mama");
const offered: string[] = [];
for (const page of ["", "/pay", "/emergency"]) {
  // The bills are what could bring the other account back, so wait until the page has them.
  await Promise.all([phone.waitForResponse((r) => r.url().endsWith("/bills")), phone.goto(`${home}${page}`)]);
  await phone.locator(".payee", { hasText: "GTBank ••4821" }).waitFor({ timeout: 60_000 });
  await phone.waitForTimeout(500);
  offered.push(...(await phone.locator(".payee").allTextContents()));
}
check(
  "the other account isn't offered on her home, on Pay or in an emergency",
  offered.filter((x) => x.includes("Oja Pharmacy")).length === 3 && !offered.some((x) => x.includes("5678")),
  [...new Set(offered)],
);

const fill = async () => {
  await phone.getByLabel("Their name").fill("Oja pharmacy");
  await phone.getByRole("combobox", { name: /^Bank/ }).selectOption("Opay");
  await phone.getByLabel("Account number").fill("8012345678");
  return phone.getByRole("alert").filter({ hasText: "this is not the Oja Pharmacy your family trusts" });
};
await phone.goto(`${home}/pay`);
await phone.getByRole("button", { name: "Pay someone else" }).click({ timeout: 60_000 });
await (await fill()).waitFor({ timeout: 30_000 });
await shot(phone, "shop-typed");
check('typed in by hand ("our bank details have changed"), it gets the same warning', true);

await s.become(phone, "Bisi");
await phone.goto(`${home}/rules`);
await phone.getByRole("button", { name: "Trust a payee" }).click({ timeout: 60_000 });
await (await fill()).waitFor({ timeout: 30_000 });
await phone.getByRole("button", { name: "Ask the family" }).click();
txs.asked = (await said(phone, "The family has been asked")).tx;
await s.become(phone, "Tunde");
await phone.goto(`${home}/rules`);
const vote = phone.locator("article.vote").filter({ hasText: "Trust Oja pharmacy as a payee" });
await vote.getByTestId("lookalike").filter({ hasText: "Opay ••5678" }).waitFor({ timeout: 60_000 });
const warned = (await vote.getByTestId("lookalike").textContent()) ?? "";
await shot(phone, "shop-vote");
check(
  "a vote to trust it says which account it is, and which one they know",
  /GTBank ••4821.*Opay ••5678/.test(warned),
  warned,
);

// ------------------------------------------------- one bill, sent as a link
await s.become(phone, "Mama");
const one = await shopCode(counter, { ...pharmacy, ngn: "4500", note: "Eye drops" });
await phone.goto(one);
await card.getByText("Your family trusts this account.").waitFor({ timeout: 60_000 });
const filled = [
  await phone.locator(".amount-input input").inputValue(),
  await phone.getByLabel("Note (optional)").inputValue(),
];
check(
  "a bill sent as a link opens with its amount and what it is for",
  `${filled}` === "4500,Eye drops",
  filled,
);
await phone.getByRole("button", { name: "Pay ₦4,500" }).click();
txs.bill = (await said(phone, "Paid")).tx;
check("and is paid with one tap", !!txs.bill, txs.bill);

const payouts = async () => s.api<{ label: string; tx: string }[]>(`/pots/${home.split("/").pop()}/payouts`);
let sent = await payouts();
for (let i = 0; i < 20 && sent.length < 3; i++) {
  await new Promise((r) => setTimeout(r, 2000));
  sent = await payouts();
}
check(
  "the test bank sends both payments on to the pharmacy, and nothing to the other account",
  [txs.paid, txs.bill].every((tx) => sent.some((p) => p.tx === tx && p.label === "GTBank ••4821")) &&
    !sent.some((p) => p.label.startsWith("Opay ••5678")),
  sent.map((p) => p.label),
);

s.save("shop-e2e", { pot: home.split("/").pop(), txs });
await s.end();
