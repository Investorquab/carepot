// Renders the made-up market receipts the demo keeper attaches to Mama's daily
// food run (one per item in keeper.ts FOOD). Each says it is a demo receipt.
// Run once: pnpm --filter @carepot/api exec tsx scripts/make-demo-receipts.ts
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FOOD } from "../src/keeper.js";

const out = fileURLToPath(new URL("../demo-receipts/", import.meta.url));
mkdirSync(out, { recursive: true });
const { chromium } = await import("/opt/node22/lib/node_modules/playwright/index.mjs" as string);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 360, height: 480 }, deviceScaleFactor: 1.5 });
const NGN_PER_USD = 1460; // a fixed round number for these made-up receipts, not a live rate
for (const [i, [items, usd]] of FOOD.entries()) {
  const lines = items
    .split(/,| and /)
    .map((s) => s.trim())
    .filter(Boolean);
  const total = Math.round((Number(usd) * NGN_PER_USD) / 50) * 50;
  const each = lines.map((_, j) => (j < lines.length - 1 ? Math.round(total / lines.length / 50) * 50 : 0));
  each[each.length - 1] = total - each.slice(0, -1).reduce((a, b) => a + b, 0);
  await page.setContent(`<!doctype html><body style="margin:0;background:#e9e4da;font:15px/1.45 'Courier New',monospace;color:#222">
  <div style="margin:18px;padding:18px 20px;background:#fffdf7;box-shadow:0 2px 6px #0002">
    <div style="text-align:center;font-weight:700;font-size:17px">BODIJA MARKET STALL</div>
    <div style="text-align:center;font-size:12px">Bodija, Ibadan</div>
    <div style="text-align:center;font-size:12px;margin-bottom:10px">Sold to: Mama Adeyemi</div>
    <hr style="border:0;border-top:1px dashed #555">
    ${lines.map((l, j) => `<div style="display:flex;justify-content:space-between"><span>${l}</span><span>N${each[j]?.toLocaleString("en-NG")}</span></div>`).join("")}
    <hr style="border:0;border-top:1px dashed #555">
    <div style="display:flex;justify-content:space-between;font-weight:700"><span>TOTAL</span><span>N${total.toLocaleString("en-NG")}</span></div>
    <div style="margin-top:14px;text-align:center;font-size:11px;color:#a33">DEMO RECEIPT. MADE UP FOR THE CAREPOT TESTNET DEMO.</div>
  </div></body>`);
  const h = await page.locator("div").first().boundingBox();
  await page.screenshot({
    path: `${out}food-${i}.jpg`,
    type: "jpeg",
    quality: 72,
    clip: { x: 0, y: 0, width: 360, height: Math.ceil((h?.height ?? 400) + 36) },
  });
}
await browser.close();
console.log(`wrote ${FOOD.length} receipts to ${out}`);
