// V2b conversation panel (session 8, step 1): the right panel becomes a
// chat-style thread — Kubi's questions as bubbles, the architect's answers as
// structured cards (KISA CEVAP highlighted, the rest collapsible, sources as
// clickable chips, a specialist footer) — plus a human-readable Timeline tab
// that replaces the raw activity log. Everything renders from the store's
// session threads; nothing is predicted (ground rule).

import { store, AGENT_META, type Thread } from "./store.ts";
import { CHARACTERS } from "./map.ts";
import { renderMarkdown, extractUrls } from "./markdown.ts";
import { classifySource, formatElapsed } from "./agent-stats.ts";
import { sendQuestion } from "./client.ts";
import { sourceTitleMap, resolveSourceLabel } from "./sources.ts";
import type { OfficeEvent } from "./types.ts";
import { t, tf, agentLabel, onLangChange, getLang } from "./i18n.ts";

// -- agent presentation helpers -------------------------------------------------

/** Pack (character) name per agent id — single source: map.ts CHARACTERS. */
function packName(agentId: string): string {
  const c = CHARACTERS.find((ch) => ch.id === agentId);
  return c?.pack ?? agentId;
}

function colorOf(agentId: string): string {
  const meta = AGENT_META[agentId];
  return meta === undefined ? "#8fa0b8" : `#${meta.color.toString(16).padStart(6, "0")}`;
}

/** Coloured character-name span for timeline lines. */
function nameSpan(agentId: string): HTMLElement {
  const s = document.createElement("span");
  s.className = "tl-name";
  s.style.color = colorOf(agentId);
  s.textContent = packName(agentId);
  return s;
}

function clip(s: string, n: number): string {
  const oneLine = s.replace(/\s+/g, " ").trim();
  return oneLine.length > n ? `${oneLine.slice(0, n)}…` : oneLine;
}

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

const CONF_GLYPH: Record<string, string> = {
  verified: "✅",
  "partially verified": "◐",
  "not verified": "❌",
  unknown: "❔",
};

// -- answer parsing (the architect's ANSWER FORMAT, workspace AGENTS.md) --------
// The parser lives in answer-parse.ts (pure, unit-tested); re-exported here so
// the UI imports stay stable.
import { parseAnswer, type AnswerSection, type ParsedAnswer } from "./answer-parse.ts";

export { parseAnswer };
export type { AnswerSection, ParsedAnswer };

// -- thread rendering -------------------------------------------------------------

/** Question bubble (Kubi's side of the conversation). */
function questionBubble(thread: Thread): HTMLElement {
  const row = document.createElement("div");
  row.className = "thread-q";
  const bubble = document.createElement("div");
  bubble.className = "q-bubble";
  const who = document.createElement("div");
  who.className = "q-who";
  who.textContent = thread.replay ? t("q.replayAsked") : t("q.kubiAsked");
  const text = document.createElement("div");
  text.textContent = thread.question;
  bubble.append(who, text);
  const time = document.createElement("div");
  time.className = "q-time";
  time.textContent = timeOf(thread.at);
  row.append(bubble, time);
  return row;
}

/** Source chips for the KAYNAKLAR section. V2c: chips show the PAGE TITLE
 *  (markdown label, else the fetch event's title via tool_title), never the
 *  raw URL; the URL stays the link target and the tooltip. */
function sourceChips(body: string, events: readonly OfficeEvent[]): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "src-chips";
  const titles = sourceTitleMap(events);
  const seen = new Set<string>();
  const add = (mdLabel: string | undefined, url: string): void => {
    if (seen.has(url)) return;
    seen.add(url);
    const a = document.createElement("a");
    a.className = "src-chip";
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = `🔗 ${clip(resolveSourceLabel(mdLabel, url, titles), 46)}`;
    a.title = url;
    wrap.append(a);
  };
  for (const m of body.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) {
    add(m[1], m[2]);
  }
  for (const url of extractUrls(body)) add(undefined, url);
  return wrap;
}

/** Footer: contributing specialists (click → inspector), confidence, total
 *  time and pages read — all derived from the thread's events. */
function answerFooter(thread: Thread): HTMLElement {
  const foot = document.createElement("div");
  foot.className = "ans-foot";

  const contributors: { agent: string; confidence: string }[] = [];
  const seenAgents = new Set<string>();
  let pages = 0;
  const seenCalls = new Set<string>();
  let endAt = thread.at;
  for (const ev of thread.events) {
    endAt = Math.max(endAt, ev.at);
    if (ev.type === "answer" && !seenAgents.has(ev.from)) {
      seenAgents.add(ev.from);
      contributors.push({ agent: ev.from, confidence: ev.confidence });
    }
    if (ev.type === "tool_call" && ev.callId !== undefined && !seenCalls.has(ev.callId)) {
      seenCalls.add(ev.callId);
      if (classifySource(ev.tool) === "page") pages++;
    }
  }

  if (contributors.length > 0) {
    const chips = document.createElement("div");
    chips.className = "foot-chips";
    for (const c of contributors) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "spec-chip";
      chip.style.borderColor = colorOf(c.agent);
      const dot = document.createElement("span");
      dot.className = "spec-dot";
      dot.style.background = colorOf(c.agent);
      chip.append(dot);
      chip.append(document.createTextNode(`${packName(c.agent)} ${CONF_GLYPH[c.confidence] ?? ""}`));
      chip.title = tf("spec.tooltip", { agent: agentLabel(c.agent), conf: c.confidence });
      chip.addEventListener("click", () => store.select(c.agent));
      chips.append(chip);
    }
    foot.append(chips);
  }

  const stats = document.createElement("span");
  stats.className = "foot-stats";
  const totalMs = Math.max(0, endAt - thread.at);
  stats.textContent = tf("foot.stats", { time: formatElapsed(totalMs), pages, s: pages === 1 ? "" : "s" });
  foot.append(stats);
  return foot;
}

/** The architect's answer card for one finished thread. */
function answerCard(thread: Thread): HTMLElement {
  const card = document.createElement("div");
  card.className = "ans-card";
  if (thread.final === null) return card; // running: placeholder handled elsewhere

  const parsed = parseAnswer(thread.final);

  const head = document.createElement("div");
  head.className = "ans-head";
  head.textContent = `${agentLabel("architect")} · ${packName("architect")}`;
  card.append(head);

  if (parsed.short !== null && parsed.short.length > 0) {
    const kisa = document.createElement("div");
    kisa.className = "kisa-cevap";
    const label = document.createElement("div");
    label.className = "kisa-label";
    label.textContent = t("sec.short");
    kisa.append(label, renderMarkdown(parsed.short));
    card.append(kisa);
  }

  for (const sec of parsed.sections) {
    if (sec.id === "short" && parsed.short !== null) continue; // shown above
    const body = sec.body.trim();
    if (body.length === 0) continue;
    if (sec.id === "sources") {
      const box = document.createElement("div");
      box.className = "ans-section";
      const h = document.createElement("div");
      h.className = "ans-sec-title";
      h.textContent = t("sec.sources");
      box.append(h, sourceChips(body, thread.events));
      card.append(box);
      continue;
    }
    const det = document.createElement("details");
    det.className = "ans-section";
    const sum = document.createElement("summary");
    sum.textContent = t(`sec.${sec.id}`);
    const bodyEl = document.createElement("div");
    bodyEl.className = "ans-body";
    bodyEl.append(renderMarkdown(body));
    det.append(sum, bodyEl);
    card.append(det);
  }

  card.append(answerFooter(thread));
  return card;
}

/** One thread: question bubble + answer card (or a working placeholder). */
function threadEl(thread: Thread): HTMLElement {
  const wrap = document.createElement("section");
  wrap.className = "thread";
  wrap.append(questionBubble(thread));
  if (thread.final === null) {
    const ph = document.createElement("div");
    ph.className = "ans-card working";
    ph.textContent = t("card.working");
    wrap.append(ph);
  } else {
    wrap.append(answerCard(thread));
  }
  return wrap;
}

// -- timeline (human-readable activity, replaces the raw log) ---------------------

interface TlLine {
  at: number;
  build: (li: HTMLLIElement) => void;
}

function tlLine(at: number, build: (li: HTMLLIElement) => void): TlLine {
  return { at, build };
}

function addText(li: HTMLLIElement, text: string): void {
  li.append(document.createTextNode(text));
}

function appendName(li: HTMLLIElement, agentId: string): void {
  li.append(document.createTextNode(" "));
  li.append(nameSpan(agentId));
}

/** Domain shelf name from a kb path, e.g. "kb/sales/x.md" -> "sales". */
function shelfOf(path: string): string {
  const parts = path.split("/");
  return parts.length >= 2 ? parts[parts.length - 2] : t("shelf.library");
}

function noteName(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.md$/i, "");
}

/** Human-readable lines for one thread's events (ground rule: every line
 *  traces back to a real event; no raw tool strings). */
function timelineLines(thread: Thread): TlLine[] {
  const out: TlLine[] = [];
  const seenCalls = new Set<string>();
  for (const ev of thread.events) {
    switch (ev.type) {
      case "question":
        out.push(tlLine(ev.at, (li) => {
          addText(li, "❓ ");
          const k = document.createElement("span");
          k.className = "tl-name";
          k.style.color = "#dfe6f0";
          k.textContent = "Kubi";
          li.append(k);
          addText(li, tf("tl.asked", { q: clip(ev.text, 100) }));
        }));
        break;
      case "delegate":
        out.push(tlLine(ev.at, (li) => {
          appendName(li, ev.from);
          addText(li, t("tl.delegate.a"));
          appendName(li, ev.to);
          addText(li, `${t("tl.delegate.b")}${clip(ev.brief ?? ev.summary, 80)}`);
        }));
        break;
      case "tool_call": {
        if (ev.callId !== undefined) {
          if (seenCalls.has(ev.callId)) break;
          seenCalls.add(ev.callId);
        }
        const agent = ev.agent;
        // Capture the path in a const so the narrowing survives the closures.
        const path = ev.path;
        if (ev.kind === "read" && path !== undefined) {
          if (path.includes("*")) {
            out.push(tlLine(ev.at, (li) => {
              appendName(li, agent);
              addText(li, t("tl.browsed"));
            }));
          } else if (path.startsWith("kb/") || path.startsWith("kb\\")) {
            out.push(tlLine(ev.at, (li) => {
              appendName(li, agent);
              addText(li, tf("tl.readNote", { note: noteName(path), shelf: shelfOf(path.replace(/\\/g, "/")) }));
            }));
          } else {
            out.push(tlLine(ev.at, (li) => {
              appendName(li, agent);
              addText(li, `${t("tl.readFile")}${clip(path, 70)}`);
            }));
          }
        } else if (ev.kind === "write" && path !== undefined) {
          out.push(tlLine(ev.at, (li) => {
            appendName(li, agent);
            if (ev.approval === "approved" || ev.approval === "auto") {
              addText(li, tf("tl.savedNote", { note: noteName(path), shelf: shelfOf(path.replace(/\\/g, "/")) }));
            } else {
              addText(li, tf("tl.wantsNote", { note: noteName(path) }));
            }
          }));
        } else {
          const c = classifySource(ev.tool);
          if (c === "search") {
            out.push(tlLine(ev.at, (li) => {
              appendName(li, agent);
              addText(li, t("tl.searched"));
            }));
          } else if (c === "page") {
            out.push(tlLine(ev.at, (li) => {
              appendName(li, agent);
              addText(li, t("tl.readPage"));
              if (ev.url !== undefined) {
                const a = document.createElement("a");
                a.href = ev.url;
                a.target = "_blank";
                a.rel = "noopener noreferrer";
                a.textContent = " ↗";
                li.append(a);
              }
            }));
          } else {
            out.push(tlLine(ev.at, (li) => {
              appendName(li, agent);
              addText(li, `${t("tl.didWork")}${clip(ev.summary, 70)}`);
            }));
          }
        }
        break;
      }
      case "answer":
        out.push(tlLine(ev.at, (li) => {
          appendName(li, ev.from);
          addText(li, t("tl.answered.a"));
          appendName(li, ev.to);
          addText(li, `${t("tl.answered.b")}${CONF_GLYPH[ev.confidence] ?? ev.confidence} ${ev.confidence}`);
        }));
        break;
      case "status":
        if (ev.state === "done") {
          out.push(tlLine(ev.at, (li) => {
            appendName(li, ev.agent);
            addText(li, t("tl.finished"));
          }));
        }
        break;
      case "approval_request":
        out.push(tlLine(ev.at, (li) => {
          appendName(li, ev.agent);
          addText(li, `${t("tl.needsApproval")}${ev.tool}`);
        }));
        break;
      case "approval_resolved":
        out.push(tlLine(ev.at, (li) => {
          addText(li, ev.decision === "approved" ? t("tl.approved") : t("tl.denied"));
        }));
        break;
      case "final":
        out.push(tlLine(ev.at, (li) => addText(li, t("tl.delivered"))));
        break;
      case "error":
        out.push(tlLine(ev.at, (li) => addText(li, `⚠ ${clip(ev.message, 100)}`)));
        break;
    }
  }
  return out;
}

function renderTimeline(list: HTMLUListElement): void {
  list.textContent = "";
  const threads = store.state.threads;
  const thread = threads[threads.length - 1];
  if (thread === undefined) {
    const li = document.createElement("li");
    li.className = "tl-empty";
    li.textContent = t("timeline.empty");
    list.append(li);
    return;
  }
  const lines = timelineLines(thread);
  for (const line of lines) {
    const li = document.createElement("li");
    const t = document.createElement("span");
    t.className = "tl-time";
    t.textContent = timeOf(line.at);
    li.append(t);
    line.build(li);
    list.append(li);
  }
  list.parentElement?.scrollTo?.(0, 0);
}

// -- mount -------------------------------------------------------------------------

let threadBox: HTMLElement;
let timelineList: HTMLUListElement;
let askForm: HTMLFormElement;
let askText: HTMLTextAreaElement;
let askButton: HTMLButtonElement;
let workingBar: HTMLElement;

function renderThread(): void {
  threadBox.textContent = "";
  const threads = store.state.threads;
  if (threads.length === 0) {
    const empty = document.createElement("div");
    empty.className = "conv-empty";
    empty.textContent = t("conv.empty");
    threadBox.append(empty);
  }
  for (const t of threads) threadBox.append(threadEl(t));
  // Keep the newest content in view.
  threadBox.scrollTop = threadBox.scrollHeight;
}

function renderInput(): void {
  const busy = store.state.runActive;
  askText.disabled = busy;
  askButton.disabled = busy;
  workingBar.classList.toggle("hidden", !busy);
  askButton.textContent = busy ? t("ask.working") : t("ask.send");
}

/** Mount the conversation panel (call once from main.ts). Wires the input,
 *  the Chat/Timeline tabs and re-renders on every store event. */
export function mountConversation(onError: (msg: string) => void): void {
  threadBox = document.getElementById("conv-thread") as HTMLElement;
  timelineList = document.getElementById("timeline-list") as HTMLUListElement;
  askForm = document.getElementById("ask-form") as HTMLFormElement;
  askText = document.getElementById("ask-text") as HTMLTextAreaElement;
  askButton = document.getElementById("ask-button") as HTMLButtonElement;
  workingBar = document.getElementById("conv-working") as HTMLElement;

  // Tabs: Chat / Timeline.
  const tabChat = document.getElementById("tab-chat") as HTMLButtonElement;
  const tabTimeline = document.getElementById("tab-timeline") as HTMLButtonElement;
  const chatPane = document.getElementById("conv-pane") as HTMLElement;
  const timelinePane = document.getElementById("timeline-pane") as HTMLElement;
  const showTab = (which: "chat" | "timeline"): void => {
    const chat = which === "chat";
    tabChat.classList.toggle("active", chat);
    tabTimeline.classList.toggle("active", !chat);
    chatPane.classList.toggle("hidden", !chat);
    timelinePane.classList.toggle("hidden", chat);
    if (!chat) renderTimeline(timelineList);
  };
  tabChat.addEventListener("click", () => showTab("chat"));
  tabTimeline.addEventListener("click", () => showTab("timeline"));

  // Input: Enter sends, Shift+Enter inserts a newline; disabled while a run
  // is in progress (renderInput keeps it honest).
  const submit = (): void => {
    const text = askText.value.trim();
    if (text.length === 0 || store.state.runActive) return;
    askText.value = "";
    sendQuestion(text, getLang()).catch((err: unknown) => {
      onError(err instanceof Error ? err.message : String(err));
    });
  };
  askForm.addEventListener("submit", (e) => {
    e.preventDefault();
    submit();
  });
  askText.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  });

  store.subscribe((event) => {
    renderThread();
    renderInput();
    if (!timelinePane.classList.contains("hidden")) renderTimeline(timelineList);
    // Keep the error callback used for question failures consistent.
    void event;
  });
  // V2c: re-render everything when the language toggle flips.
  onLangChange(() => {
    renderThread();
    renderInput();
    renderTimeline(timelineList);
  });
  renderThread();
  renderInput();
}