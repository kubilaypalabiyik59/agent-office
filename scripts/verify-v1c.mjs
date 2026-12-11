// V1c step-4 verification probe (committed for reproducibility).
// Requires: `npm i --no-save playwright-core` at the repo root plus a local
// Chromium build (EXE below points at this machine's ms-playwright cache;
// adjust EXE for other machines), the backend on :8787 and a built frontend.
// Runs the synthetic demo-cross-module replay against the live backend and:
//  1. audits the animation job log — every job must carry its source event
//     type and "at" (ground rule: nothing animated that did not happen);
//  2. captures the four required screenshots into docs/ (gitignored);
//  3. fails (exit 1) if any job lacks a source event, a page error occurred,
//     or a required screenshot was missed.
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

const EXE = process.env.CHROME_EXE ?? `${process.env.LOCALAPPDATA}\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe`;
const BASE = "http://127.0.0.1:8787";

const browser = await chromium.launch({ executablePath: EXE, headless: true });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

const animLines = [];
const errors = [];
page.on("console", (msg) => {
  const t = msg.text();
  if (t.startsWith("[anim]")) animLines.push(t);
});
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${BASE}/`);
await page.waitForFunction(() => window.__v1dev !== undefined, null, { timeout: 20000 });
await page.evaluate(() => window.__v1dev.hideBar());

const replay = await page.evaluate(async () => {
  const r = await fetch("/api/replay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "demo-cross-module" }),
  });
  return { status: r.status, body: await r.json() };
});
console.log("replay start:", JSON.stringify(replay));

const shots = { jadePost: false, claraDesk: false, delivering: false, stamped: false };
const deadline = Date.now() + 300000;
let drained = false;
while (Date.now() < deadline && !drained) {
  await page.waitForTimeout(150);
  const s = await page.evaluate(() => ({
    flags: window.__v1dev.flags(),
    jobs: window.__v1dev.activeJobs(),
    queues: window.__v1dev.queues(),
  }));
  if (!shots.jadePost && s.flags.hasCard && !s.flags.hasStamp) {
    shots.jadePost = true;
    await page.screenshot({ path: "docs/v1c-jade-post.png" });
    console.log("shot: jade posting the card");
  }
  if (!shots.claraDesk && s.jobs.some((j) => j.id === "architect" && j.kind === "delegate-beat" && j.phase === 2)) {
    shots.claraDesk = true;
    await page.screenshot({ path: "docs/v1c-clara-specialist-desk.png" });
    console.log("shot: clara at the specialist desk");
  }
  if (!shots.delivering && s.jobs.some((j) => j.kind === "deliver" && j.phase === 1)) {
    shots.delivering = true;
    await page.screenshot({ path: "docs/v1c-answer-delivery.png" });
    console.log("shot: specialist delivering an answer (badge on arrival)");
  }
  if (!shots.stamped && s.flags.hasStamp) {
    shots.stamped = true;
    await page.screenshot({ path: "docs/v1c-stamped-card.png" });
    console.log("shot: stamped card");
  }
  // Finish once the stamp landed and every queue drained.
  if (shots.stamped && s.jobs.length === 0 && s.queues.every((q) => q.depth === 0)) {
    drained = true;
  }
}

// -- ground-rule audit ------------------------------------------------------------
const jobs = await page.evaluate(() => window.__v1dev.jobLog());
let bad = 0;
for (const j of jobs) {
  const ok = typeof j.eventType === "string" && j.eventType.length > 0 && Number.isFinite(j.eventAt);
  if (!ok) {
    bad++;
    console.log("JOB WITHOUT SOURCE EVENT:", JSON.stringify(j));
  }
}
const report = jobs.map((j) => `${j.char}\t${j.kind}\t${j.eventType}@${j.eventAt}`).join("\n");
writeFileSync(`${process.env.TEMP}\\v1c-jobs.txt`, report);
console.log("--- animation job log (char / kind / source event) ---");
console.log(report);
console.log(`jobs: ${jobs.length}, without a source event: ${bad}`);
console.log(`[anim] console lines: ${animLines.length}`);
console.log("page errors:", errors.length > 0 ? errors : "none");
console.log("screenshots:", JSON.stringify(shots));
await browser.close();

const allShots = Object.values(shots).every(Boolean);
if (bad > 0 || errors.length > 0 || !allShots || !drained) process.exit(1);
console.log("V1c verification PASSED");