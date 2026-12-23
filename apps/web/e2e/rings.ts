// Phones that ring, on Stellar testnet: Mama asks for money on one phone, and
// Tunde's rings with Carepot closed. One tap opens her bill, he says yes, and her
// phone tells her. The bill, the approval and the payment are real; what is
// stood in for, and how, is in ringing.ts.
//   pnpm --filter @carepot/web e2e:rings
import { pushServiceForPhones, WITH_NOTIFICATIONS } from "./ringing.js";
import { stage } from "./stage.js";

const service = await pushServiceForPhones();
const s = await stage(
  "rings",
  { demo: true, demoReady: 1, pushServices: [service.origin] },
  WITH_NOTIFICATIONS,
);
const { app, check, said, shot } = s;
const txs: Record<string, string> = {};

// --- Mama's phone, and Tunde's on the same demo family
const mama = await service.canRing(await s.phone("mama"), "mama", app);
const home = await s.demoFamily(mama.page, "Mama");
const pot = home.split("/").pop() ?? "";
await shot(mama.page, "rings-mama-offer");
await mama.turnOn(mama.page);
const hello = await mama.rings(/now rings for Mama/);
check("Mama's phone rings once to show that it works", /now rings for Mama/.test(hello.title), hello);
const asked = JSON.parse((await mama.page.evaluate(() => localStorage.getItem("asked-with"))) ?? "[]");
const { key } = await s.api<{ key: string }>("/phones/key");
check("the browser was asked with this server's key", Buffer.from(asked).toString("base64url") === key);

await mama.page.getByTestId("guide").getByRole("button", { name: "Second phone" }).click();
const link = (await mama.page.getByRole("dialog").locator(".address").textContent())?.trim() ?? "";
await shot(mama.page, "rings-second-phone", false);
await mama.page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
const tunde = await service.canRing(await s.phone("tunde"), "tunde", app);
await tunde.page.goto(link);
await tunde.page.getByRole("button", { name: /^Tunde/ }).click({ timeout: 60_000 });
await shot(tunde.page, "rings-tunde-offer");
await tunde.turnOn(tunde.page);
await tunde.rings(/now rings for Tunde/);
await tunde.page.close();
check(
  "Tunde's phone has no Carepot page open",
  tunde.ctx.pages().every((p) => !p.url().startsWith(app)),
);

// --- A bill over her limit
await mama.page.goto(`${home}/pay`);
await mama.page.getByRole("button", { name: /^Estate power vendor/ }).click({ timeout: 60_000 });
await mama.page.locator(".amount-input input").fill("35000");
await mama.page.getByLabel("Note (optional)").fill("Light for the month");
await mama.page.getByRole("button", { name: "Ask the family for ₦35,000" }).click();
const held = await said(mama.page, "Sent to the family", { keep: true });
txs.held = held.tx;
check("Mama is told whose phone rings", held.text.includes("Ringing now: Tunde."), held.text);
await shot(mama.page, "rings-mama-asked", false);
await mama.page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
const ring = await tunde.rings(/^Mama needs a yes/);
check(
  "Tunde's phone rings, in pounds, with Carepot closed",
  /^Mama needs a yes: £\d+\.\d\d to Estate power vendor$/.test(ring.title),
  ring,
);
const bill = await tunde.tap(/^Mama needs a yes/);
await bill.getByRole("button", { name: "Approve" }).click({ timeout: 60_000 });
const you = await bill.getByLabel("You are").locator("option:checked").textContent();
check("one tap opens her bill, as Tunde", /\/bill\/\d+$/.test(bill.url()) && !!you?.startsWith("Tunde"), [
  bill.url(),
  you,
]);
txs.approved = (await said(bill, "Approved and paid")).tx;
const paid = await mama.rings(/^Paid/);
check(
  "Mama's phone tells her that he said yes",
  /₦[\d,]+ to Estate power vendor$/.test(paid.title) && paid.body === "Tunde said yes.",
  paid,
);

// --- An emergency, called off again
await mama.page.goto(`${home}/emergency`);
await mama.page.getByRole("button", { name: /^Ring Road Clinic/ }).click({ timeout: 60_000 });
await mama.page.locator(".amount-input input").fill("20000");
await mama.page.getByLabel("What happened").fill("Fell at home, X-ray");
await mama.page.getByRole("button", { name: /^Ask the family for/ }).click();
const raised = await said(mama.page, "It's on the family's screens");
txs.emergency = raised.tx;
check(
  "the emergency page says who still has to be called",
  raised.text.includes("Ringing now: Tunde. No phone rings for Bisi, Kemi and Dayo, so call them."),
  raised.text,
);
const urgent = await tunde.rings(/^EMERGENCY/);
check("an emergency stays on the screen until it's answered", urgent.requireInteraction, urgent);
await mama.page.goto(home);
await mama.page.getByRole("link", { name: "Remind them, or cancel it" }).click({ timeout: 60_000 });
await mama.page.getByRole("button", { name: "Cancel this request" }).click({ timeout: 60_000 });
txs.cancelled = (await said(mama.page, "Cancelled")).tx;
const off = await tunde.rings(/^Not needed any more/);
const left = (await tunde.shown()).filter((n) => /EMERGENCY|Not needed/.test(n.title));
check(
  "when she calls it off, the ring is replaced without a sound",
  off.silent === true && left.length === 1,
  left,
);

// --- Turned off again
await bill.goto(home);
await bill.getByTestId("ring").getByRole("button", { name: "Stop" }).click({ timeout: 60_000 });
await bill.getByRole("button", { name: "Ring this phone" }).waitFor();
const { rings } = await s.api<{ rings: string[] }>(`/pots/${pot}`);
check("Tunde's phone is off, Mama's still on", rings.length === 1, rings);

s.save("rings-e2e", { pot, txs, messages: service.got.map((g) => ({ to: g.to, ...g.message })) });
service.close();
await s.end();
