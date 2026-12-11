// App entry: boots Phaser, wires the conversation panel (V2b), the approvals
// card and the demo replay button to the backend client.

import Phaser from "phaser";
import { GAME_H, GAME_W, OfficeScene } from "./office.ts";
import { ScaleTestScene } from "./scale-test.ts";
import { OfficeV1Scene } from "./office-v1.ts";
import { connect, decideApproval, onConnChange, type ConnState } from "./client.ts";
import { store } from "./store.ts";
import { mountInspector } from "./inspector.ts";
import { mountConversation } from "./conversation.ts";
import { t, getLang, setLang, onLangChange, agentLabel, type Lang } from "./i18n.ts";

// Scene routing (V1c step 3): the v1 office scene is the DEFAULT and keeps
// the side panels (final answer, activity, question input) working. The old
// circle scene is reachable via ?scene=legacy; ?scene=v0 is the V0 scale test
// and hides the panels so the canvas fills the page for screenshots.
const sceneParam = new URLSearchParams(window.location.search).get("scene");
const v1Mode = sceneParam !== "legacy" && sceneParam !== "v0";
if (sceneParam === "v0") {
  for (const id of ["panel", "connbar"]) {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
  }
}

// -- Phaser ------------------------------------------------------------------

// The v1 scene runs in RESIZE mode: the scene itself sizes the #game box to
// the room's screen bounds at an integer camera zoom (office-v1.ts fitScene).
// The fixed scenes (circle office, scale test) keep FIT at 960x720.

// ?render=canvas forces the Canvas2D renderer (diagnostics); default AUTO.
const renderParam = new URLSearchParams(window.location.search).get("render");
new Phaser.Game({
  type: renderParam === "canvas" ? Phaser.CANVAS : Phaser.AUTO,
  parent: "game",
  width: GAME_W,
  height: GAME_H,
  backgroundColor: v1Mode ? "#efe7d8" : "#232a38",
  scene: v1Mode ? [OfficeV1Scene] : sceneParam === "v0" ? [ScaleTestScene] : [OfficeScene],
  scale: v1Mode
    ? { mode: Phaser.Scale.RESIZE, autoCenter: Phaser.Scale.CENTER_BOTH }
    : { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
});

// -- connection bar ------------------------------------------------------------

const connEl = document.getElementById("conn") as HTMLSpanElement;
const runEl = document.getElementById("runstate") as HTMLSpanElement;

let lastConn: ConnState = "reconnecting";

function renderConn(): void {
  if (lastConn === "online") {
    connEl.textContent = t("conn.online");
    connEl.className = "on";
  } else {
    connEl.textContent = t("conn.reconnecting");
    connEl.className = "off";
  }
}

onConnChange((state) => {
  lastConn = state;
  renderConn();
});

// -- small helpers -----------------------------------------------------------------

function clip(s: string, n: number): string {
  const oneLine = s.replace(/\s+/g, " ").trim();
  return oneLine.length > n ? `${oneLine.slice(0, n)}…` : oneLine;
}

// -- V2c: static strings + language toggle -----------------------------------------

const langTrBtn = document.getElementById("lang-tr") as HTMLButtonElement;
const langEnBtn = document.getElementById("lang-en") as HTMLButtonElement;

/** Apply the language to the strings that live in index.html. */
function applyStatic(): void {
  const lang = getLang();
  document.documentElement.lang = lang;
  (document.getElementById("approvals-title") as HTMLElement).textContent = t("approvals.title");
  (document.getElementById("conv-title") as HTMLElement).textContent = t("panel.conversation");
  (document.getElementById("replay-demo") as HTMLElement).textContent = t("panel.replayDemo");
  (document.getElementById("tab-chat") as HTMLElement).textContent = t("tab.chat");
  (document.getElementById("tab-timeline") as HTMLElement).textContent = t("tab.timeline");
  (document.getElementById("conv-working") as HTMLElement).textContent = t("conv.working");
  (document.getElementById("ask-text") as HTMLTextAreaElement).placeholder = t("ask.placeholder");
  langTrBtn.classList.toggle("active", lang === "tr");
  langEnBtn.classList.toggle("active", lang === "en");
}

langTrBtn.addEventListener("click", () => setLang("tr" as Lang));
langEnBtn.addEventListener("click", () => setLang("en" as Lang));

// -- side panel ------------------------------------------------------------------

const approvalsCard = document.getElementById("approvals-card") as HTMLElement;
const approvalList = document.getElementById("approval-list") as HTMLElement;
const replayBtn = document.getElementById("replay-demo") as HTMLButtonElement;

function renderApprovals(): void {
  const pending = [...store.state.pending.values()];
  approvalsCard.classList.toggle("hidden", pending.length === 0);
  approvalList.textContent = "";
  for (const p of pending) {
    const row = document.createElement("div");
    row.className = "approval-row";
    const text = document.createElement("div");
    text.className = "approval-text";
    text.textContent = `${agentLabel(p.agent)} — ${p.tool}: ${clip(p.summary, 140)}`;
    const approve = document.createElement("button");
    approve.textContent = t("btn.approve");
    approve.className = "approve";
    const deny = document.createElement("button");
    deny.textContent = t("btn.deny");
    deny.className = "deny";
    approve.onclick = () => void decideApproval(p.id, "approve").catch(showError);
    deny.onclick = () => void decideApproval(p.id, "deny").catch(showError);
    row.append(text, approve, deny);
    approvalList.appendChild(row);
  }
}

let replayRunning = false;

function renderRunState(): void {
  runEl.textContent = store.state.runActive ? t("runstate.active") : "";
  // V2a: the demo button re-enables once the replayed run has ended.
  if (replayRunning && !store.state.runActive) {
    replayRunning = false;
    replayBtn.disabled = false;
  }
}

function showError(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  store.apply({ type: "error", message, at: Date.now() });
}

store.subscribe(() => {
  renderApprovals();
  renderRunState();
});

// V2c: the language toggle re-renders every static string and panel.
onLangChange(() => {
  applyStatic();
  renderConn();
  renderApprovals();
  renderRunState();
});
applyStatic();
renderConn();

// Seed the approvals already held by the backend (covers page reloads).
void (async () => {
  try {
    const res = await fetch("/api/approvals");
    if (!res.ok) return;
    const body = (await res.json()) as unknown;
    // The backend returns a bare array of {id, agent, tool, summary, runId}.
    const list = Array.isArray(body)
      ? (body as Array<{ id: string; agent: string; tool: string; summary: string }>)
      : [];
    for (const a of list) {
      store.apply({ type: "approval_request", id: a.id, agent: a.agent, tool: a.tool, summary: a.summary, at: Date.now() });
    }
  } catch {
    // ignore
  }
})();

// -- conversation panel (V2b) ------------------------------------------------------
// The chat thread (question bubbles + answer cards), the Timeline tab and the
// question input live in conversation.ts; they render from the store's session
// threads and re-render on every event.

mountConversation(showError);

// -- demo replay (V2a) ------------------------------------------------------------
// Plays the synthetic cross-module fixture through the normal event pipeline
// (POST /api/replay), so the whole office animation can be demonstrated and
// verified deterministically.

replayBtn.addEventListener("click", () => {
  replayRunning = true;
  replayBtn.disabled = true;
  void fetch("/api/replay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "demo-cross-module" }),
  })
    .then((res) => {
      if (!res.ok) throw new Error(`POST /api/replay failed: ${res.status}`);
    })
    .catch(showError);
});

// -- character inspector (V2a) --------------------------------------------------
// Clicking a character in the office opens the popover; everything in it is
// derived from the store's run history + the scene's pending queue.

mountInspector();

connect();