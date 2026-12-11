// Probe: replay the demo, dump the rendered answer-card structure and a
// screenshot, so panel fixes can be verified against the real DOM.
// Requires: playwright-core at the repo root, backend on :8787, built frontend.
import { chromium } from "playwright-core";

const EXE = process.env.CHROME_EXE ?? `${process.env.LOCALAPPDATA}\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe`;
const BASE = "http://127.0.0.1:8787";
const OUT = new URL("../docs/probe-panel-card.png", import.meta.url).pathname.replace(/^\//, "");

const browser = await chromium.launch({ executablePath: EXE });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
await page.goto(BASE);
await page.waitForFunction(() => window.__v1dev !== undefined, null, { timeout: 20000 });

const status = await page.evaluate(async () => {
  const r = await fetch("/api/replay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "demo-cross-module" }),
  });
  return r.status;
});
console.log("replay status:", status);

// Wait for the finished card (footer present) — replay is paced, allow 4 min.
await page.waitForSelector(".ans-card:not(.working) .ans-foot", { timeout: 240000 });
await page.waitForTimeout(400);

const info = await page.evaluate(() => {
  const card = document.querySelector(".ans-card:not(.working)");
  if (card === null) return { error: "no card" };
  const summaries = [...card.querySelectorAll("details > summary")].map((s) => s.textContent.trim());
  const kisa = card.querySelector(".kisa-cevap");
  const chips = [...card.querySelectorAll(".src-chip")].map((c) => c.textContent.trim());
  const foot = card.querySelector(".ans-foot");
  return {
    summaries,
    kisaHead: kisa === null ? null : kisa.querySelector(".md")?.textContent.slice(0, 80),
    chips,
    footText: foot === null ? null : foot.textContent.trim(),
    cardTextLen: card.textContent.length,
  };
});
console.log(JSON.stringify(info, null, 2));
await page.screenshot({ path: OUT, fullPage: false });
console.log("screenshot:", OUT);
await browser.close();
