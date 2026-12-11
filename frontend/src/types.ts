// Mirror of backend/src/events.ts — the ONLY event vocabulary the UI knows.
// Keep in sync with the backend schema (Phase 2/3).
//
// V1a sync (office-v2-design.md §2): new event type "question"; delegate
// gained "brief"; tool_call gained "kind" and "path". The v1 scene drives
// its animation queue from exactly these fields.

export const AGENT_IDS = [
  "architect",
  "finance",
  "procurement",
  "sales",
  "inventory-warehouse",
  "production",
  "visitor",
] as const;

export type AgentId = (typeof AGENT_IDS)[number];

export type Confidence = "verified" | "partially verified" | "not verified" | "unknown";

export type AgentState = "idle" | "thinking" | "researching" | "waiting" | "done";

export type ApprovalState = "auto" | "requested" | "approved" | "denied";

/** Coarse tool classification (backend approvals.classifyTool). */
export type ToolKind = "read" | "write" | "web" | "learn" | "shell" | "other";

export type OfficeEvent =
  | {
      type: "delegate";
      from: string;
      to: string;
      summary: string;
      /** The child's task description (spawn brief), truncated at emit time. */
      brief?: string;
      at: number;
    }
  | {
      type: "tool_call";
      agent: string;
      tool: string;
      summary: string;
      approval: ApprovalState;
      /** Workspace-relative path for file tools; undefined otherwise. */
      path?: string;
      /** Coarse tool classification; drives the animation choice. */
      kind?: ToolKind;
      /** Strata call id; the backend emits one tool_call per call, and the
       *  store dedupes by this id defensively (older streams may duplicate). */
      callId?: string;
      /** URL argument of fetch-shaped tools (source links). */
      url?: string;
      /** V2c: page title when the first sighting was already the done pair;
       *  otherwise merged in from a "tool_title" event by callId. */
      title?: string;
      at: number;
    }
    | {
        /** V2c: page title for an already-emitted fetch-shaped call; the
         *  store merges it into the matching tool_call event by callId. */
        type: "tool_title";
        callId: string;
        title: string;
        at: number;
      }
  | {
      /** Emitted once when a run starts, before any stream events. */
      type: "question";
      text: string;
      /** V2b: true for runs played back via POST /api/replay. */
      replay?: boolean;
      at: number;
    }
  | {
      type: "answer";
      from: string;
      to: string;
      summary: string;
      confidence: Confidence;
      full: string;
      at: number;
    }
  | { type: "status"; agent: string; state: AgentState; at: number }
  | { type: "final"; text: string; at: number }
  | {
      type: "approval_request";
      id: string;
      agent: string;
      tool: string;
      summary: string;
      at: number;
    }
  | {
      type: "approval_resolved";
      id: string;
      decision: "approved" | "denied";
      forwarded: boolean;
      at: number;
    }
  | { type: "error"; message: string; at: number };