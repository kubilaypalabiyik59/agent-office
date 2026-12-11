// Office state store. Applies office events, keeps the current view state,
// and notifies subscribers (Phaser scene + DOM panel).

import type { AgentState, ApprovalState, Confidence, OfficeEvent } from "./types.ts";

export interface AgentView {
  id: string;
  label: string;
  color: number;
  state: AgentState | null;
  latestAnswer: {
    summary: string;
    confidence: Confidence;
    full: string;
    at: number;
  } | null;
  lastDelegateIn: string | null; // summary of the last thing asked of this agent
  activities: { tool: string; summary: string; approval: ApprovalState; at: number }[];
  raisedApprovalId: string | null; // approval_request currently holding this agent
}

export interface PendingApproval {
  id: string;
  agent: string;
  tool: string;
  summary: string;
  at: number;
}

/** V2b: one question + everything that happened for it. The conversation
 *  panel renders the session as a list of threads (earlier questions stay
 *  visible); `history` above keeps only the CURRENT run for the overlays
 *  and the inspector. Threads are never cleared mid-session (capped). */
export interface Thread {
  question: string;
  at: number;
  /** True when this run was played via POST /api/replay (demo replay). */
  replay: boolean;
  /** Every event of this run in arrival order, question first (capped). */
  events: OfficeEvent[];
  /** The final answer text once the run finished; null while running. */
  final: string | null;
}

export interface OfficeState {
  agents: Map<string, AgentView>;
  pending: Map<string, PendingApproval>;
  final: string | null;
  /** The most recent question event (the run's question text). */
  lastQuestion: { text: string; at: number } | null;
  runActive: boolean;
  lastError: string | null;
  selected: string | null;
  /** V2a: every event of the CURRENT run, in arrival order (capped). The
   *  overlays and the character inspector derive ALL of their content from
   *  this list — nothing else feeds them. Cleared on each new question. */
  history: OfficeEvent[];
  /** V2b: all threads of this session (oldest first, capped at 20). */
  threads: Thread[];
}

export const AGENT_META: Record<string, { label: string; color: number }> = {
  architect: { label: "Solution Architect", color: 0x4f8ef7 },
  finance: { label: "Finance", color: 0x34c77b },
  procurement: { label: "Procurement", color: 0xf7a54f },
  sales: { label: "Sales", color: 0xe75f8f },
  "inventory-warehouse": { label: "Inventory & Warehouse", color: 0x9b6ef3 },
  production: { label: "Production", color: 0xd9c24f },
  visitor: { label: "Kubi (you)", color: 0x8899aa },
};

type Listener = (event: OfficeEvent | null, state: OfficeState) => void;

class OfficeStore {
  readonly state: OfficeState = {
    agents: new Map(),
    pending: new Map(),
    final: null,
    lastQuestion: null,
    runActive: false,
    lastError: null,
    selected: null,
    history: [],
    threads: [],
  };

  private listeners: Listener[] = [];
  // V2a: tool_call callIds already applied in this run. The backend emits
  // one tool_call per call, but counters must never double-count even if an
  // older/duplicated stream reaches the UI.
  private readonly seenToolCalls = new Set<string>();

  constructor() {
    for (const id of Object.keys(AGENT_META)) {
      this.state.agents.set(id, {
        id,
        label: AGENT_META[id].label,
        color: AGENT_META[id].color,
        state: null,
        latestAnswer: null,
        lastDelegateIn: null,
        activities: [],
        raisedApprovalId: null,
      });
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notify(event: OfficeEvent | null): void {
    for (const l of [...this.listeners]) l(event, this.state);
  }

  apply(event: OfficeEvent): void {
    const s = this.state;
    // V2a: record every event for the overlays/inspector (capped).
    s.history.push(event);
    if (s.history.length > 2000) s.history.splice(0, s.history.length - 2000);
    // V2b: record every event in the current session thread (capped).
    const thread = s.threads[s.threads.length - 1];
    if (thread !== undefined && event.type !== "question") {
      thread.events.push(event);
      if (thread.events.length > 500) thread.events.splice(1, 1); // keep the question
    }
    switch (event.type) {
      case "question": {
        // V1a: the run's question is a first-class event (design §2 #1).
        s.lastQuestion = { text: event.text, at: event.at };
        s.runActive = true;
        this.seenToolCalls.clear(); // new run: ids from the old one may repeat
        // New run: the history restarts with this question.
        s.history.length = 0;
        s.history.push(event);
        // V2b: a new thread; earlier questions stay visible in the panel.
        s.threads.push({
          question: event.text,
          at: event.at,
          replay: event.replay === true,
          events: [event],
          final: null,
        });
        if (s.threads.length > 20) s.threads.splice(0, s.threads.length - 20);
        break;
      }
      case "delegate": {
        const target = s.agents.get(event.to);
        if (target) target.lastDelegateIn = event.summary;
        s.runActive = true;
        break;
      }
      case "status": {
        const a = s.agents.get(event.agent);
        if (a) a.state = event.state;
        break;
      }
      case "tool_call": {
        // V2a: count/apply each call exactly once (callId dedupe).
        if (event.callId !== undefined) {
          if (this.seenToolCalls.has(event.callId)) break;
          this.seenToolCalls.add(event.callId);
        }
        const a = s.agents.get(event.agent);
        if (a) {
          a.activities.push({
            tool: event.tool,
            summary: event.summary,
            approval: event.approval,
            at: event.at,
          });
          if (a.activities.length > 30) a.activities.splice(0, a.activities.length - 30);
        }
        break;
      }
      case "tool_title": {
        // V2c: merge the page title into the matching tool_call event. The
        // same event object lives in history AND in the current thread, so
        // one mutation covers both consumers (source chips, inspector).
        if (thread !== undefined) {
          for (let i = thread.events.length - 1; i >= 0; i--) {
            const ev = thread.events[i];
            if (ev.type === "tool_call" && ev.callId === event.callId) {
              ev.title = event.title;
              break;
            }
          }
        }
        break;
      }
      case "answer": {
        const a = s.agents.get(event.from);
        if (a) {
          a.latestAnswer = {
            summary: event.summary,
            confidence: event.confidence,
            full: event.full,
            at: event.at,
          };
        }
        break;
      }
      case "final": {
        s.final = event.text;
        s.runActive = false;
        const cur = s.threads[s.threads.length - 1];
        if (cur !== undefined) cur.final = event.text;
        break;
      }
      case "approval_request": {
        s.pending.set(event.id, {
          id: event.id,
          agent: event.agent,
          tool: event.tool,
          summary: event.summary,
          at: event.at,
        });
        const a = s.agents.get(event.agent);
        if (a) a.raisedApprovalId = event.id;
        break;
      }
      case "approval_resolved": {
        s.pending.delete(event.id);
        for (const a of s.agents.values()) {
          if (a.raisedApprovalId === event.id) a.raisedApprovalId = null;
        }
        break;
      }
      case "error": {
        s.lastError = event.message;
        s.runActive = false;
        break;
      }
    }
    this.notify(event);
  }

  select(agentId: string | null): void {
    this.state.selected = agentId;
    this.notify(null);
  }

  setConnection(online: boolean): void {
    if (!online) this.state.runActive = this.state.pending.size > 0;
    this.notify(null);
  }
}

export const store = new OfficeStore();