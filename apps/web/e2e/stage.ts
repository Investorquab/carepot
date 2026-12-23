// What the end-to-end runs share: a Carepot server and the web app in front of
// it, started from this repository, and the phones that open it. Everything
// runs on Stellar testnet. The app calls /api on its own address, as it does in
// production. Browsers: `pnpm --filter @carepot/web exec playwright-core install chromium`.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BrowserContext,
  type CDPSession,
  chromium,
  type LaunchOptions,
  type Page,
} from "playwright-core";
import { build, preview } from "vite";
import { type Config, readConfig, start } from "../../api/src/server.js";

const web = fileURLToPath(new URL("../", import.meta.url));
const notes = fileURLToPath(new URL("../../../private/evidence", import.meta.url));
const OUT = existsSync(notes) ? notes : join(tmpdir(), "carepot-e2e");
const SHOTS = join(OUT, "screens");
mkdirSync(SHOTS, { recursive: true });
/** With an address after its name, a run walks that hosted site instead of one started here (`e2e:live`). */
const HOSTED = process.argv[2]?.replace(/\/+$/, "");
/** What a run on a hosted site leaves behind has names of its own. */
const named = (what: string) => (HOSTED ? `live-${what}` : what);

/** A port nobody is using. */
const freePort = () =>
  new Promise<number>((ok, no) => {
    const s = createServer();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => ok(typeof a === "object" && a ? a.port : 0));
    });
  });

/** A free testnet key for OpenZeppelin Channels, for runs that check the fees go through it. */
export async function channelsKey(): Promise<string> {
  const r = (await (await fetch("https://channels.openzeppelin.com/testnet/gen")).json()) as Record<
    string,
    string
  >;
  const key = r.apiKey ?? r.api_key ?? r.key ?? r.token;
  if (!key) throw new Error("no Channels key");
  return key;
}

/** A Carepot server and the web app in front of it, on two free ports. */
async function serve(name: string, settings: Partial<Config>) {
  const [port, sitePort] = [await freePort(), await freePort()];
  const app = `http://localhost:${sitePort}`;
  const server = await start({
    ...readConfig({}),
    dbPath: ":memory:",
    demo: false,
    pollMs: 2000,
    publicUrl: `${app}/api`,
    ...settings,
    port,
  });
  process.env.CAREPOT_API = `http://localhost:${port}`;
  const dist = `dist-e2e-${name}`;
  await build({ root: web, logLevel: "warn", build: { outDir: dist, emptyOutDir: true } });
  const site = await preview({
    root: web,
    logLevel: "error",
    build: { outDir: dist },
    preview: { port: sitePort, strictPort: true },
  });
  return { app, server, site };
}

/** Someone's phone, signed in with a passkey account. */
export interface Phone {
  page: Page;
  addr: string;
}

/**
 * A person's phone here is a browser of its own. Their passkeys are made and
 * used by Chrome's built-in test authenticator (WebAuthn over DevTools): the
 * keys and signatures are real P-256 ones that the contracts on testnet check,
 * but no fingerprint or face is involved.
 */
export async function stage(
  name: string,
  settings: Partial<Config> = {},
  browserOptions: LaunchOptions = {},
) {
  const log = (...a: unknown[]) => console.log(`[${name}]`, ...a);
  const failures: string[] = [];
  const check = (what: string, ok: boolean, got?: unknown) => {
    log(`${ok ? "ok  " : "FAIL"} ${what}${got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
    if (!ok) failures.push(what);
  };

  const here = HOSTED ? null : await serve(name, settings);
  const app = here?.app ?? (HOSTED as string);
  const browser = await chromium.launch(browserOptions);
  log(here ? `app ${app}, server ${process.env.CAREPOT_API}` : `the hosted site ${app}`);
  /** Every server a phone in this run asked for something. */
  const talkedTo = new Set<string>();

  /** Where each phone keeps its passkeys: Chrome's test authenticator. */
  const keys = new Map<Page, { cdp: CDPSession; authenticatorId: string }>();
  /**
   * A phone-sized browser of its own: its own storage and, with `passkeys`, a place
   * to keep them. Given another phone, it starts with that one's passkeys, the way
   * a second phone does when Google or Apple keeps them in step.
   */
  async function phone(who: string, o: { passkeys?: true | Page } = {}): Promise<Page> {
    const ctx: BrowserContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => check(`${who}'s phone shows no script error`, false, e.message));
    page.on("request", (r) => {
      const { host } = new URL(r.url());
      if (host) talkedTo.add(host);
    });
    page.on("response", async (r) => {
      // A server without the demo says so with a 404.
      if (r.url() === `${app}/api/demo` && r.status() === 404) return;
      if (r.url().startsWith(`${app}/api`) && r.status() >= 400)
        log(
          `(${who}) ${r.status()} ${r.url().slice(app.length)}`,
          (await r.text().catch(() => "")).slice(0, 300),
        );
    });
    if (o.passkeys) {
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      keys.set(page, { cdp, authenticatorId });
      const from = o.passkeys === true ? undefined : keys.get(o.passkeys);
      if (from) {
        const at = { authenticatorId: from.authenticatorId };
        const { credentials } = await from.cdp.send("WebAuthn.getCredentials", at);
        for (const credential of credentials)
          await cdp.send("WebAuthn.addCredential", { authenticatorId, credential });
      }
    }
    return page;
  }

  /** Someone who makes a passkey account in the app, on a phone of their own (`first`: got ready before it opens the app). */
  async function signUp(name: string, first?: (page: Page) => Promise<unknown>): Promise<Phone> {
    const page = await phone(name, { passkeys: true });
    await first?.(page);
    await page.goto(`${app}/me`);
    await page.getByLabel("Your first name").fill(name);
    await page.getByRole("button", { name: "Create my passkey" }).click();
    const addr = (await page.getByTestId("my-address").textContent({ timeout: 120_000 }))?.trim() ?? "";
    return { page, addr };
  }

  /** Opens the demo and becomes someone in a family of this visitor's own. Returns their pot's page. */
  async function demoFamily(page: Page, who: string) {
    await page.goto(`${app}/demo`);
    await page.getByRole("button", { name: new RegExp(`^${who}`) }).click({ timeout: 60_000 });
    await page.waitForURL(/\/pot\/C[A-Z2-7]{55}$/, { timeout: 180_000 });
    return page.url();
  }
  /** Changes person in the demo, with the menu in its banner. */
  async function become(page: Page, who: string) {
    const you = page.getByLabel("You are");
    const option = you.locator("option").filter({ hasText: new RegExp(`^${who}`) });
    await you.selectOption(await option.getAttribute("value"));
  }

  /** Makes a shop's code the way the shop does. Returns the link it holds. */
  async function shopCode(
    page: Page,
    shop: { name: string; bank: string; number: string; ngn?: string; note?: string },
  ) {
    await page.goto(`${app}/shop`);
    await page.getByLabel("Your shop's name").fill(shop.name);
    await page.getByRole("combobox", { name: /^Bank/ }).selectOption(shop.bank);
    await page.getByLabel("Account number").fill(shop.number);
    if (shop.ngn) await page.getByLabel("Amount (₦)").fill(shop.ngn);
    if (shop.note) await page.getByLabel("What it is for").fill(shop.note);
    await page.getByTestId("poster").locator("img.qr").waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Copy link" }).click();
    return page.evaluate(() => navigator.clipboard.readText());
  }

  /** Tells the server about a pot made outside the app. */
  const register = (pot: { pot: string; fromLedger: number }) =>
    fetch(`${app}/api/pots`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: pot.pot, fromLedger: pot.fromLedger }),
    });
  /** Asks the server something, through the app's own address. */
  const api = async <T>(path: string): Promise<T> => (await fetch(`${app}/api${path}`)).json() as Promise<T>;

  /** Waits for the result sheet to say `title`, and closes it. Returns what it said, and its transaction. */
  async function said(page: Page, title: string | RegExp, o: { keep?: boolean } = {}) {
    const sheet = page.getByRole("dialog");
    try {
      await sheet.getByRole("heading", { name: title, exact: true }).waitFor({ timeout: 180_000 });
    } catch (e) {
      log("the sheet said:", await sheet.textContent({ timeout: 1000 }).catch(() => "(no sheet)"));
      await shot(page, `${name}-stuck`);
      throw e;
    }
    const text = (await sheet.textContent()) ?? "";
    const tx = await sheet.getByRole("link", { name: "See it on Stellar" }).getAttribute("href");
    if (!o.keep) await sheet.getByRole("button", { name: /^(Done|Close)$/ }).click();
    return { text, tx: tx?.split("/").pop() ?? "" };
  }

  /** Where a picture is kept. */
  const file = (picture: string) => join(SHOTS, `${named(picture)}.png`);
  const shot = async (page: Page, picture: string, fullPage = true) => {
    // The menu sticks to the top of the window, so a picture of a whole page starts there.
    if (fullPage) await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({ path: file(picture), fullPage });
  };

  return {
    log,
    check,
    app,
    hosted: !here,
    talkedTo,
    /** The server started here. */
    get server() {
      if (!here) throw new Error("this run is on a hosted site, whose server is out of reach");
      return here.server;
    },
    phone,
    signUp,
    demoFamily,
    become,
    shopCode,
    register,
    api,
    said,
    file,
    shot,
    browser,
    /** Keeps what the run found next to the other evidence. */
    save: (name: string, what: Record<string, unknown>) =>
      writeFileSync(
        join(OUT, `${named(name)}.json`),
        `${JSON.stringify({ at: new Date().toISOString(), ...what, failures }, null, 2)}\n`,
      ),
    stopServer: () => here?.server.stop(),
    async end(): Promise<never> {
      await browser.close();
      here?.site.httpServer.close();
      here?.server.stop();
      log(failures.length ? `${failures.length} check(s) failed` : "all checks passed");
      process.exit(failures.length ? 1 : 0);
    },
  };
}
export type Stage = Awaited<ReturnType<typeof stage>>;
