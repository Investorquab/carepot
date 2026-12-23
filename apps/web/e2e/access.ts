// Every page of the app, opened by the people who use it, and checked with axe
// against WCAG 2.2 (levels A and AA): names for screen readers, contrast, the
// size of what you tap, headings, labels. Also that nothing has to be scrolled
// sideways on a screen 320 pixels wide, and that the first page can be read
// without JavaScript. The pages show a real family on Stellar testnet.
// A machine finds only part of what can be wrong; it doesn't replace people.
//   pnpm --filter @carepot/web e2e:access
import { createRequire } from "node:module";
import type { AxeResults, RunOptions } from "axe-core";
import type { Page } from "playwright-core";
import { stage } from "./stage.js";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const RULES: RunOptions = {
  runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
  resultTypes: ["violations", "incomplete"],
};

const s = await stage("access", { demo: true, demoReady: 1 });
const { app, check, log } = s;
const seen: Record<string, { rules: number; unsure: string[] }> = {};

/** Checks what a page shows now, on a phone, a laptop and a very narrow screen. */
async function look(page: Page, what: string) {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: AXE });
  for (const [width, height] of [
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    const r = (await page.evaluate(
      (o) => (window as unknown as { axe: { run(o: RunOptions): Promise<AxeResults> } }).axe.run(o),
      RULES,
    )) as AxeResults;
    const wrong = r.violations.map((v) => ({
      rule: v.id,
      why: v.help,
      where: v.nodes.slice(0, 4).map((n) => `${n.target.join(" ")}  ${n.html.slice(0, 120)}`),
    }));
    check(`${what}, ${width} wide: nothing wrong`, wrong.length === 0, wrong.length ? wrong : undefined);
    seen[`${what} (${width})`] = {
      rules: r.passes.length + r.violations.length,
      unsure: r.incomplete.map((v) => v.id),
    };
  }
  await page.setViewportSize({ width: 320, height: 640 });
  const wide = await page.evaluate(() => {
    const max = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= max) return [];
    return [...document.querySelectorAll("body *")]
      .filter((e) => e.getBoundingClientRect().right > max + 1)
      .slice(0, 5)
      .map((e) => e.outerHTML.slice(0, 120));
  });
  check(`${what}, 320 wide: no sideways scrolling`, wide.length === 0, wide.length ? wide : undefined);
  await page.setViewportSize({ width: 390, height: 844 });
}

/** Opens an address, waits until it says `ready`, and checks it. */
async function open(page: Page, who: string, url: string, ready: string | RegExp) {
  await page.goto(url);
  await page.getByText(ready).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
  await look(page, `${url.replace(app, "").replace(/C[A-Z2-7]{55}/, "…") || "/"} as ${who}`);
}

/** A code with the pharmacy's name and somebody else's account. */
const SWAPPED = { name: "Oja Pharmacy", bank: "Opay", number: "8012345678" };

// ------------------------------------------------------------- without the demo
async function visitor() {
  const page = await s.phone("a visitor");
  await open(page, "a visitor", `${app}/`, "One pot for Mama.");
  await open(page, "a visitor", `${app}/app`, "Your first name");
  await open(page, "a visitor", `${app}/me`, "Your first name");
  await open(page, "a visitor", `${app}/start`, "First make your passkey");
  await open(page, "a visitor", `${app}/nowhere`, "Page not found");
  await open(page, "a visitor", `${app}/demo`, "Mama");
  await open(page, "a visitor", `${app}/shop`, "Your shop's name");
  const code = await s.shopCode(page, SWAPPED);
  await look(page, "/shop with a code");
  await open(page, "a visitor", code, "Try it in a demo family");
}

async function organiser() {
  const { page, addr } = await s.signUp("Tunde");
  await look(page, "/me signed in");
  await page.goto(`${app}/start`);
  await page.getByLabel("Name of the pot").fill("Okafor family");
  await page.getByLabel("Your first name").fill("Tunde");
  await look(page, "/start signed in");
  await page.getByRole("button", { name: "Start and get the invite link" }).click();
  const link = (await page.getByTestId("invite-link").textContent({ timeout: 30_000 }))?.trim() ?? "";
  await page.getByRole("heading", { name: "Set the rules" }).waitFor();
  await page.getByRole("button", { name: "Add a trusted payee" }).click();
  await look(page, "a draft as the one who started it");
  const kemi = await s.phone("Kemi");
  await kemi.goto(link);
  await kemi.waitForTimeout(500);
  await look(kemi, "an invite without a passkey");
  log("organiser", addr);
}

// ---------------------------------------------------------- inside a demo family
async function family() {
  const mama = await s.phone("Mama");
  const home = await s.demoFamily(mama, "Mama");
  const at = (path: string) => `${home}${path}`;
  const year = new Date().getFullYear();
  await open(mama, "Mama", home, "Pay someone");
  await mama.getByRole("button", { name: "Second phone" }).click();
  const link = (await mama.getByRole("dialog").getByTestId("link").textContent()) ?? "";
  await mama.getByRole("dialog").getByRole("img").waitFor();
  await look(mama, "the second phone's sheet");
  await mama.keyboard.press("Escape");
  const join = async (who: string) => {
    const page = await s.phone(who);
    await page.goto(link);
    await page.getByRole("button", { name: new RegExp(`^${who}`) }).click();
    await page.waitForURL(home);
    return page;
  };

  await Promise.all([
    (async () => {
      const page = mama;
      const speak = (label: string) => page.getByLabel(/Language|Èdè/).selectOption({ label });
      await page.getByText(/^All \d steps$/).click();
      await page.getByRole("button", { name: "Bigger text" }).click();
      await look(page, "Mama's home with bigger text and the path open");
      await page.getByRole("button", { name: "Bigger text" }).click();
      await speak("Pidgin");
      await page.getByText("Wetin you fit spend today").waitFor();
      await look(page, "Mama's home in Pidgin");
      await speak("Yorùbá");
      await page.getByText("Iye tí ẹ lè ná lónìí").waitFor();
      await look(page, "Mama's home in Yoruba");
      await open(page, "Mama in Yoruba", at("/pay"), "Sanwó fún ẹnìkan");
      await open(page, "Mama in Yoruba", at("/emergency"), "Pàjáwìrì");
      await speak("English");
      await page.getByRole("button", { name: /^Ring Road Clinic/ }).click();
      await page.locator(".amount-input input").fill("30000");
      await page
        .getByTestId("emergency-answer")
        .getByText(/pays it at once/)
        .waitFor({ timeout: 30_000 });
      await look(page, "/emergency filled in");
      await open(page, "Mama", at("/pay"), "Oja Pharmacy");
      await page.getByRole("button", { name: /^Estate power vendor/ }).click();
      await page.locator(".amount-input input").fill("35000");
      await page.getByRole("button", { name: /^Ask the family for/ }).waitFor({ timeout: 30_000 });
      await look(page, "/pay filled in, over the limit");
      await page.getByRole("button", { name: "Pay someone else" }).click();
      await look(page, "/pay to someone new");
      await open(page, "Mama", at("/cashout"), "Cash out to naira");
      const swapped = await s.shopCode(page, SWAPPED);
      await open(page, "Mama", swapped, "this is not the Oja Pharmacy your family trusts");
    })(),
    (async () => {
      const page = await join("Tunde");
      await open(page, "Tunde", home, "Approve");
      await open(page, "Tunde", at("/add"), "Add money");
      await page.getByRole("button", { name: /^Your share of a month/ }).click();
      await page.getByRole("button", { name: "Every month", exact: true }).click();
      await page.getByText(/and then every 30 days/).waitFor();
      await look(page, "/add, every month");
      await page.getByRole("button", { name: "Give every month" }).click();
      await s.said(page, "Every month from now on");
      await page.getByTestId("monthly").waitFor({ timeout: 60_000 });
      await look(page, "/add with a monthly payment running");
      await open(page, "Tunde", at("/ledger"), "Where the money went");
      await open(page, "Tunde", at("/rules"), "Trusted payees");
      await page.locator("details").evaluateAll((all) => {
        for (const d of all) (d as HTMLDetailsElement).open = true;
      });
      await look(page, "/rules as Tunde, everything open");
      await open(page, "Tunde", at("/bill/2"), "Approve");
    })(),
    (async () => {
      const page = await join("Dayo");
      await open(page, "Dayo", home, "Log care");
      await open(page, "Dayo", at("/care"), /hours/i);
      await open(page, "Dayo", at("/bill/1"), "What happened");
      await open(page, "Dayo", at("/recovery"), /phone is lost/i);
      await open(page, "Dayo", at(`/year/${year}`), String(year));
    })(),
    (async () => {
      // Any pot can be read without signing in, as the example family is.
      const page = await s.phone("a stranger");
      await open(page, "a stranger", home, "without signing in");
      await open(page, "a stranger", at("/ledger"), "Where the money went");
      await open(page, "a stranger", at("/rules"), "Trusted payees");
      await open(page, "a stranger", at("/bill/1"), "What happened");
    })(),
  ]);
}

await Promise.all([visitor(), organiser(), family()]);

// -------------------------------------------------------------- without scripts
const plain = await s.browser.newContext({ javaScriptEnabled: false });
const first = await plain.newPage();
await first.goto(app);
const text = await first.locator("main").innerText();
check(
  "the first page can be read without JavaScript",
  ["One pot for Mama.", "The contract enforces", "For judges", "Built on Stellar"].every((t) =>
    text.includes(t),
  ),
  `${text.length} characters`,
);
await plain.close();

const unsure = [...new Set(Object.values(seen).flatMap((v) => v.unsure))];
log(`${Object.keys(seen).length} views checked; axe could not decide on its own about: ${unsure.join(", ")}`);
s.save("access-e2e", { views: seen });
await s.end();
