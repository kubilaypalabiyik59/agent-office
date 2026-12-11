// Agent Office event schema.
//
// This is the ONLY event vocabulary the frontend knows about. Everything
// Strata-specific stays in strata-adapter.ts, which converts Strata's raw
// NDJSON stream into these events.
//
// Phase 2 changes vs the original prompt:
//  - "confidence" gained the value "unknown" (used when the specialist's
//    answer contains no CONFIDENCE line; it is never guessed).
//  - new event type "approval_request" (and "approval_resolved") for tools
//    that are not on the auto-approve list.
//
// V1a changes (office-v2-design.md §2):
//  - new event type "question" (broadcast when a run starts; the JSONL log
//    record additionally carries sessionId).
//  - tool_call gained "kind" (read/write/web/learn/shell/other, computed in
//    approvals.classifyTool) and "path" (workspace-relative, file tools only).
//  - delegate gained "brief" (the child's task description, truncated at
//    emit time); "summary" stays the child's display name for compatibility.
//
// V2a changes:
//  - tool_call gained "callId" and is emitted exactly once per tool call
//    (Strata streams running + done per call; first sighting wins) plus
//    "url" for fetch-shaped tools (source links in the inspector).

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

// Confidence values per the specialist answer format, plus "unknown".
export type Confidence = "verified" | "partially verified" | "not verified" | "unknown";

export type AgentState = "idle" | "thinking" | "researching" | "waiting" | "done";

// How a tool call was treated by the approval gate.
//   auto      - on the auto-approve list (web search, MS Learn MCP, kb/ file r/w)
//   requested - an approval_request was emitted and is awaiting a decision
//   approved  - the user approved it
//   denied    - the user denied it
export type ApprovalState = "auto" | "requested" | "approved" | "denied";

// V1a: coarse classification of a tool call, computed in approvals.ts
// (classifyTool). "read"/"write" are file tools; "web" is a web-search tool;
// "learn" is a Microsoft Learn MCP tool; "shell" is a shell tool; "other" is
// anything not in those sets. The frontend uses "kind" to pick the animation
// (bookshelf walk vs desk-monitor work) without re-deriving tool-name sets.
export type ToolKind = "read" | "write" | "web" | "learn" | "shell" | "other";

export type OfficeEvent =
  | {
      type: "delegate";
      from: string;
      to: string;
      summary: string;
      // V1a: the child's task description (spawn brief), truncated to ~120
      // chars at emit time. Optional so older captured streams stay valid.
      brief?: string;
      at: number;
    }
  | {
      type: "tool_call";
      agent: string;
      tool: string;
      summary: string;
      approval: ApprovalState;
      // V1a: workspace-relative path for file tools (resolveToolPath applied);
      // undefined for non-file tools and for paths outside the workspace.
      path?: string;
      // V1a: coarse tool classification (see ToolKind).
      kind?: ToolKind;
      // V2a: Strata streams every tool call as a running + done pair. The
      // translator emits ONE tool_call per call (first sighting wins) and
      // carries Strata's call id here, so consumers can dedupe/count exactly
      // once even when replaying older streams that still contain duplicates.
      // Undefined only for raw lines without an id.
      callId?: string;
      // V2a: the URL argument of fetch-shaped tools (microsoft_docs_fetch,
      // web_fetch, ...), when present. Consumers render it as a source link.
      url?: string;
      // V2c: the page title, when the FIRST sighting is already the done
      // pair. Normally the title arrives later as a "tool_title" event (the
      // running pair only carries the hostname in Strata's preview).
      title?: string;
      at: number;
    }
  | {
      // V1a: emitted once when a run starts, before any stream events. The
      // JSONL log record additionally carries sessionId; the broadcast event
      // carries just text + at.
      type: "question";
      text: string;
      /** V2b: true when this run is played back via POST /api/replay (demo
       *  fixture), so the conversation panel can mark it as a replay. */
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
  | {
      // V2c: emitted when the done pair of an already-emitted fetch-shaped
      // call arrives carrying the page title (Strata's `preview` on done).
      // The frontend merges it into the matching tool_call event by callId
      // so source chips can show titles instead of raw URLs.
      type: "tool_title";
      callId: string;
      title: string;
      at: number;
    }
  | { type: "status"; agent: string; state: AgentState; at: number }
  | { type: "final"; text: string; at: number }
  | {
      // New in Phase 2: emitted for every tool call that is NOT on the
      // auto-approve list. The UI must show it and the user decides via
      // POST /api/approvals/:id  {decision: "approve"|"deny"}.
      type: "approval_request";
      id: string;
      agent: string;
      tool: string;
      summary: string;
      at: number;
    }
  | {
      // Emitted when the user's decision was forwarded to Strata (or
      // recorded locally when Strata had no prompt pending for it).
      type: "approval_resolved";
      id: string;
      decision: "approved" | "denied";
      forwarded: boolean;
      at: number;
    }
  | { type: "error"; message: string; at: number };
