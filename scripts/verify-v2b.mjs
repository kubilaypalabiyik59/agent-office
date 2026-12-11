// V2b step-1 verification: replays the demo fixture and checks that the
// answer card carries every canonical section, a clean KISA CEVAP (no leading
// **), and a visible footer (specialist chips + time), then screenshots the
// office and the panel. Requires: backend on :8787, built frontend.
import { chromium } from "playwright-core";

const EXE = process.env.CHROME_EXE ?? `${process.env.LOCALAPPDATA}\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe`;
const BASE = "http://127.0.0.1:8787";

const browser = await chromium.launch({ executablePath: EXE });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(BASE);
await page.waitForFunction(() => window.__v1dev !== undefined, null, { timeout: 20000 });
await page.waitForTimeout(600);
await page.screenshot({ path: "docs/verify-office.png" });

const status = await page.evaluate(async () => {
  const r = await fetch("/api/replay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "demo-cross-module" }),
  });
  return r.status;
});
console.log("replay status:", status);
await page.waitForSelector(".ans-card:not(.working) .ans-foot", { timeout: 240000 });
await page.waitForTimeout(400);

const info = await page.evaluate(() => {
  const card = document.querySelector(".ans-card:not(.working)");
  if (card === null) return { error: "no card" };
  const kisa = card.querySelector(".kisa-cevap .md");
  const foot = card.querySelector(".ans-foot");
  return {
    summaries: [...card.querySelectorAll("details > summary")].map((s) => s.textContent.trim()),
    kisaHead: kisa?.textContent.slice(0, 60) ?? null,
    footText: foot?.textContent.trim().slice(0, 120) ?? null,
    footVisible: foot !== null && foot.getBoundingClientRect().height > 0,
  };
});
console.log(JSON.stringify(info, null, 2));
const want = ["DETAY", "MODÜLLER ARASI ETKİ", "ÖNERİM", "BELİRSİZ OLANLAR"];
const missing = want.filter((t) => !info.summaries.includes(t));
if (missing.length > 0) console.log("MISSING SECTIONS:", missing);
if ((info.kisaHead ?? "").startsWith("*")) console.log("FAIL: kisa cevap starts with *");
await page.screenshot({ path: "docs/verify-panel.png" });
await browser.close();