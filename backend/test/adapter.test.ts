// Unit tests for the Strata adapter (Phase 2, item 6).
// Run with: node --test test/

import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  StreamTranslator,
  resolveAgentIdentity,
  parseConfidence,
  extractSummary,
  cleanBrief,
  redact,
  newSessionId,
  tagQuestionLang,
} from "../src/strata-adapter.ts";
import { classifySource, classifyTool, decideTool } from "../src/approvals.ts";
import type { OfficeEvent } from "../src/events.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "fixtures");

function loadFixture(name: string): string[] {
  return readFileSync(join(FIXTURES, name), "utf8").trim().split("\n");
}

function runFixture(name: string): OfficeEvent[] {
  const events: OfficeEvent[] = [];
  const t = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1000 });
  t.feedAll(loadFixture(name));
  return events;
}

function of<T extends OfficeEvent["type"]>(events: OfficeEvent[], type: T): Extract<OfficeEvent, { type: T }>[] {
  return events.filter((e): e is Extract<OfficeEvent, { type: T }> => e.type === type);
}

// ---------------------------------------------------------------------------
// Item 3: agent identity
// ---------------------------------------------------------------------------

test("identity maps known specialist names", () => {
  assert.equal(resolveAgentIdentity("Procurement: P2P requisition→PO"), "procurement");
  assert.equal(resolveAgentIdentity("Finance: invoice & 3-way match"), "finance");
  assert.equal(
    resolveAgentIdentity("c837", "Procurement: P2P requisition→PO", "Waiting for its turn."),
    "procurement",
  );
  assert.equal(
    resolveAgentIdentity("x", "You are the senior D365 F&O Finance specialist for a consulting team"),
    "finance",
  );
});

test("identity falls back to visitor, never guesses", () => {
  assert.equal(resolveAgentIdentity("Mystery helper"), "visitor");
  assert.equal(resolveAgentIdentity(), "visitor");
  assert.equal(resolveAgentIdentity(""), "visitor");
  // ambiguous: matches two definitions at once
  assert.equal(resolveAgentIdentity("Finance and procurement overlap review"), "visitor");
});

test("identity: a leading [tag] wins over keyword matching", () => {
  // The architect prefixes delegation descriptions with the specialist tag.
  assert.equal(resolveAgentIdentity("[procurement] P2P requisition to PO flow"), "procurement");
  assert.equal(resolveAgentIdentity("[finance] Invoice 3-way match"), "finance");
  assert.equal(resolveAgentIdentity("[inventory-warehouse] Bin locations"), "inventory-warehouse");
  // Case-insensitive tag.
  assert.equal(resolveAgentIdentity("[Sales] Q4 pipeline"), "sales");
  // Tag wins even when the body text also names a different specialist.
  assert.equal(
    resolveAgentIdentity("[procurement] Coordinate with the finance team on the PO"),
    "procurement",
  );
  // Tag is found in any supplied text part, not just the first.
  assert.equal(resolveAgentIdentity("some prefix", "[production] Shop floor routing"), "production");
});

test("identity: an unknown or malformed tag resolves to visitor", () => {
  // Tag present but not a known agent id -> visitor (no keyword guessing).
  assert.equal(resolveAgentIdentity("[marketing] Launch plan"), "visitor");
  assert.equal(resolveAgentIdentity("[procurement] ", "Finance and sales mixed"), "procurement");
  // A bracket that is not a leading tag is ignored; keyword fallback applies.
  assert.equal(resolveAgentIdentity("See [note] for details about finance"), "finance");
  // No tag at all -> keyword fallback still works.
  assert.equal(resolveAgentIdentity("Procurement: P2P requisition→PO"), "procurement");
});

// ---------------------------------------------------------------------------
// Item 4: confidence parsing
// ---------------------------------------------------------------------------

test("parseConfidence reads only the CONFIDENCE line", () => {
  assert.equal(parseConfidence("some answer\nCONFIDENCE: verified\nmore"), "verified");
  assert.equal(parseConfidence("CONFIDENCE: partially verified"), "partially verified");
  assert.equal(parseConfidence("CONFIDENCE: not verified"), "not verified");
  assert.equal(parseConfidence("confidence: Verified"), "verified"); // case-insensitive
});

test("missing confidence is unknown, never guessed", () => {
  assert.equal(parseConfidence("Done — result sent. No confidence line."), "unknown");
  assert.equal(parseConfidence(""), "unknown");
  assert.equal(parseConfidence(null), "unknown");
  assert.equal(parseConfidence(undefined), "unknown");
});

test("extractSummary strips the Done/Summary wrapper", () => {
  assert.equal(
    extractSummary("Done — result sent to the parent agent. Summary: hello world"),
    "hello world",
  );
  assert.equal(extractSummary("plain text"), "plain text");
  assert.equal(extractSummary(""), "");
  assert.equal(extractSummary(undefined), "");
});

// ---------------------------------------------------------------------------
// Item 1: approval policy
// ---------------------------------------------------------------------------

test("shell tools are never auto-approved", () => {
  assert.equal(decideTool("pwsh", { args: { command: "echo hi" } }), "approval");
  assert.equal(decideTool("pwsh", { args: { command: "x" }, target: "kb/a.md" }), "approval");
  assert.equal(decideTool("cmd", {}), "approval");
  assert.equal(decideTool("bash", {}), "approval");
});

test("web search is auto-approved", () => {
  assert.equal(decideTool("web_search", { args: { queries: ["x"] } }), "auto");
});

test("Microsoft Learn MCP tools are auto-approved only by explicit name", () => {
  // The exact tool names observed in Strata's session logs (prefixed + bare).
  const observed = [
    "mcp__custom-learn-microsoft-mcp__microsoft_docs_search",
    "mcp__custom-learn-microsoft-mcp__microsoft_docs_fetch",
    "mcp__custom-learn-microsoft-mcp__microsoft_code_sample_search",
    "microsoft_docs_search",
    "microsoft_docs_fetch",
    "microsoft_code_sample_search",
  ];
  for (const n of observed) {
    assert.equal(decideTool(n, { args: { query: "x" } }), "auto", n);
  }
  assert.equal(decideTool("MICROSOFT_DOCS_SEARCH", {}), "auto"); // case-insensitive
  // A name that merely mentions "microsoft" is NOT auto-approved anymore.
  assert.equal(decideTool("microsoft_learn_search", {}), "approval");
  assert.equal(decideTool("mcp_Microsoft_Learn_fetch", {}), "approval");
  assert.equal(decideTool("fetch_microsoft_docs", {}), "approval");
});

test("file reads auto-approved inside kb/ and agents/, writes inside kb/ only", () => {
  assert.equal(decideTool("read", { args: { file_path: "kb/_template.md" } }), "auto");
  assert.equal(
    decideTool("read", { args: { file_path: "kb\\production\\note.md" } }),
    "auto",
  );
  assert.equal(decideTool("glob", { args: { pattern: "kb/**/*.md" } }), "auto");
  assert.equal(decideTool("write", { args: { file_path: "kb/new-note.md" } }), "auto");
  // reads inside agents/ -> auto (specialist definitions are read-only)
  assert.equal(
    decideTool("read", { args: { file_path: "agents/specialists/procurement.md" } }),
    "auto",
  );
  assert.equal(decideTool("glob", { args: { pattern: "agents/specialists/*.md" } }), "auto");
  // writes inside agents/ -> approval (agents/ is never writable automatically)
  assert.equal(decideTool("write", { args: { file_path: "agents/x.md" } }), "approval");
  assert.equal(
    decideTool("edit", { args: { file_path: "agents/specialists/finance.md" } }),
    "approval",
  );
  // outside kb/ and agents/ -> approval
  assert.equal(decideTool("read", { args: { file_path: "README.md" } }), "approval");
  assert.equal(decideTool("glob", { args: { pattern: "**/*" } }), "approval");
  assert.equal(decideTool("read", {}), "approval"); // no path -> approval
});

test("absolute paths inside/outside the workspace resolve like relative ones", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-office-abs-"));
  try {
    mkdirSync(join(root, "kb"), { recursive: true });
    mkdirSync(join(root, "agents"), { recursive: true });
    mkdirSync(join(root, "outside"), { recursive: true });
    const opts = { workspaceRoot: root };
    assert.equal(
      decideTool("read", { args: { file_path: join(root, "kb", "x.md") } }, opts),
      "auto",
    );
    assert.equal(
      decideTool("read", { args: { file_path: join(root, "agents", "solution-architect.md") } }, opts),
      "auto",
    );
    assert.equal(
      decideTool("read", { args: { file_path: join(root, "outside", "x.md") } }, opts),
      "approval",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unknown tools are not auto-approved", () => {
  assert.equal(decideTool("frobnicate", {}), "approval");
  assert.equal(decideTool(undefined, {}), "approval");
});

test("kb/ check resolves ../ and symlinks against the workspace root", (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-office-kb-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "kb", "finance"), { recursive: true });
  mkdirSync(join(root, "agents"), { recursive: true });
  mkdirSync(join(root, "outside"), { recursive: true });
  writeFileSync(join(root, "kb", "finance", "x.md"), "# x");
  writeFileSync(join(root, "agents", "a.md"), "# a");
  writeFileSync(join(root, "outside", "secret.md"), "# secret");
  // A junction inside kb/ pointing outside. Junctions need no admin rights
  // on Windows; skip the symlink assertions if creation fails.
  let junctionOk = true;
  try {
    symlinkSync(join(root, "outside"), join(root, "kb", "escape"), "junction");
  } catch {
    junctionOk = false;
  }
  let agentsJunctionOk = true;
  try {
    symlinkSync(join(root, "outside"), join(root, "agents", "escape"), "junction");
  } catch {
    agentsJunctionOk = false;
  }
  const opts = { workspaceRoot: root };

  // Plain relative path inside kb/.
  assert.equal(decideTool("read", { args: { file_path: "kb/finance/x.md" } }, opts), "auto");
  // ".." normalized but stays inside kb/.
  assert.equal(decideTool("read", { args: { file_path: "kb/finance/../finance/x.md" } }, opts), "auto");
  assert.equal(decideTool("read", { args: { file_path: "agents/../kb/finance/x.md" } }, opts), "auto");
  // ".." from kb/ into agents/ -> read stays auto (agents/ reads allowed)...
  assert.equal(decideTool("read", { args: { file_path: "kb/../agents/a.md" } }, opts), "auto");
  // ...but a write into agents/ is never auto-approved.
  assert.equal(decideTool("write", { args: { file_path: "kb/../agents/a.md" } }, opts), "approval");
  // Write to a NEW file inside kb/ (target does not exist yet) -> auto.
  assert.equal(decideTool("write", { args: { file_path: "kb/new-note.md" } }, opts), "auto");
  // Absolute path outside the workspace -> approval.
  assert.equal(
    decideTool("read", { args: { file_path: join(root, "outside", "secret.md") } }, opts),
    "approval",
  );
  // A junction inside kb/ that leads outside must NOT be auto-approved.
  if (junctionOk) {
    assert.equal(
      decideTool("read", { args: { file_path: "kb/escape/secret.md" } }, opts),
      "approval",
      "symlink/junction escape must be caught",
    );
    // Textual ".." that stays inside kb/ is fine even next to a junction.
    assert.equal(
      decideTool("read", { args: { file_path: "kb/escape/../finance/x.md" } }, opts),
      "auto",
    );
  }
  // A junction inside agents/ that leads outside must NOT be auto-approved.
  if (agentsJunctionOk) {
    assert.equal(
      decideTool("read", { args: { file_path: "agents/escape/secret.md" } }, opts),
      "approval",
      "symlink/junction escape from agents/ must be caught",
    );
    assert.equal(
      decideTool("read", { args: { file_path: "agents/../agents/a.md" } }, opts),
      "auto",
    );
  }
});

// ---------------------------------------------------------------------------
// Fixture: run WITH delegation
// ---------------------------------------------------------------------------

test("delegation fixture: two delegates, one per child", () => {
  const events = runFixture("delegation-synthetic.ndjson");
  const delegates = of(events, "delegate");
  assert.equal(delegates.length, 2, "queued heartbeats must not duplicate delegates");
  assert.deepEqual(
    delegates.map((d) => d.to).sort(),
    ["finance", "procurement"],
  );
  for (const d of delegates) {
    assert.equal(d.from, "architect");
    assert.ok(d.summary.length > 0);
  }
});

test("delegation fixture: child status dedup (item 5)", () => {
  const events = runFixture("delegation-synthetic.ndjson");
  const statuses = of(events, "status");
  for (const agent of ["procurement", "finance"]) {
    const mine = statuses.filter((s) => s.agent === agent);
    assert.equal(mine.filter((s) => s.state === "researching").length, 1, `${agent}: one researching`);
    assert.equal(mine.filter((s) => s.state === "waiting").length, 1, `${agent}: one waiting`);
    assert.equal(mine.filter((s) => s.state === "done").length, 1, `${agent}: one done`);
  }
  // architect statuses must never repeat back-to-back
  const arch = statuses.filter((s) => s.agent === "architect").map((s) => s.state);
  for (let i = 1; i < arch.length; i++) {
    assert.notEqual(arch[i], arch[i - 1], "no consecutive duplicate architect states");
  }
});

test("delegation fixture: tool approval classification", () => {
  const events = runFixture("delegation-synthetic.ndjson");
  const tools = of(events, "tool_call");
  const requests = of(events, "approval_request");

  // glob kb/**/*.md -> auto (parent)
  const glob = tools.filter((t) => t.tool === "glob");
  assert.ok(glob.length >= 1);
  assert.ok(glob.every((t) => t.approval === "auto"));
  assert.ok(glob.every((t) => t.agent === "architect"));

  // read agents/specialists/procurement.md -> auto (agents/ reads allowed)
  const badRead = tools.filter((t) => t.summary.includes("agents/specialists/procurement.md"));
  assert.ok(badRead.length >= 1);
  assert.ok(badRead.every((t) => t.approval === "auto"));
  assert.ok(!requests.some((r) => r.tool === "read" && r.summary.includes("agents/specialists")));

  // read kb\_template.md -> auto
  const kbRead = tools.filter((t) => t.summary.includes("kb/_template.md") || t.summary.includes("kb\\_template.md"));
  assert.ok(kbRead.length >= 1);
  assert.ok(kbRead.every((t) => t.approval === "auto"));

  // web_search by the Procurement child -> auto, attributed to procurement.
  // V2a: one event per call — the fixture streams it as proposed+running+done
  // with the same id, which collapses to a single tool_call.
  const web = tools.filter((t) => t.tool === "web_search");
  assert.equal(web.length, 1);
  assert.equal(web[0].callId, "c837fe0d-2d92-4511-901c-dd1940972b09:call_5b590e3393c44227a5c9e8e8");
  assert.ok(web.every((t) => t.approval === "auto"));
  assert.ok(web.every((t) => t.agent === "procurement"));

  // pwsh (parent, shell) -> exactly ONE approval_request despite 4 stream events
  const shell = tools.filter((t) => t.tool === "pwsh");
  assert.equal(shell.length, 1); // V2a: running+proposed+running+done -> one
  assert.ok(shell.every((t) => t.approval === "requested"));
  const shellRequests = requests.filter((r) => r.tool === "pwsh");
  assert.equal(shellRequests.length, 1);
  assert.equal(shellRequests[0].agent, "architect");

  // only pwsh (the shell tool) produced a request; agents/ reads are auto now
  assert.equal(requests.length, 1);
});

test("delegation fixture: answers carry confidence unknown (no CONFIDENCE line)", () => {
  const events = runFixture("delegation-synthetic.ndjson");
  const answers = of(events, "answer");
  assert.equal(answers.length, 2);
  for (const a of answers) {
    assert.equal(a.to, "architect");
    assert.equal(a.confidence, "unknown");
    assert.ok(a.summary.length > 0);
    assert.ok(a.full.startsWith("Done"));
  }
  assert.deepEqual(
    answers.map((a) => a.from).sort(),
    ["finance", "procurement"],
  );
});

test("delegation fixture: final event joins all deltas", () => {
  const events = runFixture("delegation-synthetic.ndjson");
  const finals = of(events, "final");
  assert.equal(finals.length, 1);
  const expected = loadFixture("delegation-synthetic.ndjson")
    .map((l) => JSON.parse(l))
    .filter((e) => e.type === "delta")
    .map((e) => e.text)
    .join("");
  assert.equal(finals[0].text, expected);
  assert.ok(finals[0].text.length > 100);
});

// ---------------------------------------------------------------------------
// Fixture: run WITHOUT delegation (control)
// ---------------------------------------------------------------------------

test("control fixture: no delegation, kb-only tooling", () => {
  const events = runFixture("no-delegation-synthetic.ndjson");
  assert.equal(of(events, "delegate").length, 0);
  assert.equal(of(events, "answer").length, 0);
  const tools = of(events, "tool_call");
  // V2a: glob + read, each streamed as running+done -> exactly 2 events.
  assert.equal(tools.length, 2);
  assert.ok(tools.every((t) => t.approval === "auto"), "kb/ reads and globs are auto");
  assert.ok(tools.every((t) => t.agent === "architect"));
  assert.equal(of(events, "approval_request").length, 0);
  assert.equal(of(events, "final").length, 1);
});

// ---------------------------------------------------------------------------
// Pending-approval reconciliation + decisions
// ---------------------------------------------------------------------------

test("ingestPending surfaces held calls as approval_request", () => {
  const events: OfficeEvent[] = [];
  const t = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  t.ingestPending([{ callId: "held_1", tool: "pwsh", reason: "held by Strata" }]);
  t.ingestPending([{ callId: "held_1", tool: "pwsh", reason: "held by Strata" }]); // dedup
  const requests = of(events, "approval_request");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].id, "held_1");
  assert.equal(requests[0].agent, "architect");
});

test("resolveApproval emits approval_resolved", () => {
  const events: OfficeEvent[] = [];
  const t = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  t.resolveApproval("held_1", "denied");
  const resolved = of(events, "approval_resolved");
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].decision, "denied");
});

test("pending KB write is auto-approved via stream-captured args (bug repro)", (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-office-pending-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "kb"), { recursive: true });

  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({
    emit: (e) => events.push(e),
    workspaceRoot: root,
    now: () => 1,
  });

  // The architect's write to a KB note is streamed WITH its full args...
  tr.feed(
    JSON.stringify({
      type: "agent-tool",
      tool: {
        id: "call_kbwrite1",
        name: "write",
        args: { file_path: "kb/new-note.md", content: "# note" },
        state: "proposed",
      },
    }),
  );

  // ...but Strata's pending list carries ONLY {callId, tool, reason} - no path.
  // Original bug: deciding from the pending item alone sees no path -> "approval",
  // so the KB write is held instead of auto-forwarded.
  assert.equal(
    decideTool("write", { id: "call_kbwrite1" }, { workspaceRoot: root }),
    "approval",
    "id-only pending item must classify as approval (the bug)",
  );

  // Fix: resolve the pending call against the args captured from the stream.
  const resolved = tr.resolvePendingTool("call_kbwrite1", "write");
  assert.equal(resolved.args?.["file_path"], "kb/new-note.md");
  assert.equal(
    decideTool(resolved.name ?? "write", resolved, { workspaceRoot: root }),
    "auto",
    "stream-captured args must make the KB write auto",
  );

  // A call that was never streamed still fails closed.
  const unknown = tr.resolvePendingTool("call_never_seen", "write");
  assert.equal(
    decideTool("write", unknown, { workspaceRoot: root }),
    "approval",
    "unknown pending call must fail closed",
  );
});

// ---------------------------------------------------------------------------
// Misc adapter guarantees
// ---------------------------------------------------------------------------

test("redact is a no-op without a cached token", () => {
  assert.equal(redact("nothing secret here"), "nothing secret here");
});

test("newSessionId format", () => {
  const id = newSessionId();
  assert.match(id, /^s_[a-z0-9]{11}$/);
});

test("malformed lines are ignored", () => {
  const events: OfficeEvent[] = [];
  const t = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  t.feedAll(["not json", "", "  ", '{"type":"unknown_thing"}']);
  assert.equal(events.length, 0);
});

// ---------------------------------------------------------------------------
// V1a: tool_call kind + workspace-relative path (design §2 #2/#6)
// ---------------------------------------------------------------------------

test("classifyTool maps tool names to kinds", () => {
  assert.equal(classifyTool("read", { args: { file_path: "kb/a.md" } }).kind, "read");
  assert.equal(classifyTool("glob", { args: { pattern: "kb/**" } }).kind, "read");
  assert.equal(classifyTool("write", { args: { file_path: "kb/a.md" } }).kind, "write");
  assert.equal(classifyTool("web_search", { args: {} }).kind, "web");
  assert.equal(
    classifyTool("mcp__custom-learn-microsoft-mcp__microsoft_docs_search", { args: {} }).kind,
    "learn",
  );
  assert.equal(classifyTool("microsoft_docs_fetch", { args: {} }).kind, "learn");
  assert.equal(classifyTool("pwsh", { args: {} }).kind, "shell");
  assert.equal(classifyTool("frobnicate", { args: {} }).kind, "other");
  assert.equal(classifyTool(undefined, { args: {} }).kind, "other");
});

test("classifyTool emits workspace-relative paths for file tools only", (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-office-v1a-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // Inside the workspace -> relative path with forward slashes.
  assert.equal(
    classifyTool("read", { args: { file_path: "kb/finance/x.md" } }, root).path,
    "kb/finance/x.md",
  );
  assert.equal(
    classifyTool("write", { args: { file_path: "kb\\sales\\y.md" } }, root).path,
    "kb/sales/y.md",
  );
  // Absolute path inside the workspace is also relativized.
  assert.equal(
    classifyTool("read", { args: { file_path: join(root, "kb", "z.md") } }, root).path,
    "kb/z.md",
  );
  // Outside the workspace -> no path (absolute paths never leak into events).
  assert.equal(
    classifyTool("read", { args: { file_path: join(tmpdir(), "elsewhere.md") } }, root).path,
    undefined,
  );
  // Non-file tools carry no path even with path-like args.
  assert.equal(
    classifyTool("web_search", { args: { path: "kb/x" } }, root).path,
    undefined,
  );
  assert.equal(classifyTool("pwsh", { args: { directory: "kb" } }, root).path, undefined);
  assert.equal(classifyTool("read", { args: {} }, root).path, undefined);
});

test("tool_call events carry kind and path", (t) => {
  const root = mkdtempSync(join(tmpdir(), "agent-office-v1a-events-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "kb", "sales"), { recursive: true });

  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({
    emit: (e) => events.push(e),
    workspaceRoot: root,
    now: () => 1,
  });
  const feedTool = (id: string, tool: Record<string, unknown>): void =>
    tr.feed(JSON.stringify({ type: "agent-tool", tool: { id, state: "done", ...tool } }));

  feedTool("c1", { name: "glob", args: { pattern: "kb/**/*.md" } });
  feedTool("c2", { name: "read", args: { file_path: "kb/sales/order.md" } });
  feedTool("c3", { name: "write", args: { file_path: "kb/sales/note.md" } });
  feedTool("c4", { name: "web_search", args: { queries: ["x"] } });
  feedTool("c5", { name: "microsoft_docs_fetch", args: { url: "https://learn.microsoft.com/" } });
  feedTool("c6", { name: "pwsh", args: { command: "dir" } });
  feedTool("c7", { name: "frobnicate", args: {} });

  const tools = of(events, "tool_call");
  assert.equal(tools.length, 7);
  assert.deepEqual(
    tools.map((x) => x.kind),
    ["read", "read", "write", "web", "learn", "shell", "other"],
  );
  assert.equal(tools[0].path, "kb/**/*.md");
  assert.equal(tools[1].path, "kb/sales/order.md");
  assert.equal(tools[2].path, "kb/sales/note.md");
  // Non-file tools: kind present, path absent.
  for (const x of tools.slice(3)) assert.equal(x.path, undefined);
});

// ---------------------------------------------------------------------------
// V1a: delegate.brief (design §2 #4)
// ---------------------------------------------------------------------------

test("cleanBrief strips the placeholder and truncates to ~120 chars", () => {
  assert.equal(cleanBrief(null), null);
  assert.equal(cleanBrief(""), null);
  assert.equal(cleanBrief("Waiting for its turn."), null);
  assert.equal(cleanBrief("waiting for its turn. "), null);
  const long = "x".repeat(300);
  const brief = cleanBrief(long);
  assert.ok(brief);
  assert.equal(brief.length, 120); // 119 chars + ellipsis
  assert.ok(brief.endsWith("…"));
  // Placeholder prefix is stripped before truncating.
  assert.equal(cleanBrief("Waiting for its turn. Map the order flow."), "Map the order flow.");
  // Short descriptions pass through unchanged.
  assert.equal(cleanBrief("Short task"), "Short task");
});

test("delegate carries a brief; placeholder-only queued events defer it", () => {
  const events: OfficeEvent[] = [];
  const t = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  const feedAgent = (agent: Record<string, unknown>): void =>
    t.feed(JSON.stringify({ type: "agent", agent }));

  // First event is the bare placeholder while queued -> no delegate yet.
  feedAgent({ id: "aaaa1111-0000-4000-8000-000000000001", name: "[sales] Order flow", description: "Waiting for its turn.", status: "queued" });
  assert.equal(of(events, "delegate").length, 0, "placeholder-only queued event must not emit a delegate");
  // Next event carries the real task description -> delegate with brief.
  const task = "Map the direct-delivery sales order flow across sales and procurement.";
  feedAgent({ id: "aaaa1111-0000-4000-8000-000000000001", name: "[sales] Order flow", description: task, status: "queued" });
  const delegates = of(events, "delegate");
  assert.equal(delegates.length, 1);
  assert.equal(delegates[0].to, "sales");
  assert.equal(delegates[0].summary, "[sales] Order flow");
  assert.equal(delegates[0].brief, task);

  // A child that only ever gets a working event (no description) still
  // delegates — without a brief (fallback, never lost).
  feedAgent({ id: "bbbb2222-0000-4000-8000-000000000002", name: "[procurement] Vendor side", status: "working" });
  const all = of(events, "delegate");
  assert.equal(all.length, 2);
  assert.equal(all[1].to, "procurement");
  assert.equal(all[1].brief, undefined);

  // Later heartbeats for the same child never re-emit.
  feedAgent({ id: "aaaa1111-0000-4000-8000-000000000001", name: "[sales] Order flow", description: task, status: "working" });
  assert.equal(of(events, "delegate").length, 2);
});

test("delegation fixture delegates now carry briefs", () => {
  const events = runFixture("delegation-synthetic.ndjson");
  const delegates = of(events, "delegate");
  assert.equal(delegates.length, 2);
  for (const d of delegates) {
    assert.ok(typeof d.brief === "string" && d.brief.length > 0, `${d.to}: brief present`);
    assert.ok((d.brief as string).length <= 120);
  }
});

// ---------------------------------------------------------------------------
// V1a: source-counter inputs (design §3: searches vs pages read)
// ---------------------------------------------------------------------------

test("classifySource splits searches from pages read", () => {
  // searches
  assert.equal(classifySource("web_search"), "search");
  assert.equal(classifySource("websearch"), "search");
  assert.equal(classifySource("microsoft_docs_search"), "search");
  assert.equal(classifySource("mcp__custom-learn-microsoft-mcp__microsoft_docs_search"), "search");
  assert.equal(classifySource("microsoft_code_sample_search"), "search");
  // pages read
  assert.equal(classifySource("microsoft_docs_fetch"), "page");
  assert.equal(classifySource("mcp__custom-learn-microsoft-mcp__microsoft_docs_fetch"), "page");
  assert.equal(classifySource("web_fetch"), "page");
  assert.equal(classifySource("fetch_url"), "page");
  // neither
  assert.equal(classifySource("read"), null);
  assert.equal(classifySource("write"), null);
  assert.equal(classifySource("pwsh"), null);
  assert.equal(classifySource(undefined), null);
});

test("tool_call events carry the tool name the source counters need", () => {
  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  const childId = "cccc3333-0000-4000-8000-000000000003";
  tr.feed(
    JSON.stringify({
      type: "agent",
      agent: { id: childId, name: "[sales] Order flow", description: "task", status: "queued" },
    }),
  );
  tr.feed(
    JSON.stringify({
      type: "agent-tool",
      tool: {
        id: `${childId}:call_s1`,
        name: "microsoft_docs_search",
        args: { query: "x" },
        state: "done",
      },
    }),
  );
  const [tool] = of(events, "tool_call");
  assert.ok(tool);
  // The counters classify by tool name; the event must carry it (and the
  // child attribution is unchanged by the V1a fields).
  assert.equal(tool.tool, "microsoft_docs_search");
  assert.equal(classifySource(tool.tool), "search");
  assert.equal(tool.agent, "sales");
});

// ---------------------------------------------------------------------------
// V2a: one tool_call per call (callId dedupe) — Strata streams running+done
// ---------------------------------------------------------------------------

test("running+done pairs emit exactly one tool_call carrying the callId", () => {
  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  const feed = (tool: Record<string, unknown>): void =>
    tr.feed(JSON.stringify({ type: "agent-tool", tool }));

  // The exact Strata pattern: one call streamed as running, then done.
  feed({ id: "call_x1", name: "read", args: { file_path: "kb/x.md" }, state: "running", verb: "Reading a file", target: "kb/x.md" });
  feed({ id: "call_x1", name: "read", args: { file_path: "kb/x.md" }, state: "done", verb: "Read a file", target: "kb/x.md", durationMs: 30 });
  // A second, distinct call must still emit.
  feed({ id: "call_x2", name: "read", args: { file_path: "kb/y.md" }, state: "running" });
  feed({ id: "call_x2", name: "read", args: { file_path: "kb/y.md" }, state: "done" });
  // Same call id three times (running/done/stray heartbeat) -> still one.
  feed({ id: "call_x1", name: "read", args: { file_path: "kb/x.md" }, state: "done" });

  const tools = of(events, "tool_call");
  assert.equal(tools.length, 2, "each call emits exactly one tool_call");
  assert.deepEqual(tools.map((x) => x.callId), ["call_x1", "call_x2"]);
  // First sighting wins (the running line's summary), the done line is dropped.
  assert.equal(tools[0].summary, "Reading a file - kb/x.md");
});

test("id-less tool calls still emit (nothing to dedupe on)", () => {
  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  tr.feed(JSON.stringify({ type: "agent-tool", tool: { name: "read", args: { file_path: "kb/x.md" }, state: "running" } }));
  const tools = of(events, "tool_call");
  assert.equal(tools.length, 1);
  assert.equal(tools[0].callId, undefined);
});

test("tool_call carries the fetch URL when the args have one", () => {
  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  tr.feed(
    JSON.stringify({
      type: "agent-tool",
      tool: { id: "c1", name: "microsoft_docs_fetch", args: { url: "https://learn.microsoft.com/x" }, state: "running" },
    }),
  );
  tr.feed(
    JSON.stringify({
      type: "agent-tool",
      tool: { id: "c2", name: "microsoft_docs_search", args: { query: "x" }, state: "running" },
    }),
  );
  const tools = of(events, "tool_call");
  assert.equal(tools[0].url, "https://learn.microsoft.com/x");
  assert.equal(tools[1].url, undefined);
});

test("V2c: tagQuestionLang puts [lang: xx] on the first line", () => {
  assert.equal(tagQuestionLang("How does D365 work?", "en"), "[lang: en]\nHow does D365 work?");
  assert.equal(tagQuestionLang("Nasıl çalışır?", "tr"), "[lang: tr]\nNasıl çalışır?");
});

test("V2c: the fetch done pair forwards the page title as tool_title", () => {
  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  const feed = (tool: Record<string, unknown>): void =>
    tr.feed(JSON.stringify({ type: "agent-tool", tool }));
  const url = "https://learn.microsoft.com/example/direct-delivery-overview";

  // Running pair: preview is the hostname — NOT a title.
  feed({ id: "f1", name: "microsoft_docs_fetch", args: { url }, state: "running", preview: "learn.microsoft.com", verb: "Fetching page" });
  // Done pair: preview is the page title.
  feed({ id: "f1", name: "microsoft_docs_fetch", args: { url }, state: "done", preview: "Direct delivery overview", verb: "Fetched page", durationMs: 5600 });
  // Stray repeated done pair: the title must not be forwarded twice.
  feed({ id: "f1", name: "microsoft_docs_fetch", args: { url }, state: "done", preview: "Direct delivery overview", durationMs: 5600 });

  const tools = of(events, "tool_call");
  assert.equal(tools.length, 1, "still exactly one tool_call");
  assert.equal(tools[0].title, undefined, "the running sighting carries no title");
  const titles = events.filter((e) => e.type === "tool_title");
  assert.equal(titles.length, 1, "exactly one tool_title, even with a repeated done pair");
  assert.deepEqual(titles[0], { type: "tool_title", callId: "f1", title: "Direct delivery overview", at: 1 });
});

test("V2c: hostname-only previews never become titles", () => {
  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  const feed = (tool: Record<string, unknown>): void =>
    tr.feed(JSON.stringify({ type: "agent-tool", tool }));
  // Done pair whose preview is still a bare hostname (failed fetch, etc.).
  feed({ id: "f2", name: "web_fetch", args: { url: "https://example.com/a" }, state: "running", preview: "example.com" });
  feed({ id: "f2", name: "web_fetch", args: { url: "https://example.com/a" }, state: "done", preview: "example.com" });
  // Live case: Strata sometimes puts the full URL in the done preview
  // instead of a title — that is not a title either.
  feed({ id: "f3", name: "microsoft_docs_fetch", args: { url: "https://learn.microsoft.com/x" }, state: "running", preview: "learn.microsoft.com" });
  feed({ id: "f3", name: "microsoft_docs_fetch", args: { url: "https://learn.microsoft.com/x" }, state: "done", preview: "https://learn.microsoft.com/x" });
  assert.equal(events.filter((e) => e.type === "tool_title").length, 0);
});

test("V2c: a first sighting that is already done carries the title inline", () => {
  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  tr.feed(
    JSON.stringify({
      type: "agent-tool",
      tool: { id: "f3", name: "microsoft_docs_fetch", args: { url: "https://learn.microsoft.com/x" }, state: "done", preview: "Quickstart: direct delivery" },
    }),
  );
  const tools = of(events, "tool_call");
  assert.equal(tools.length, 1);
  assert.equal(tools[0].title, "Quickstart: direct delivery");
  assert.equal(events.filter((e) => e.type === "tool_title").length, 0, "no update event needed");
});

test("demo-cross-module fixture emits one tool_call per distinct call", () => {
  // End-to-end dedupe proof against the replay fixture Strata-style streams
  // every call as running + done. Counted from the fixture: 8 distinct call
  // ids (architect glob + 2 reads + 1 write, sales search + fetch,
  // procurement search + fetch) — not the 16 raw agent-tool lines.
  const fixture = join(HERE, "..", "..", "fixtures", "replay", "demo-cross-module.jsonl");
  const events: OfficeEvent[] = [];
  const tr = new StreamTranslator({ emit: (e) => events.push(e), now: () => 1 });
  const raw = readFileSync(fixture, "utf8");
  let rawLines = 0;
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    if (t.includes('"agent-tool"')) rawLines++;
    tr.feed(t);
  }
  assert.equal(rawLines, 16, "fixture sanity: 16 raw agent-tool lines");
  const tools = of(events, "tool_call");
  assert.equal(tools.length, 8);
  const ids = tools.map((x) => x.callId);
  assert.equal(new Set(ids).size, 8, "every callId unique");
  // Per-agent counts the overlays/inspector must match.
  const byAgent = new Map<string, number>();
  for (const t of tools) byAgent.set(t.agent, (byAgent.get(t.agent) ?? 0) + 1);
  assert.equal(byAgent.get("architect"), 4);
  assert.equal(byAgent.get("sales"), 2);
  assert.equal(byAgent.get("procurement"), 2);
});
