// The rest of the demo, on Stellar testnet: what the judge's path (judge.ts)
// doesn't touch. Mama's screens in Yoruba and Pidgin with bigger text, a receipt
// photo checked against its fingerprint on chain, a vote to change the reserve,
// Dayo's care and his emergency, the WhatsApp messages, the year page and the
// landing page. It also takes the pictures the landing page shows.
//   pnpm --filter @carepot/web e2e:demo
import { stage } from "./stage.js";

const s = await stage("demo", { demo: true, demoReady: 1 });
const { app, become, check, said, shot } = s;
const page = await s.phone("a visitor");
const home = await s.demoFamily(page, "Mama");
const txs: Record<string, string> = {};

// --- Mama's screen
await page.getByTestId("available").filter({ hasText: "₦" }).waitFor({ timeout: 60_000 });
check("the banner says it isn't real money", await page.getByText("Not real money.").isVisible());
await page.getByTestId("guide").getByRole("button", { name: "Hide" }).click();
await shot(page, "demo-mama-home");
await page.getByLabel("Language").selectOption({ label: "Yorùbá" });
await page.getByText("Iye tí ẹ lè ná lónìí").waitFor();
await page.getByRole("button", { name: "Ọ̀rọ̀ ńlá" }).click();
check(
  "Mama's screen switches to Yoruba with bigger text",
  (await page.locator("html.big-text").count()) === 1,
);
await shot(page, "demo-mama-yoruba-big");
await page.getByLabel("Èdè").selectOption({ label: "Pidgin" });
await page.getByText("Wetin you fit spend today").waitFor();
await shot(page, "demo-mama-pidgin");
await page.getByRole("button", { name: "Make writing big" }).click();
await page.getByLabel("Language").selectOption({ label: "English" });

// --- The pot arrives before the server says who she is: no page may take her for a stranger
let answer = () => {};
const answered = new Promise<void>((ok) => {
  answer = ok;
});
await page.route("**/api/demo", async (route) => {
  await answered;
  await route.continue();
});
const potCame = page.waitForResponse((r) => r.url().endsWith(`/api/pots/${home.split("/").pop()}`));
await page.goto(`${home}/pay`);
await potCame;
await page.waitForTimeout(500);
const meanwhile = await page.locator("main").innerText();
answer();
await page.getByRole("heading", { name: "Pay someone" }).waitFor({ timeout: 30_000 });
await page.unroute("**/api/demo");
check(
  "on a slow connection Mama isn't told that only Mama can pay",
  /^Loading/.test(meanwhile.trim()),
  meanwhile.slice(0, 80),
);

// --- A bigger bill, with a (made-up) receipt photo
const invoice = await page.context().newPage();
await invoice.setViewportSize({ width: 420, height: 300 });
await invoice.setContent(
  `<body style="margin:0;font:16px monospace;padding:24px;background:#fffdf7">OJA PHARMACY<br>Insulin, one month<br>TOTAL N30,000<br><br><b style="color:#a33">DEMO RECEIPT, MADE UP</b></body>`,
);
const photo = await invoice.screenshot({ type: "jpeg", quality: 80 });
await invoice.close();
await page.goto(`${home}/pay`);
await page.getByRole("button", { name: /^Oja Pharmacy/ }).click();
await page.locator(".amount-input input").fill("30000");
await page.getByLabel("Note (optional)").fill("Insulin for the month");
await page
  .locator('input[type="file"]')
  .setInputFiles({ name: "insulin.jpg", mimeType: "image/jpeg", buffer: photo });
await page.locator(".receipt-preview img").waitFor();
await page.getByRole("button", { name: "Ask the family for ₦30,000", exact: true }).click();
const held = await said(page, "Sent to the family", { keep: true });
txs.held = held.tx;
const tell = page.getByRole("dialog").getByRole("link", { name: "Tell them on WhatsApp" });
const message = decodeURIComponent((await tell.getAttribute("href")) ?? "");
check(
  "Mama can tell the family on WhatsApp, with a link to the bill",
  /^https:\/\/wa\.me\/\?text=Mama needs a yes/.test(message) && message.includes(`${home}/bill/`),
  message,
);
await shot(page, "demo-mama-held", false);
await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();

await become(page, "Tunde");
await page.goto(home);
const bill = page.locator("article.bill").filter({ hasText: "Insulin for the month" });
await bill.getByRole("button", { name: "See the receipt" }).click({ timeout: 60_000 });
await bill.getByText("Checked: this photo matches").waitFor({ timeout: 30_000 });
check("the receipt photo matches the fingerprint recorded on Stellar", true);
await bill.screenshot({ path: s.file("demo-receipt") });
await bill.getByRole("button", { name: "Approve" }).click();
txs.approved = (await said(page, "Approved and paid")).tx;
check("Tunde approved it", !!txs.approved, txs.approved);

// --- Kemi asks for a bigger reserve
await become(page, "Kemi");
await page.goto(`${home}/rules`);
await page.getByRole("button", { name: "Change the reserve" }).click({ timeout: 60_000 });
await page.getByLabel(/Keep this much for emergencies/).fill("40");
await page.getByRole("button", { name: "Ask the family", exact: true }).click();
txs.reserve = (await said(page, "The family has been asked")).tx;
check("Kemi asked the family for a bigger reserve", !!txs.reserve, txs.reserve);
await shot(page, "demo-rules");

// --- Dayo, the carer, logs care and raises an emergency; one yes pays it
await become(page, "Dayo");
await page.goto(`${home}/care`);
await page.getByRole("button", { name: "Errand" }).click({ timeout: 60_000 });
await page.getByLabel("Note (optional)").fill("Bought her pills and topped up the meter");
await page.getByRole("button", { name: "Log 1 h", exact: true }).click();
txs.care = (await said(page, "Logged")).tx;
check("Dayo logged an errand", !!txs.care, txs.care);
await shot(page, "demo-care");
await page.goto(`${home}/emergency`);
await page.getByRole("button", { name: /^Ring Road Clinic/ }).click({ timeout: 60_000 });
await page.locator(".amount-input input").fill("8000");
await page.getByLabel("What happened").fill("Fell at home, X-ray and dressing");
await page.getByRole("button", { name: /^Ask the family for/ }).click();
txs.emergency = (await said(page, "It's on the family's screens")).tx;
await become(page, "Tunde");
await page.goto(home);
const urgent = page.locator(".bill.urgent");
await urgent.waitFor({ timeout: 60_000 });
await shot(page, "demo-emergency");
await urgent.getByRole("button", { name: "Approve" }).click();
txs.emergencyPaid = (await said(page, "Approved and paid")).tx;
check("one approval paid Dayo's emergency", !!txs.emergencyPaid, txs.emergencyPaid);

// --- What the family can share
await page.goto(home);
const month = await page.getByRole("link", { name: "Share this month" }).getAttribute("href");
check("this month's summary opens in WhatsApp", !!month?.startsWith("https://wa.me/?text="));
await page.goto(`${home}/year/${new Date().getUTCFullYear()}`);
await page.locator(".stat b").first().filter({ hasText: /\d/ }).waitFor({ timeout: 60_000 });
check("the year in review shows what was sent home", true);
await shot(page, "demo-year");
await page.goto(`${home}/add`);
await page.locator(".amount-input input").fill("20");
await page.getByText(/The pot gets \$/).waitFor({ timeout: 60_000 });
await shot(page, "demo-tunde-add");
await page.goto(`${home}/ledger`);
const feed = page.locator(".ledger-list .feed");
await feed.getByText("Tunde approved").first().waitFor({ timeout: 60_000 });
const unnamed = await feed.getByText(/[GCM][A-Z2-7]{3}…/).count();
check("the ledger names every payee", unnamed === 0, unnamed);
await shot(page, "demo-ledger");

// --- The landing page, on a phone and on a laptop
await page.goto(`${app}/`);
await page.getByRole("heading", { name: /One pot for Mama/ }).waitFor();
await page.locator(".proof-items b").first().filter({ hasText: /\d/ }).waitFor({ timeout: 30_000 });
check("the landing page shows live counts", true);
await shot(page, "landing-phone");
const wide = await s.browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const desk = await wide.newPage();
await desk.goto(`${app}/`);
await desk.locator(".proof-items b").first().filter({ hasText: /\d/ }).waitFor({ timeout: 30_000 });
await shot(desk, "landing-desktop");

s.save("web-demo-e2e", { pot: home.split("/").pop(), txs, proof: await s.api("/proof") });
await s.end();
