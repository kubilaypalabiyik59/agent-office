// V2a character inspector (design §3 + Kubi's V2a scope): clicking a
// character opens a popover with everything derived from REAL EVENTS ONLY —
// the store's run history, the agent stats and the scene's pending animation
// queue. Nothing is predicted: the "up next" list shows jobs already queued
// from past events, never future work.

import { store } from "./store.ts";
import { agentStats, classifySource, formatElapsed } from "./agent-stats.ts";
import { decideApproval } from "./client.ts";
import type { OfficeEvent } from "./types.ts";
import { t, tf, agentLabel, onLangChange } from "./i18n.ts";

/** Pending animation jobs per character, supplied by the scene (the queue
 *  lives in Phaser-land; the inspector only reads it). */
export type UpNextProvider = (charId: string) => Array<{ kind: string; eventType: string; eventAt: number }>;

let upNextProvider: UpNextProvider | null = null;

/** The scene registers its queue snapshot function on create(). */
export function setUpNextProvider(p: UpNextProvider): void {
  upNextProvider = p;
}

// -- small helpers -----------------------------------------------------------

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function clip(s: string, n: number): string {
  const oneLine = s.replace(/\s+/g, " ").trim();
  return oneLine.length > n ? `${oneLine.slice(0, n)}…` : oneLine;
}

/** Note name for a kb path: "kb/sales/direct-delivery-x.md" -> "direct-delivery-x". */
function noteName(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.md$/i, "");
}

interface TimelineEntry {
  at: number;
  text: string;
  /** Clickable source URL (pages fetched). */
  url?: string;
}

/** Every timeline entry for one agent, in event order — each one maps to a
 *  specific event in the run history (ground rule). */
function timelineFor(history: OfficeEvent[], agentId: string): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  const seenCalls = new Set<string>();
  for (const e of history) {
    switch (e.type) {
      case "delegate":
        if (e.to === agentId) out.push({ at: e.at, text: `${t("insp.assigned")}${clip(e.brief ?? e.summary, 140)}` });
        else if (e.from === agentId) out.push({ at: e.at, text: `${t("insp.delegated")}${e.to}: ${clip(e.brief ?? e.summary, 140)}` });
        break;
      case "tool_call": {
        if (e.agent !== agentId) break;
        if (e.callId !== undefined) {
          if (seenCalls.has(e.callId)) break;
          seenCalls.add(e.callId);
        }
        if (e.kind === "read" && e.path !== undefined) {
          if (e.path.includes("*")) out.push({ at: e.at, text: `${t("insp.kbBrowse")}${clip(e.path, 80)}` });
          else if (e.path.startsWith("kb/")) out.push({ at: e.at, text: `${t("insp.kbRead")}${noteName(e.path)}` });
          else out.push({ at: e.at, text: `${t("insp.readFile")}${clip(e.path, 80)}` });
        } else if (e.kind === "write" && e.path !== undefined) {
          out.push({ at: e.at, text: `${t("insp.kbWrite")}${noteName(e.path)}` });
        } else {
          const c = classifySource(e.tool);
          if (c === "search") out.push({ at: e.at, text: `${t("insp.search")}${clip(e.summary, 100)}` });
          else if (c === "page") out.push({ at: e.at, text: `${t("insp.pageFetched")}${clip(e.summary, 80)}`, ...(e.url !== undefined ? { url: e.url } : {}) });
          else out.push({ at: e.at, text: `${e.tool}: ${clip(e.summary, 100)}` });
        }
        break;
      }
      case "answer":
        if (e.from === agentId) out.push({ at: e.at, text: `${t("insp.answered")}${e.confidence})` });
        break;
      case "status":
        if (e.agent === agentId && e.state === "done") out.push({ at: e.at, text: t("insp.done") });
        break;
      case "approval_request":
        if (e.agent === agentId) out.push({ at: e.at, text: `${t("insp.approvalRequested")}${e.tool} — ${clip(e.summary, 80)}` });
        break;
      default:
        break;
    }
  }
  return out;
}

/** CURRENT ASSIGNMENT: the brief a specialist received (until they answer)
 *  or, for the architect, the question being handled (until final). */
function currentAssignment(history: OfficeEvent[], agentId: string): string | null {
  if (agentId === "architect") {
    for (const e of history) if (e.type === "final") return null; // answered
    return store.state.lastQuestion?.text ?? null;
  }
  let brief: string | null = null;
  let delegateAt = -1;
  for (const e of history) {
    if (e.type === "delegate" && e.to === agentId) {
      brief = e.brief ?? e.summary;
      delegateAt = e.at;
    }
    if (e.type === "answer" && e.from === agentId && e.at >= delegateAt) brief = null;
  }
  return brief;
}

// -- DOM ---------------------------------------------------------------------

let root: HTMLDivElement | null = null;
let timer: number | null = null;

function el(id: string): HTMLElement {
  return root!.querySelector<HTMLElement>(`#${id}`)!;
}

function build(): void {
  root = document.createElement("div");
  root.id = "inspector";
  root.className = "hidden";
  root.innerHTML = `
    <div class="insp-head">
      <span id="insp-title"></span>
      <button id="insp-close" type="button" title="Close (Esc)">×</button>
    </div>
    <div id="insp-meta"></div>
    <div id="insp-approval" class="insp-approval hidden"></div>
    <div id="insp-assignment"></div>
    <div id="insp-upnext"></div>
    <div id="insp-counters"></div>
    <div id="insp-answer"></div>
    <div id="insp-history"></div>
  `;
  document.body.append(root);
  el("insp-close").onclick = () => store.select(null);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !root!.classList.contains("hidden")) store.select(null);
  });
}

function section(id: string, title: string, body: HTMLElement | string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "insp-section";
  // Keep the section's id across re-renders (replaceWith swaps the node).
  wrap.id = id;
  const h = document.createElement("div");
  h.className = "insp-title";
  h.textContent = title;
  wrap.append(h);
  if (typeof body === "string") {
    const p = document.createElement("div");
    p.className = "insp-body";
    p.textContent = body;
    wrap.append(p);
  } else {
    wrap.append(body);
  }
  return wrap;
}

function render(): void {
  if (root === null) return;
  const id = store.state.selected;
  const view = id ? store.state.agents.get(id) : undefined;
  if (id === null || !view) {
    root.classList.add("hidden");
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    return;
  }
  root.classList.remove("hidden");
  const history = store.state.history;
  const stats = agentStats(history, id, Date.now());

  el("insp-title").textContent = agentLabel(id);
  el("insp-close").title = t("insp.close");
  el("insp-meta").textContent = [
    `${t("insp.state")}${view.state ?? "idle"}`,
    stats.frozen ? t("insp.elapsedFrozen") : t("insp.elapsedTicking"),
  ].join("  ·  ");

  // Pending approval (waving character): V2b step 3 — decide right here.
  const approvalBox = el("insp-approval");
  approvalBox.classList.toggle("hidden", view.raisedApprovalId === null);
  approvalBox.textContent = "";
  if (view.raisedApprovalId !== null) {
    const p = store.state.pending.get(view.raisedApprovalId);
    approvalBox.textContent = p
      ? `${t("insp.pendingApproval")}${p.tool} — ${clip(p.summary, 120)}`
      : t("insp.pendingApprovalShort");
    if (p !== undefined) {
      const decide = (decision: "approve" | "deny"): void => {
        decideApproval(p.id, decision).catch((err: unknown) => {
          store.apply({ type: "error", message: err instanceof Error ? err.message : String(err), at: Date.now() });
        });
      };
      const approve = document.createElement("button");
      approve.textContent = t("btn.approve");
      approve.className = "approve";
      approve.onclick = () => decide("approve");
      const deny = document.createElement("button");
      deny.textContent = t("btn.deny");
      deny.className = "deny";
      deny.onclick = () => decide("deny");
      approvalBox.append(approve, deny);
    }
  }

  // Current assignment.
  const assignment = currentAssignment(history, id);
  root.querySelector("#insp-assignment")?.replaceWith(
    section("insp-assignment", t("insp.assignment"), assignment ?? t("insp.noAssignment")),
  );

  // Up next: queued-but-unplayed animation jobs (real past events only).
  const jobs = upNextProvider ? upNextProvider(id) : [];
  const upNextBox = document.createElement("div");
  upNextBox.className = "insp-body";
  if (jobs.length === 0) {
    upNextBox.textContent = t("insp.queueEmpty");
  } else {
    const ul = document.createElement("ul");
    ul.className = "insp-list";
    for (const j of jobs) {
      const li = document.createElement("li");
      li.textContent = `${j.kind}  ← ${j.eventType} @ ${timeOf(j.eventAt)}`;
      ul.append(li);
    }
    upNextBox.append(ul);
  }
  root.querySelector("#insp-upnext")?.replaceWith(section("insp-upnext", t("insp.upnext"), upNextBox));

  // Counters.
  const conf = stats.confidence ?? "unknown";
  el("insp-counters").textContent = tf("insp.counters", {
    time: formatElapsed(stats.elapsedMs),
    searches: stats.searches,
    pages: stats.pages,
    conf,
  });

  // Last answer: full text + confidence + sources as clickable links.
  const answerBox = document.createElement("div");
  answerBox.className = "insp-body";
  if (stats.lastAnswer === null) {
    answerBox.textContent = t("insp.noAnswer");
  } else {
    const meta = document.createElement("div");
    meta.className = "insp-muted";
    meta.textContent = `${timeOf(stats.lastAnswer.at)} · ${t("insp.confidence")}${stats.lastAnswer.confidence}`;
    const pre = document.createElement("pre");
    pre.className = "insp-pre";
    pre.textContent = stats.lastAnswer.full;
    answerBox.append(meta, pre);
  }
  const sources = history.filter(
    (e): e is Extract<OfficeEvent, { type: "tool_call" }> =>
      e.type === "tool_call" && e.agent === id && classifySource(e.tool) === "page" && e.url !== undefined,
  );
  const seen = new Set<string>();
  const srcList = document.createElement("ul");
  srcList.className = "insp-list";
  for (const s of sources) {
    if (s.url === undefined || seen.has(s.url)) continue;
    seen.add(s.url);
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = s.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    // V2c: prefer the page title (merged from the tool_title event); the URL
    // stays the link target and tooltip.
    a.textContent = s.title !== undefined && s.title.trim().length > 0 ? s.title : s.url;
    a.title = s.url;
    li.append(a);
    srcList.append(li);
  }
  if (srcList.childElementCount > 0) {
    const h = document.createElement("div");
    h.className = "insp-muted";
    h.textContent = t("insp.sources");
    answerBox.append(h, srcList);
  }
  root.querySelector("#insp-answer")?.replaceWith(section("insp-answer", t("insp.lastAnswer"), answerBox));

  // History timeline.
  const hist = timelineFor(history, id);
  const histBox = document.createElement("div");
  if (hist.length === 0) {
    histBox.className = "insp-body";
    histBox.textContent = t("insp.noEvents");
  } else {
    const ul = document.createElement("ul");
    ul.className = "insp-list";
    for (const entry of hist) {
      const li = document.createElement("li");
      const t = document.createElement("span");
      t.className = "insp-muted";
      t.textContent = `${timeOf(entry.at)}  `;
      li.append(t, document.createTextNode(entry.text));
      if (entry.url !== undefined) {
        li.append(document.createTextNode(" "));
        const a = document.createElement("a");
        a.href = entry.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "↗";
        li.append(a);
      }
      ul.append(li);
    }
    histBox.append(ul);
  }
  root.querySelector("#insp-history")?.replaceWith(section("insp-history", t("insp.history"), histBox));

  // Keep the ticking elapsed fresh while open.
  if (timer === null) {
    timer = window.setInterval(() => {
      if (store.state.selected !== null) render();
    }, 1000);
  }
}

/** Mount the inspector (call once from main.ts). */
export function mountInspector(): void {
  if (root !== null) return;
  build();
  store.subscribe(() => render());
  // V2c: re-render in the new language when the toggle flips.
  onLangChange(() => render());
}