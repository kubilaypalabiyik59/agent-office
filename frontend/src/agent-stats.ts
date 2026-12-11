// V2a overlays (design §3): per-agent derived stats, computed PURELY from the
// event stream the store collected — no timers feeding values, no guesses.
// Used by the scene overlays and the character inspector alike.

import type { Confidence, OfficeEvent } from "./types.ts";

export type SourceCounter = "search" | "page";

// Mirrors of the backend approvals.ts tool-name sets (the single source of
// truth lives there; the frontend classifies by tool name against the same
// sets, as design §3 prescribes).
const WEB_SEARCH_TOOLS = /^(web_search|websearch|search_web)$/i;
const LEARN_SEARCH_BARE = new Set(["microsoft_docs_search", "microsoft_code_sample_search"]);
const LEARN_FETCH_BARE = new Set(["microsoft_docs_fetch"]);
const WEB_FETCH_TOOLS = /^(web_fetch|fetch_url)$/i;

/** Classify a tool name for the searches/pages-read counters; null = neither. */
export function classifySource(name: string | undefined): SourceCounter | null {
  const n = name ?? "";
  if (WEB_SEARCH_TOOLS.test(n)) return "search";
  // MCP names may carry a server prefix (mcp__<server>__<tool>).
  const bare = n.toLowerCase().split("__").pop() ?? "";
  if (LEARN_SEARCH_BARE.has(bare)) return "search";
  if (LEARN_FETCH_BARE.has(bare) || WEB_FETCH_TOOLS.test(n)) return "page";
  return null;
}

/** Does this event involve the agent (as agent, from or to)? Design §3:
 *  firstAt counts every event where the agent appears in any of those slots;
 *  a delegate TO the specialist counts as its first event. */
export function involvesAgent(ev: OfficeEvent, agentId: string): boolean {
  switch (ev.type) {
    case "tool_call":
    case "status":
    case "approval_request":
      return ev.agent === agentId;
    case "delegate":
      return ev.from === agentId || ev.to === agentId;
    case "answer":
      return ev.from === agentId || ev.to === agentId;
    default:
      // question / final / approval_resolved / error: not agent-specific.
      return false;
  }
}

export interface AgentStats {
  /** First event time (null until the agent has any event). */
  firstAt: number | null;
  /** Elapsed ms: ticks with `now` while active; frozen at done/final. */
  elapsedMs: number;
  /** True once frozen (done status or run-end final). */
  frozen: boolean;
  /** Search-shaped tool calls (deduped by callId). */
  searches: number;
  /** Fetch-shaped tool calls (deduped by callId) — the "sources". */
  pages: number;
  /** Confidence of the LAST answer from this agent; null before any answer. */
  confidence: Confidence | null;
  /** Delegations this agent SENT (V2b: the overlay shows this count instead
   *  of a "?" while the agent has no confidence yet). */
  delegations: number;
  lastAnswer: { summary: string; confidence: Confidence; full: string; at: number } | null;
}

export type AnswerEvent = Extract<OfficeEvent, { type: "answer" }>;

/** Compute one agent's overlay stats from the run's event history.
 *  `now` is the render clock; frozen values never depend on it. */
export function agentStats(history: OfficeEvent[], agentId: string, now: number): AgentStats {
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  let frozen = false;
  /** The last event's at at freeze time (design §3). */
  let frozenAt: number | null = null;
  let searches = 0;
  let pages = 0;
  let confidence: Confidence | null = null;
  let delegations = 0;
  let lastAnswer: AgentStats["lastAnswer"] = null;
  const seenCalls = new Set<string>();

  for (const ev of history) {
    // Involve-update FIRST so the freeze snapshot includes the freezing
    // event itself (a done status is the agent's last event at freeze time).
    if (involvesAgent(ev, agentId)) {
      if (firstAt === null || ev.at < firstAt) firstAt = ev.at;
      if (lastAt === null || ev.at > lastAt) lastAt = ev.at;
    }
    switch (ev.type) {
      case "tool_call": {
        if (ev.agent !== agentId) break;
        // Count each call exactly once (callId dedupe; the backend already
        // emits once — this guards duplicated/legacy streams).
        if (ev.callId !== undefined) {
          if (seenCalls.has(ev.callId)) break;
          seenCalls.add(ev.callId);
        }
        const c = classifySource(ev.tool);
        if (c === "search") searches++;
        else if (c === "page") pages++;
        break;
      }
      case "status":
        if (ev.agent === agentId && ev.state === "done" && !frozen) {
          frozen = true;
          frozenAt = lastAt;
        }
        break;
      case "answer":
        if (ev.from === agentId) {
          confidence = ev.confidence;
          lastAnswer = { summary: ev.summary, confidence: ev.confidence, full: ev.full, at: ev.at };
        }
        break;
      case "delegate":
        if (ev.from === agentId) delegations++;
        break;
      case "final":
        // Run end: every agent freezes at its own last event.
        if (!frozen) {
          frozen = true;
          frozenAt = lastAt;
        }
        break;
      default:
        break;
    }
  }

  const end = frozen ? frozenAt ?? lastAt ?? firstAt ?? now : now;
  const elapsedMs = firstAt !== null ? Math.max(0, end - firstAt) : 0;
  return { firstAt, elapsedMs, frozen, searches, pages, confidence, delegations, lastAnswer };
}

/** m:ss for the overlay (design §3 compact badge). */
export function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}