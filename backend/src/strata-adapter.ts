// strata-adapter.ts — the ONE module that knows Strata's raw format.
//
// Phase 2 rules implemented here:
//  - Item 2 (AUTH): the x-strata-token is retrieved inside this file
//    (GET / -> <meta name="strata-token">), cached in a module-private
//    variable only. It is never logged, never written to disk, and any
//    error text passes through redact() first.
//  - Item 3 (AGENT IDENTITY): Strata's live stream has NO structured field
//    identifying which agent definition a subagent uses (the `agent` event
//    only carries id/name/description/status/durationMs/tokens/updatedAt —
//    verified against the synthetic stream fixtures). The architect's delegation
//    description therefore starts with an explicit tag, e.g.
//    "[procurement] P2P requisition to PO flow"; that tag is checked FIRST.
//    Only when no tag is present does the explicit keyword table apply;
//    zero or multiple keyword matches (or an unknown tag) resolve to
//    "visitor". Nothing is guessed.
//  - Item 4 (CONFIDENCE): parsed from the specialist's answer text only.
//    Missing CONFIDENCE line -> "unknown". Never derived heuristically.
//  - Item 5 (NOISE): status events are emitted only when the agent's state
//    actually changes; repeated Strata `working` heartbeats collapse.
//  - Item 7 (API CHOICE): the official /v1 API was evaluated 2026-12-09 and
//    rejected (plain OpenAI-style inference only: /v1/models +
//    POST /v1/chat/completions; no agents/workspaces/sessions endpoints, no
//    delegation or subagent events, no approvals). This adapter therefore
//    uses the INTERNAL API for observing events, and STRATA_API_KEY is
//    never read or used anywhere in this codebase.

import { classifyTool, decideTool, type ToolDecision, type ToolLike } from "./approvals.ts";
import { AGENT_IDS } from "./events.ts";
import type { AgentId, AgentState, ApprovalState, Confidence, OfficeEvent } from "./events.ts";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export interface AdapterConfig {
  host?: string; // default http://127.0.0.1:47831 (local Strata; set STRATA_HOST)
  workspaceId?: string; // live runs need STRATA_WORKSPACE; replay/demo does not
}

const DEFAULT_HOST = "http://127.0.0.1:47831";
// No default workspace id on purpose: live runs must set STRATA_WORKSPACE
// (see .env.example). Replay and the demo need no Strata configuration.
const DEFAULT_WORKSPACE = "";

// ---------------------------------------------------------------------------
// Auth (item 2) — token lives ONLY in this module's memory.
// ---------------------------------------------------------------------------

let cachedToken: string | null = null;

/** Replace any occurrence of the live token with a placeholder. */
export function redact(text: string): string {
  if (cachedToken && text.includes(cachedToken)) {
    return text.split(cachedToken).join("[redacted-strata-token]");
  }
  return text;
}

/** Fetch the page token from GET / and cache it in memory only. */
export async function getStrataToken(host: string): Promise<string> {
  if (cachedToken) return cachedToken;
  let html: string;
  try {
    const res = await fetch(`${host}/`);
    if (!res.ok) throw new Error(`GET / failed: ${res.status}`);
    html = await res.text();
  } catch (err) {
    throw new Error(redact(err instanceof Error ? err.message : String(err)));
  }
  const m = /<meta name="strata-token" content="([^"]+)"/.exec(html);
  if (!m) throw new Error("strata-token meta tag not found - is the Strata host up?");
  cachedToken = m[1];
  return cachedToken;
}

/** Test helper: drop the in-memory token. */
export function resetTokenCache(): void {
  cachedToken = null;
}

/** V2c: language tag the consultant workspace expects — a "[lang: tr|en]"
 *  first line on the question. The office always sends the UI language; the
 *  workspace defaults to Turkish when the tag is absent. Kept in the adapter
 *  because it is part of the Strata-side contract (workspace AGENTS.md). */
export type QuestionLang = "tr" | "en";

export function tagQuestionLang(question: string, lang: QuestionLang): string {
  return `[lang: ${lang}]\n${question}`;
}

export function newSessionId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  const bytes = new Uint8Array(11);
  crypto.getRandomValues(bytes);
  for (const b of bytes) id += alphabet[b % alphabet.length];
  return `s_${id}`;
}

// ---------------------------------------------------------------------------
// Strata HTTP client (internal API only — see item 7 note above)
// ---------------------------------------------------------------------------

export interface PendingApproval {
  callId: string;
  tool?: string;
  reason?: string;
}

export class StrataClient {
  private readonly host: string;
  private readonly workspaceId: string;

  constructor(config: AdapterConfig = {}) {
    this.host = config.host ?? process.env.STRATA_HOST ?? DEFAULT_HOST;
    this.workspaceId = config.workspaceId ?? process.env.STRATA_WORKSPACE ?? DEFAULT_WORKSPACE;
  }

  getHost(): string {
    return this.host;
  }

  getWorkspaceId(): string {
    return this.workspaceId;
  }

  /** Live runs require an explicitly configured workspace id. */
  private requireWorkspace(): string {
    if (this.workspaceId === "") {
      throw new Error(
        "STRATA_WORKSPACE is not set — copy .env.example to .env and set your " +
          "Strata workspace id (replay mode works without it)",
      );
    }
    return this.workspaceId;
  }

  private async headers(json: boolean): Promise<Record<string, string>> {
    const token = await getStrataToken(this.host);
    const h: Record<string, string> = { "x-strata-token": token };
    if (json) h["content-type"] = "application/json";
    return h;
  }

  /** Start a turn; resolves once the NDJSON response stream is open. */
  async ask(sessionId: string, message: string): Promise<ReadableStream<Uint8Array>> {
    const res = await fetch(`${this.host}/api/chat/stream`, {
      method: "POST",
      headers: await this.headers(true),
      body: JSON.stringify({
        sessionId,
        workspaceId: this.requireWorkspace(),
        message,
        history: [],
        mode: "manual",
      }),
    });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      throw new Error(redact(`POST /api/chat/stream failed: ${res.status} ${text.slice(0, 200)}`));
    }
    return res.body;
  }

  /** Forward the user's decision for one pending tool call. */
  async decideApproval(
    chatSessionId: string,
    toolId: string,
    decision: "approve" | "deny",
  ): Promise<void> {
    const res = await fetch(`${this.host}/api/chat/approval`, {
      method: "POST",
      headers: await this.headers(true),
      body: JSON.stringify({ sessionId: chatSessionId, toolId, decision }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        redact(`POST /api/chat/approval failed: ${res.status} ${text.slice(0, 200)}`),
      );
    }
  }

  /**
   * Approvals Strata is currently holding for ONE chat session (empty list
   * when the policy is "never"). Strata's /api/agent/pending returns pending
   * calls for every chat, including sessions we have abandoned - filtering
   * here keeps one run from acting on another run's held calls.
   */
  async listPending(chatSessionId: string): Promise<PendingApproval[]> {
    const res = await fetch(`${this.host}/api/agent/pending`);
    if (!res.ok) throw new Error(redact(`GET /api/agent/pending failed: ${res.status}`));
    const body = (await res.json()) as { chats?: Array<{ chatId: string; pending?: PendingApproval[] }> };
    for (const chat of body.chats ?? []) {
      if (chat.chatId === chatSessionId) return chat.pending ?? [];
    }
    return [];
  }
}

// ---------------------------------------------------------------------------
// Agent identity (item 3)
// ---------------------------------------------------------------------------

// Known agent definitions (agents/solution-architect.md + agents/specialists/).
// Primary signal: the architect prefixes every delegation description with a
// bracketed specialist tag, e.g. "[procurement] P2P requisition to PO flow".
// That tag is checked FIRST against the known agent ids.
//
// Fallback (only when no valid tag is present): explicit keyword matching
// against the subagent's name and description text. Exactly one keyword match
// wins; zero or several matches resolve to "visitor".
const DEFINITIONS: ReadonlyArray<readonly [AgentId, RegExp]> = [
  ["architect", /solution\s+architect/i],
  ["finance", /\bfinance\b|\bfinancial\b/i],
  ["procurement", /\bprocurement\b/i],
  ["sales", /\bsales\b/i],
  ["inventory-warehouse", /\binventory\b|\bwarehouse\b/i],
  ["production", /\bproduction\b/i],
];

// A leading bracketed tag such as "[procurement]" or "[inventory-warehouse]".
const LEADING_TAG = /^\s*\[([a-z0-9-]+)\s*\]/i;

const KNOWN_IDS = new Set<string>(AGENT_IDS);

export function resolveAgentIdentity(...texts: Array<string | null | undefined>): AgentId {
  const parts = texts.filter((t): t is string => typeof t === "string" && t.length > 0);
  const joined = parts.join("\n");
  if (joined.length === 0) return "visitor";

  // 1. Explicit tag wins. Scan every supplied text for a leading tag; the
  //    first text that carries a valid known-agent tag decides the identity.
  //    A tag that is present but NOT a known agent is a hard "visitor" (we do
  //    not fall through to keywords and guess from other words).
  for (const text of parts) {
    const m = LEADING_TAG.exec(text);
    if (!m) continue;
    const tag = m[1].toLowerCase();
    return KNOWN_IDS.has(tag) ? (tag as AgentId) : "visitor";
  }

  // 2. Fallback: keyword mapping. Exactly one match wins.
  const hits = new Set<AgentId>();
  for (const [id, re] of DEFINITIONS) {
    if (re.test(joined)) hits.add(id);
  }
  if (hits.size === 1) {
    const only = [...hits][0];
    return only;
  }
  return "visitor";
}

// ---------------------------------------------------------------------------
// Confidence (item 4)
// ---------------------------------------------------------------------------

const CONFIDENCE_LINE = /CONFIDENCE\s*:\s*(not verified|partially verified|verified)/i;

/**
 * Parse the specialist's CONFIDENCE line. Returns "unknown" when the line is
 * missing. Never derived from anything else.
 */
export function parseConfidence(text: string | null | undefined): Confidence {
  if (!text) return "unknown";
  const m = CONFIDENCE_LINE.exec(text);
  if (!m) return "unknown";
  return m[1].toLowerCase() as Confidence;
}

/** Pull the answer summary out of a completed `agent` event description. */
export function extractSummary(description: string | null | undefined): string {
  if (!description) return "";
  const m = /Summary:\s*([\s\S]*)$/.exec(description);
  return (m ? m[1] : description).trim();
}

// V1a (design §2 #4): delegate.brief = the child's task description,
// truncated at emit time. Strata prefixes the spawn description with a
// "Waiting for its turn." placeholder; that prefix carries no task content,
// so it is stripped before truncating.
const BRIEF_MAX_CHARS = 120;

export function cleanBrief(description: string | null | undefined): string | null {
  if (!description) return null;
  const stripped = description.replace(/^\s*waiting for its turn\.?\s*/i, "").trim();
  if (!stripped) return null;
  if (stripped.length <= BRIEF_MAX_CHARS) return stripped;
  return stripped.slice(0, BRIEF_MAX_CHARS - 1).trimEnd() + "…";
}

// ---------------------------------------------------------------------------
// Raw Strata event shapes (only place they appear)
// ---------------------------------------------------------------------------

interface RawAgentEvent {
  id: string;
  name?: string;
  description?: string;
  status?: string; // queued | working | completed
  durationMs?: number;
  tokens?: number;
}

interface RawToolEvent {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
  preview?: string;
  target?: string;
  verb?: string;
  state?: string; // proposed | running | done
}

interface RawStreamEvent {
  type?: string;
  phase?: string;
  text?: string;
  tool?: RawToolEvent;
  agent?: RawAgentEvent;
}

// Parent phase -> our agent state.
function parentPhaseToState(phase: string | undefined): AgentState | null {
  switch (phase) {
    case "starting":
    case "waiting":
    case "preparing":
      return "waiting";
    case "thinking":
      return "thinking";
    case "tool":
      return "researching";
    case "answering":
      return "thinking";
    case "idle":
      return "idle";
    default:
      return null;
  }
}

// Child lifecycle status -> our agent state.
function childStatusToState(status: string | undefined): AgentState | null {
  switch (status) {
    case "queued":
      return "waiting";
    case "working":
      return "researching";
    case "completed":
      return "done";
    default:
      return null;
  }
}

const CHILD_ID_PREFIX = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):/;

/** V2c: Strata carries the page hostname in `preview` while a fetch runs and
 *  the page title in `preview` on done. A bare hostname — or the URL itself,
 *  which Strata sometimes uses instead of a title — is not a title. */
function pageTitle(tool: RawToolEvent): string | undefined {
  const p = tool.preview?.trim();
  if (p === undefined || p.length === 0) return undefined;
  if (/^https?:\/\//i.test(p)) return undefined;
  // Bare hostname shape (dot-separated labels, no spaces): skip it.
  if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(p)) {
    return undefined;
  }
  return p.slice(0, 160);
}

function toolSummary(tool: RawToolEvent): string {
  const bits: string[] = [];
  if (tool.verb) bits.push(tool.verb);
  if (tool.target) bits.push(tool.target);
  if (bits.length > 0) return bits.join(" - ");
  if (tool.preview) return tool.preview.slice(0, 160);
  return JSON.stringify(tool.args ?? {}).slice(0, 160);
}

// ---------------------------------------------------------------------------
// StreamTranslator — pure-ish state machine, unit-testable line by line.
// ---------------------------------------------------------------------------

export interface TranslatorOptions {
  emit: (event: OfficeEvent) => void;
  /** Override the approval policy (tests). Defaults to approvals.decideTool. */
  decide?: (name: string | undefined, tool: ToolLike) => ToolDecision;
  /** Workspace root used for kb/ path resolution in the default policy. */
  workspaceRoot?: string;
  now?: () => number;
}

interface ChildState {
  identity: AgentId;
  name: string;
  lastState: AgentState | null;
  delegateEmitted: boolean;
}

export class StreamTranslator {
  private readonly emit: (event: OfficeEvent) => void;
  private readonly decide: (name: string | undefined, tool: ToolLike) => ToolDecision;
  private readonly now: () => number;
  // V1a: workspace root used to turn file-tool arguments into the
  // workspace-relative tool_call.path (classifyTool). May be undefined, in
  // which case classifyTool falls back to the approvals.ts default.
  private readonly workspaceRoot: string | undefined;

  private lastParentState: AgentState | null = null;
  private readonly children = new Map<string, ChildState>();
  private readonly answerParts: string[] = [];
  private readonly requestedApprovals = new Set<string>();
  private readonly decisions = new Map<string, "approved" | "denied">();
  // callId -> the tool arguments seen on the stream for that call. Strata's
  // pending list omits arguments, so this lets pollPending re-evaluate the
  // path-based approval policy for a held call (see resolvePendingTool).
  private readonly capturedTools = new Map<
    string,
    { name?: string; args?: Record<string, unknown>; target?: string }
  >();
  // V2a: tool-call ids already emitted as a tool_call event. Strata streams
  // each call as running + done; only the first sighting emits.
  private readonly emittedToolCalls = new Set<string>();
  // V2c: call ids whose page title was already forwarded as tool_title.
  private readonly titledTools = new Set<string>();
  private finished = false;

  constructor(options: TranslatorOptions) {
    this.emit = options.emit;
    this.decide =
      options.decide ??
      ((name, tool) => decideTool(name, tool, { workspaceRoot: options.workspaceRoot }));
    this.now = options.now ?? (() => Date.now());
    this.workspaceRoot = options.workspaceRoot;
  }

  // -- public API -----------------------------------------------------------

  /** Feed one raw NDJSON line; emits zero or more office events. */
  feed(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let ev: RawStreamEvent;
    try {
      ev = JSON.parse(trimmed) as RawStreamEvent;
    } catch {
      return; // ignore non-JSON keep-alive / partial lines
    }
    switch (ev.type) {
      case "status":
        this.handleStatus(ev);
        break;
      case "agent":
        this.handleAgent(ev.agent);
        break;
      case "agent-tool":
        this.handleTool(ev.tool);
        break;
      case "delta":
        if (typeof ev.text === "string") this.answerParts.push(ev.text);
        break;
      case "done":
        this.handleDone();
        break;
      default:
        // reasoning, stats, beat, context, memories-used, activity-group,
        // agent-tool-draft, queued, start: not needed for the office view.
        break;
    }
  }

  /** Feed a batch (used by tests and the fixture runner). */
  feedAll(lines: Iterable<string>): void {
    for (const line of lines) this.feed(line);
  }

  /**
   * Reconcile with Strata's pending-approval list (GET /api/agent/pending).
   * Tools Strata is holding that we have not surfaced yet become
   * approval_request events. `chatId` is the parent chat session id.
   */
  ingestPending(pending: PendingApproval[]): void {
    for (const p of pending) {
      if (!p.callId || this.requestedApprovals.has(p.callId)) continue;
      const { agent } = this.resolveToolAgent(p.callId);
      this.requestApproval(p.callId, agent, p.tool ?? "unknown", p.reason ?? "held by Strata");
    }
  }

  /**
   * Record that a call Strata was holding has been auto-approved by our own
   * policy (web search / Microsoft Learn / kb file access). The server has
   * already forwarded "approve" to Strata; this keeps ingestPending from
   * surfacing the same call as an approval_request afterwards.
   */
  markAutoApproved(callId: string): void {
    this.requestedApprovals.add(callId);
  }

  /**
   * Resolve the ToolLike for a call Strata is holding. Strata's
   * GET /api/agent/pending returns only {callId, tool, reason} — no path
   * arguments — so the path-based approval policy cannot be evaluated from the
   * pending item alone. This returns the arguments captured when the tool
   * event was streamed (handleTool), keyed by the same id Strata uses as
   * callId. Falls back to id/name only when the call was never streamed;
   * decideTool then sees no path and returns "approval" (fail closed).
   */
  resolvePendingTool(callId: string, toolName?: string): ToolLike {
    const captured = this.capturedTools.get(callId);
    if (captured) {
      return {
        id: callId,
        name: captured.name ?? toolName,
        args: captured.args,
        target: captured.target,
      };
    }
    return { id: callId, name: toolName };
  }

  /** Record the user's decision for a requested approval. */
  resolveApproval(id: string, decision: "approved" | "denied"): void {
    this.decisions.set(id, decision);
    this.emit({ type: "approval_resolved", id, decision, forwarded: false, at: this.now() });
  }

  /** True once a `done` event was seen. */
  isFinished(): boolean {
    return this.finished;
  }

  // -- internals ------------------------------------------------------------

  private handleStatus(ev: RawStreamEvent): void {
    const state = parentPhaseToState(ev.phase);
    if (!state) return;
    // Item 5: emit only on actual change.
    if (state === this.lastParentState) return;
    this.lastParentState = state;
    this.emit({ type: "status", agent: "architect", state, at: this.now() });
  }

  private handleAgent(agent: RawAgentEvent | undefined): void {
    if (!agent || typeof agent.id !== "string") return;
    let child = this.children.get(agent.id);
    if (!child) {
      const identity = resolveAgentIdentity(agent.name, agent.description);
      child = {
        identity,
        name: agent.name ?? identity,
        lastState: null,
        delegateEmitted: false,
      };
      this.children.set(agent.id, child);
    }
    const state = childStatusToState(agent.status);
    if (!state) return;

    if (!child.delegateEmitted) {
      // V1a (design §2 #4): attach the child's task brief. Strata's first
      // `agent` event for a child usually carries only the "Waiting for its
      // turn." placeholder — the real spawn description arrives on the next
      // event milliseconds later. So: emit as soon as a usable description
      // exists, or immediately on any non-queued event (fallback: no brief,
      // delegate must never be lost).
      const brief = cleanBrief(agent.description);
      const ready = brief !== null || (agent.status ?? "queued") !== "queued";
      if (ready) {
        child.delegateEmitted = true;
        this.emit({
          type: "delegate",
          from: "architect",
          to: child.identity,
          summary: child.name,
          ...(brief !== null ? { brief } : {}),
          at: this.now(),
        });
      }
    }

    // Item 5: repeated `working` heartbeats collapse into one event.
    if (state !== child.lastState) {
      child.lastState = state;
      this.emit({ type: "status", agent: child.identity, state, at: this.now() });
    }

    if (agent.status === "completed") {
      const full = agent.description ?? "";
      this.emit({
        type: "answer",
        from: child.identity,
        to: "architect",
        summary: extractSummary(full),
        // Item 4: only the CONFIDENCE line counts; missing -> "unknown".
        confidence: parseConfidence(full),
        full,
        at: this.now(),
      });
    }
  }

  private resolveToolAgent(toolId: string | undefined): { agent: string; childKey: string | null } {
    if (!toolId) return { agent: "architect", childKey: null };
    const m = CHILD_ID_PREFIX.exec(toolId);
    if (m) {
      const child = this.children.get(m[1]);
      return { agent: child ? child.identity : "visitor", childKey: m[1] };
    }
    return { agent: "architect", childKey: null };
  }

  private handleTool(tool: RawToolEvent | undefined): void {
    if (!tool) return;
    const { agent } = this.resolveToolAgent(tool.id);
    const decision = this.decide(tool.name, tool);
    const id = tool.id ?? "";
    // V2a: fetch-shaped tools carry their URL in args.url; surface it so the
    // inspector can render fetched pages as clickable source links. V2c: the
    // URL is resolved BEFORE the dedupe return so the done pair can forward
    // its page title as a tool_title update event.
    const urlArg = tool.args?.url;
    const url = typeof urlArg === "string" && urlArg.startsWith("http") ? urlArg : undefined;
    // Remember the arguments so a later pending-approval reconciliation can
    // re-run the path-based policy for this exact call (Strata's pending list
    // carries only {callId, tool, reason}).
    if (id) {
      this.capturedTools.set(id, { name: tool.name, args: tool.args, target: tool.target });
      // V2a: Strata streams every tool call as a running + done pair. Emit
      // ONE tool_call per call (first sighting wins) — counters and the
      // inspector depend on each call being counted exactly once. Calls
      // without an id cannot be deduped and are emitted as before.
      if (this.emittedToolCalls.has(id)) {
        // V2c: the done pair carries the page title in `preview` (the running
        // pair only carries the hostname). Forward it once as a small update
        // event; the UI merges it into the tool_call by callId.
        if (url !== undefined && tool.state === "done" && !this.titledTools.has(id)) {
          const title = pageTitle(tool);
          if (title !== undefined) {
            this.titledTools.add(id);
            this.emit({ type: "tool_title", callId: id, title, at: this.now() });
          }
        }
        return;
      }
      this.emittedToolCalls.add(id);
    }

    if (decision === "approval") {
      // Emit the approval_request exactly once per tool call, as early as
      // we see it (proposed, or even if it already ran under policy "never").
      if (id && !this.requestedApprovals.has(id)) {
        this.requestApproval(id, agent, tool.name ?? "unknown", toolSummary(tool));
      }
    }

    let approval: ApprovalState;
    if (decision === "auto") {
      approval = "auto";
    } else {
      approval = this.decisions.get(id) ?? "requested";
    }

    // V1a (design §2 #2): attach the coarse kind and, for file tools, the
    // workspace-relative path so the frontend can drive bookshelf/desk
    // animations without re-deriving the tool-name sets.
    const { kind, path } = classifyTool(tool.name, tool, this.workspaceRoot);

    // V2c: if the FIRST sighting is already the done pair (older streams),
    // the title is known immediately; otherwise it arrives via tool_title.
    const firstTitle =
      url !== undefined && tool.state === "done" ? pageTitle(tool) : undefined;

    this.emit({
      type: "tool_call",
      agent,
      tool: tool.name ?? "unknown",
      summary: toolSummary(tool),
      approval,
      ...(path !== undefined ? { path } : {}),
      kind,
      ...(id !== "" ? { callId: id } : {}),
      ...(url !== undefined ? { url } : {}),
      ...(firstTitle !== undefined ? { title: firstTitle } : {}),
      at: this.now(),
    });
  }

  private requestApproval(id: string, agent: string, tool: string, summary: string): void {
    this.requestedApprovals.add(id);
    this.emit({ type: "approval_request", id, agent, tool, summary, at: this.now() });
  }

  private handleDone(): void {
    if (this.finished) return;
    this.finished = true;
    if (this.lastParentState !== "done") {
      this.lastParentState = "done";
      this.emit({ type: "status", agent: "architect", state: "done", at: this.now() });
    }
    this.emit({ type: "final", text: this.answerParts.join(""), at: this.now() });
  }
}
