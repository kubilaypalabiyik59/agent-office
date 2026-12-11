// V2a verification probe (committed for reproducibility).
// Requires: playwright-core at the repo root (npm i --no-save playwright-core),
// the local Chromium EXE path below, the backend on :8787 and a built frontend.
//
// Plays the demo-cross-module replay and verifies:
//  1. overlay counters match the fixture EXACTLY (counted from the fixture
//     itself: distinct call ids per agent, search vs page classification);
//  2. the domain-less glob animated library-browse (not a shelf read);
//  3. every animation job traces back to a source event (ground rule);
//  4. every inspector timeline entry carries a timestamp and maps to an
//     expected event; the architect/specialist inspectors show the right
//     current assignment;
//  5. all characters end at their own desks, never stacked (fix 0.3);
//  6. dev controls + technical title only with ?dev=1 (fix 0.5) and the
//     Replay demo button exists in the clean view (step 0.6).
// Screenshots go to docs/ (gitignored - vendor sprite pixels; never commit).
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";

const EXE = process.env.CHROME_EXE ?? `${process.env.LOCALAPPDATA}\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe`;
const BASE = "http://127.0.0.1:8787";
const FIXTURE = new URL("../fixtures/replay/demo-cross-module.jsonl", import.meta.url).pathname.replace(/^\//, "");

// Home node positions (frontend/src/map.ts NODES) — end-state check.
const HOME = {
  architect: [6, 5.45],
  finance: [2.8, 3.85],
  procurement: [2.8, 7.05],
  sales: [9.2, 3.85],
  "inventory-warehouse": [9.2, 7.05],
  production: [5.0, 7.95],
  visitor: [-2, 6.5],
  kubi: [1.3, 6.5],
};

// -- 1. expected counters, counted FROM the fixture ---------------------------
const childIdentity = new Map(); // child session id -> agent id
const expected = new Map(); // agent id -> { searches, pages }
const bump = (agent, kind) => {
  if (!expected.has(agent)) expected.set(agent, { searches: 0, pages: 0 });
  expected.get(agent)[kind]++;
};
const callsSeen = new Set();
let toolLines = 0;
for (const line of readFileSync(FIXTURE, "utf8").split("\n")) {
  const t = line.trim();
  if (!t) continue;
  const ev = JSON.parse(t);
  if (ev.type === "agent" && ev.agent?.id && ev.agent?.name) {
    const m = /^\s*\[([a-z0-9-]+)\s*\]/i.exec(ev.agent.name);
    if (m) childIdentity.set(ev.agent.id, m[1].toLowerCase());
  }
  if (ev.type !== "agent-tool") continue;
  toolLines++;
  const tool = ev.tool;
  if (callsSeen.has(tool.id)) continue; // running+done pairs count once
  callsSeen.add(tool.id);
  let agent = "architect";
  const prefix = /^([0-9a-f-]{36}):/.exec(tool.id ?? "");
  if (prefix) agent = childIdentity.get(prefix[1]) ?? "visitor";
  const name = (tool.name ?? "").toLowerCase().split("__").pop();
  if (name === "microsoft_docs_search" || name === "microsoft_code_sample_search" || name === "web_search") bump(agent, "searches");
  else if (name === "microsoft_docs_fetch" || name === "web_fetch" || name === "fetch_url") bump(agent, "pages");
}
console.log(`fixture: ${toolLines} raw agent-tool lines -> ${callsSeen.size} distinct calls`);
for (const [agent, c] of expected) console.log(`  expected ${agent}: 🔎 ${c.searches} · 📚 ${c.pages}`);

// -- 2. browser checks ---------------------------------------------------------
const browser = await chromium.launch({ executablePath: EXE, headless: true });
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures.push(label);
};

// Clean view: no dev bar, no technical title; Replay demo button present.
{
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => window.__v1dev !== undefined, null, { timeout: 20000 });
  check((await page.locator("#v1dev").count()) === 0, "clean view: no dev control bar");
  check(
    (await page.locator("text=every animation traces back to an event").count()) === 0,
    "clean view: no technical scene title",
  );
  check((await page.locator("#replay-demo").count()) === 1, "clean view: Replay demo button present");
  await page.close();
}
// Dev view: bar + title with ?dev=1.
{
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`${BASE}/?dev=1`);
  await page.waitForFunction(() => window.__v1dev !== undefined, null, { timeout: 20000 });
  check((await page.locator("#v1dev").count()) === 1, "dev view: control bar with ?dev=1");
  await page.close();
}

// -- 3. replay run --------------------------------------------------------------
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
await page.goto(`${BASE}/`);
await page.waitForFunction(() => window.__v1dev !== undefined, null, { timeout: 20000 });

const replay = await page.evaluate(async () => {
  const r = await fetch("/api/replay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "demo-cross-module" }),
  });
  return r.status;
});
check(replay === 202, `replay accepted (status ${replay})`);

// Mid-run: wait until the sales overlay shows its search, then capture the
// overlays + check the specialist's CURRENT ASSIGNMENT is the brief.
let overlayShot = false;
let assignmentSeen = false;
const deadline = Date.now() + 300000;
let drained = false;
while (Date.now() < deadline && !drained) {
  await page.waitForTimeout(250);
  const s = await page.evaluate(() => ({
    overlays: window.__v1dev.overlays(),
    jobs: window.__v1dev.activeJobs(),
    queues: window.__v1dev.queues(),
  }));
  const sales = s.overlays.find((o) => o.id === "sales");
  if (!overlayShot && sales && sales.searches >= 1) {
    overlayShot = true;
    await page.screenshot({ path: "docs/v2a-overlays.png" });
    console.log("shot: docs/v2a-overlays.png (mid-run overlays)");
    // Open the sales inspector while the assignment is still current.
    await page.evaluate(() => window.__v1dev.select("sales"));
    await page.waitForTimeout(300);
    const assign = await page.locator("#insp-assignment .insp-body").textContent();
    assignmentSeen = assign !== null && assign.includes("direct-delivery");
    await page.evaluate(() => window.__v1dev.select(null));
  }
  // Only judge the end state once the run has actually produced events
  // (otherwise the empty queues right after the POST would pass instantly).
  const eventsArrived = s.overlays.some((o) => o.firstAt !== null);
  if (overlayShot && eventsArrived && s.jobs.length === 0 && s.queues.every((q) => q.depth === 0)) {
    // Give walkers a moment to settle, then verify.
    await page.waitForTimeout(1500);
    const settled = await page.evaluate(() => window.__v1dev.state());
    const allIdle = settled.every((c) => !c.walking);
    const allHome = settled.every((c) => {
      const h = HOME[c.id];
      return h !== undefined && Math.abs(c.x - h[0]) < 0.01 && Math.abs(c.y - h[1]) < 0.01;
    });
    // Anti-stacking: no two characters within 0.3 m.
    let stacked = false;
    for (let i = 0; i < settled.length; i++) {
      for (let j = i + 1; j < settled.length; j++) {
        const d = Math.hypot(settled[i].x - settled[j].x, settled[i].y - settled[j].y);
        if (d < 0.3) stacked = true;
      }
    }
    if (allIdle && allHome && !stacked) {
      drained = true;
      check(true, "all characters settled at their own desks, none stacked");
    }
  }
}
check(drained, "run drained to the end state");
check(overlayShot, "mid-run overlay screenshot captured");
check(assignmentSeen, "sales inspector showed the delegate brief as CURRENT ASSIGNMENT mid-run");

// -- 4. counters vs fixture ------------------------------------------------------
const overlays = await page.evaluate(() => window.__v1dev.overlays());
for (const [agent, exp] of expected) {
  const got = overlays.find((o) => o.id === agent);
  check(
    got !== undefined && got.searches === exp.searches && got.pages === exp.pages,
    `counter ${agent}: 🔎 ${got?.searches} 📚 ${got?.pages} (fixture: ${exp.searches}/${exp.pages})`,
  );
}
const arch = overlays.find((o) => o.id === "architect");
check(arch !== undefined && arch.frozen === true, "architect elapsed frozen at run end");
const lia = overlays.find((o) => o.id === "sales");
check(lia !== undefined && lia.frozen === true && lia.confidence === "verified", "sales frozen + confidence verified");
const leo = overlays.find((o) => o.id === "procurement");
check(leo !== undefined && leo.frozen === true && leo.confidence === "partially verified", "procurement frozen + confidence partially verified");

// -- 5. ground rule: every job has a source event; glob -> library-browse ------
const jobs = await page.evaluate(() => window.__v1dev.jobLog());
const badJobs = jobs.filter((j) => !j.eventType || !Number.isFinite(j.eventAt));
check(badJobs.length === 0, `every animation job traces to an event (${jobs.length} jobs, ${badJobs.length} bad)`);
check(
  jobs.some((j) => j.char === "architect" && j.kind === "library-browse" && j.eventType === "tool_call"),
  "domain-less glob animated library-browse (walk to centre + all-shelf glow)",
);
check(
  !jobs.some((j) => j.kind === "kb-read" && j.char === "architect" && j.eventAt === jobs.find((x) => x.kind === "library-browse")?.eventAt),
  "glob did NOT animate a domain shelf read",
);

// -- 6. inspector content maps to events ----------------------------------------
const timelineOf = async () =>
  page.$$eval("#insp-history .insp-list li", (els) => els.map((e) => e.textContent ?? ""));

await page.evaluate(() => window.__v1dev.select("sales"));
await page.waitForTimeout(300);
let timeline = await timelineOf();
check(timeline.length === 5, `sales inspector: 5 timeline entries (got ${timeline.length})`);
check(timeline.every((t) => /^\d{2}:\d{2}:\d{2}/.test(t)), "sales timeline: every entry timestamped");
check(timeline.some((t) => t.includes("assigned:")), "sales: assigned (delegate in)");
check(timeline.some((t) => t.includes("search:")), "sales: search entry");
check(timeline.some((t) => t.includes("page fetched:")), "sales: page fetched entry");
check(timeline.some((t) => t.includes("answered (verified)")), "sales: answered (verified)");
check(timeline.some((t) => t.includes("done")), "sales: done entry");
const salesCounters = await page.locator("#insp-counters").textContent();
check(
  salesCounters.includes("🔎 1") && salesCounters.includes("📚 1"),
  `sales inspector counters: ${salesCounters?.trim()}`,
);
const salesAnswer = await page.locator("#insp-answer").textContent();
check(salesAnswer.includes("CONFIDENCE") || salesAnswer.includes("confidence:"), "sales: last answer + confidence shown");
await page.locator("#inspector").screenshot({ path: "docs/v2a-inspector-sales.png" });
console.log("shot: docs/v2a-inspector-sales.png");

await page.evaluate(() => window.__v1dev.select("architect"));
await page.waitForTimeout(300);
timeline = await timelineOf();
// 7 = 2 delegations sent + kb browse (glob) + 2 kb reads + kb write + done.
check(timeline.length === 7, `architect inspector: 7 timeline entries (got ${timeline.length})`);
check(timeline.some((t) => t.includes("delegated to sales:")), "architect: delegation to sales");
check(timeline.some((t) => t.includes("delegated to procurement:")), "architect: delegation to procurement");
check(timeline.some((t) => t.includes("kb browse (glob):")), "architect: kb browse (glob) entry");
check(timeline.filter((t) => t.includes("kb read:")).length === 2, "architect: 2 kb read entries with note names");
check(timeline.some((t) => t.includes("kb write:")), "architect: kb write entry");
check(timeline.some((t) => t.includes("done")), "architect: done entry");
const archAssignment = await page.locator("#insp-assignment .insp-body").textContent();
check(
  archAssignment !== null && archAssignment.includes("(none"),
  "architect: current assignment cleared after final (question answered)",
);
await page.locator("#inspector").screenshot({ path: "docs/v2a-inspector-architect.png" });
console.log("shot: docs/v2a-inspector-architect.png");

// Esc closes the inspector.
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
check((await page.locator("#inspector.hidden").count()) === 1, "Esc closes the inspector");

check(pageErrors.length === 0, `no page errors (${pageErrors.join("; ") || "none"})`);
await browser.close();

if (failures.length > 0) {
  console.log(`\nV2a verification FAILED (${failures.length}):`);
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
console.log("\nV2a verification PASSED");