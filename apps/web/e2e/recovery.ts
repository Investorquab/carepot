// A lost phone, on Stellar testnet. Tunde and Kemi become Mama's helpers and she
// lets any two of them restore her account. Then a new phone with no passkey of
// hers asks for help, Tunde and Kemi each check the code and sign on their own
// phones, and the new phone signs in and pays from the pot. The old phone's
// passkey no longer works.
//   pnpm --filter @carepot/web e2e:recovery
import { channelsKey, stage } from "./stage.js";
import { account, makePot, parent, sendTo, sibling, trusted } from "./testnet.js";

const s = await stage("recovery", { channelsKey: await channelsKey() });
const { app, check, said, shot, signUp } = s;

const [tunde, kemi, mama, funder, pharmacy] = await Promise.all([
  signUp("Tunde"),
  signUp("Kemi"),
  signUp("Mama"),
  account({ usdc: "30" }),
  account(),
]);
const pot = await makePot({
  members: [
    sibling(tunde.addr, "Tunde", "London", { share: 3 }),
    sibling(kemi.addr, "Kemi", "Toronto", { share: 2 }),
    parent(mama.addr, "Mama", "Ibadan", { day: "10", month: "60" }),
  ],
  payees: [trusted(pharmacy.publicKey(), "Oja Pharmacy")],
});
s.log("pot", pot.pot);
check("the pot is registered with the server", (await s.register(pot)).status === 201);
await sendTo(funder, pot.pot, "20");
const page = `${app}/pot/${pot.pot}`;

// --- Tunde and Kemi become helpers. Their home page brings it up by itself.
await Promise.all(
  [["Tunde", tunde.page] as const, ["Kemi", kemi.page] as const].map(async ([who, p]) => {
    await p.goto(page);
    await p.getByTestId("get-ready").getByRole("link", { name: "Be a helper" }).click();
    await p.getByRole("button", { name: "Be a helper" }).click();
    check(`${who} became a helper with a passkey`, !!(await said(p, "You're a helper")).tx);
  }),
);
await tunde.page.reload();
await tunde.page.getByTestId("helper-ready").waitFor({ timeout: 60_000 });
await shot(tunde.page, "recovery-helper");

// --- Mama lets them restore her account
const m = mama.page;
await m.goto(page);
const offer = m.getByTestId("get-ready");
await offer.waitFor({ timeout: 90_000 });
const says = await offer.textContent();
check("Mama's home asks her to get ready for a lost phone", /Tunde and Kemi can put/.test(says ?? ""), says);
await shot(m, "recovery-offer");
await offer.getByRole("link", { name: "Let them" }).click();
const allow = m.getByRole("button", { name: "Let them restore my account" });
await allow.waitFor({ timeout: 90_000 });
await shot(m, "recovery-protect");
await allow.click();
check("Mama added the recovery rule with her passkey", !!(await said(m, "Done")).tx);
await m.reload();
const status = await m.getByTestId("protect-status").textContent({ timeout: 60_000 });
check(
  "her page says that they can now, together",
  status === "Tunde and Kemi together can put a new phone on your account.",
  status,
);
await m.goto(page);
await m.getByTestId("available").waitFor();
await m.waitForTimeout(5_000);
check("and her home stops asking", (await m.getByTestId("get-ready").count()) === 0);

// --- Mama loses her phone
const fresh = await s.phone("Mama's new phone", { passkeys: true });
await fresh.goto(`${page}/recovery`);
await fresh.getByLabel("Who are you?").selectOption({ label: "Mama" });
await fresh.getByRole("button", { name: "Make a passkey here and ask for help" }).click();
const code = (await fresh.getByTestId("my-code").textContent({ timeout: 120_000 }))?.trim() ?? "";
check("the new phone shows a code to read out", /^\d{3} \d{3}$/.test(code), code);
await shot(fresh, "recovery-new-phone");

for (const [who, p, expected] of [
  ["Tunde", tunde.page, "Signed. Waiting for one more helper."],
  ["Kemi", kemi.page, "Mama's new phone is on their account."],
] as const) {
  await p.goto(page);
  await p.getByTestId("help-note").click({ timeout: 60_000 });
  const card = p.getByTestId("help-request");
  const theirs = card.getByTestId("their-code").filter({ hasText: /\d{3} \d{3}/ });
  const seen = (await theirs.textContent({ timeout: 30_000 }))?.trim();
  check(`${who} sees the same code as the new phone`, seen === code, seen);
  if (who === "Tunde") await shot(p, "recovery-help");
  await card.getByRole("checkbox").check();
  await card.getByRole("button", { name: "Help Mama" }).click();
  const answer = (await card.getByRole("status").textContent({ timeout: 240_000 }))?.trim();
  check(`${who} signed on their own phone`, answer === expected, answer);
}

// --- The new phone signs in and pays; the old one can't
await fresh.getByRole("button", { name: "Sign in on this phone" }).click({ timeout: 60_000 });
await fresh.getByTestId("recovered").waitFor({ timeout: 90_000 });
await shot(fresh, "recovery-done");
check("the new phone is signed in to Mama's account", true);
await fresh.goto(`${page}/pay?to=${pharmacy.publicKey()}`);
await fresh.locator(".amount-input input").fill("1000");
await fresh.getByRole("button", { name: "Pay ₦1,000", exact: true }).click();
const paid = await said(fresh, "Paid");
check("Mama paid the pharmacy from her new phone", !!paid.tx, paid.tx);

// Her passkeys sync to a tablet that never saw any of this.
const tablet = await s.phone("Mama's tablet", { passkeys: fresh });
await tablet.goto(`${app}/me`);
await tablet.getByRole("button", { name: "Sign in with my passkey" }).click();
await tablet.getByRole("link", { name: "Adeyemi family" }).click({ timeout: 60_000 });
await tablet.getByText("Hello Mama. You can spend today:").waitFor({ timeout: 60_000 });
check("the new passkey opens her account on another device too", tablet.url() === page, tablet.url());

await m.goto(`${app}/me`);
await m.getByRole("heading", { name: "Join your family's pot" }).waitFor({ timeout: 60_000 });
await m.getByRole("button", { name: "Sign in with my passkey" }).click();
const refusal = await m.locator(".note.error").textContent({ timeout: 120_000 });
check("the lost phone's passkey can no longer sign in", !!refusal, refusal);
await shot(m, "recovery-old-phone");

const board = await s.api<{ requests: { status: string; hashes: string[] }[] }>(`/pots/${pot.pot}/recovery`);
const [request] = board.requests;
check(
  "the request is recovered, with the new key added and the old one removed on chain",
  request?.status === "recovered" && request.hashes.length === 2,
  request?.hashes,
);
s.save("recovery-e2e", { pot: pot.pot, mama: mama.addr, recovery: request, proof: await s.api("/proof") });
await s.end();
