// Agent Office backend: observes Strata, translates to office events,
// pushes them to the browser over WebSocket, logs every session to JSONL,
// and exposes the approve/deny endpoints for gated tool calls.
//
// The browser never talks to Strata directly. STRATA_API_KEY (the official
// /v1 API key) is NOT used anywhere - see the item 7 note in
// strata-adapter.ts.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import {
  StreamTranslator,
  StrataClient,
  newSessionId,
  redact,
  tagQuestionLang,
  type PendingApproval,
  type QuestionLang,
} from "./strata-adapter.ts";
import { DEFAULT_WORKSPACE_ROOT, decideTool } from "./approvals.ts";
import { SYNTHETIC_LIBRARY, scanLibrary } from "./library.ts";
import { SessionLog } from "./session-log.ts";
import { extractReplayQuestion, parseReplayLines, replayPaceMs } from "./replay.ts";
import type { OfficeEvent } from "./events.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const OFFICE_ROOT = join(HERE, "..", ".."); // agent-office/
const SESSIONS_DIR = join(OFFICE_ROOT, "sessions");
const FRONTEND_DIST = join(OFFICE_ROOT, "frontend", "dist");

// Load agent-office/.env if present (STRATA_HOST / STRATA_WORKSPACE /
// STRATA_WORKSPACE_ROOT / ...). Must run BEFORE any process.env reads below.
// Never log its contents.
try {
  process.loadEnvFile(join(OFFICE_ROOT, ".env"));
} catch {
  // no .env - defaults apply
}

const PORT = Number(process.env.PORT ?? 8787);
// Workspace root for kb/ path resolution (set STRATA_WORKSPACE_ROOT to your
// agent workspace; the default is the sanitized workspace-template/ in-repo).
const WORKSPACE_ROOT = process.env.STRATA_WORKSPACE_ROOT ?? DEFAULT_WORKSPACE_ROOT;

interface ApprovalInfo {
  id: string;
  agent: string;
  tool: string;
  summary: string;
}

interface Run {
  runId: string;
  sessionId: string; // parent Strata chat id
  /** The clean question text (events, UI and /api/runs show this). */
  question: string;
  /** V2c: the UI language; sent to Strata as a "[lang: xx]" first line. */
  lang: QuestionLang;
  translator: StreamTranslator;
  log: SessionLog;
  pending: Map<string, ApprovalInfo>;
  finished: boolean;
}

const client = new StrataClient();
const runs = new Map<string, Run>();
let ws: WebSocketServer | null = null;

function broadcast(event: OfficeEvent): void {
  const data = JSON.stringify(event);
  for (const socket of ws?.clients ?? []) {
    if (socket.readyState === 1) socket.send(data);
  }
}

function createRun(question: string, replay = false, lang: QuestionLang = "tr"): Run {
  const sessionId = newSessionId();
  const runId = `run_${sessionId}`;
  const log = new SessionLog(SESSIONS_DIR, sessionId);
  const run: Run = {
    runId,
    sessionId,
    question,
    lang,
    log,
    pending: new Map(),
    finished: false,
    translator: null as unknown as StreamTranslator,
  };
  const translator = new StreamTranslator({
    workspaceRoot: WORKSPACE_ROOT,
    emit: (event) => {
      if (event.type === "approval_request") {
        run.pending.set(event.id, {
          id: event.id,
          agent: event.agent,
          tool: event.tool,
          summary: event.summary,
        });
      }
      if (event.type === "approval_resolved") {
        run.pending.delete(event.id);
      }
      log.write(event);
      broadcast(event);
    },
  });
  run.translator = translator;
  runs.set(runId, run);

  // V1a (design §2 #1): the run's question is a first-class event — logged
  // (with sessionId) and broadcast so the office can play the question beat.
  // Replaces the previous bare "status waiting" broadcast; the translator
  // emits the architect's waiting state from the first stream status anyway.
  const questionAt = Date.now();
  // V2b: replay runs are marked so the conversation panel can show the
  // thread entry as a replay instead of a real customer question.
  const questionEvent: OfficeEvent = { type: "question", text: question, ...(replay ? { replay: true } : {}), at: questionAt };
  log.write({ ...questionEvent, sessionId });
  broadcast(questionEvent);
  return run;
}

function startRun(question: string, lang: QuestionLang = "tr"): Run {
  const run = createRun(question, false, lang);
  void consumeStream(run);
  void pollPending(run);
  return run;
}

async function consumeStream(run: Run): Promise<void> {
  try {
    // V2c: the language travels with the question as a "[lang: xx]" first
    // line; the office-side events and UI still show the clean question.
    const body = await client.ask(run.sessionId, tagQuestionLang(run.question, run.lang));
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const parts = pending.split("\n");
      pending = parts.pop() ?? "";
      for (const line of parts) run.translator.feed(line);
    }
    if (pending.trim()) run.translator.feed(pending);
  } catch (err) {
    const message = redact(err instanceof Error ? err.message : String(err));
    const event: OfficeEvent = { type: "error", message, at: Date.now() };
    run.log.write(event);
    broadcast(event);
  } finally {
    run.finished = true;
  }
}

async function pollPending(run: Run): Promise<void> {
  const timer = setInterval(async () => {
    if (run.finished) {
      clearInterval(timer);
      return;
    }
    try {
      const pending = await client.listPending(run.sessionId);
      const ask: PendingApproval[] = [];
      for (const p of pending) {
        if (!p.callId) continue;
        // Strata's own gate can hold calls that our policy auto-approves
        // (seen live with microsoft_docs_search and kb/ writes). Forward
        // "approve" right away so the run never stalls on them. Strata's
        // pending list carries no path arguments, so resolve the call against
        // the args captured from the stream before deciding.
        const decision = decideTool(
          p.tool,
          run.translator.resolvePendingTool(p.callId, p.tool),
          { workspaceRoot: WORKSPACE_ROOT },
        );
        if (decision === "auto") {
          try {
            await client.decideApproval(run.sessionId, p.callId, "approve");
            run.translator.markAutoApproved(p.callId);
          } catch {
            ask.push(p); // transient failure: surface + retry next poll
          }
        } else {
          ask.push(p);
        }
      }
      run.translator.ingestPending(ask);
    } catch {
      // transient poll errors are not fatal
    }
  }, 2000);
}

// -- replay (Phase 3 verification) ------------------------------------------
// Replays a captured raw Strata stream as a run so the office animation can
// be demonstrated deterministically. The live 35B architect currently answers
// many questions directly (no delegation), so a recorded delegating stream is
// the reliable way to show the walk-to-desk flow end to end. Approvals raised
// during a replay resolve locally: the approve/deny endpoint records the
// decision for the UI even though there is no live Strata session to forward to.

const REPLAY_FILES: Record<string, string> = {
  // Synthetic delegating stream (2 delegates, kb reads, auto + approval tools,
  // answers, deltas) — the adapter test fixture, replayable for the office demo.
  "delegation-synthetic": join(OFFICE_ROOT, "backend", "test", "fixtures", "delegation-synthetic.ndjson"),
  // V1a: synthetic, neutral cross-module demo (question, kb reads, two tagged
  // delegates, specialist searches + page fetches, two answers, kb write,
  // final) with realistic timestamps for pace-following playback.
  "demo-cross-module": join(OFFICE_ROOT, "fixtures", "replay", "demo-cross-module.jsonl"),
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function replayFile(run: Run, filePath: string): Promise<void> {
  try {
    const raw = await readFile(filePath, "utf8");
    const lines = parseReplayLines(raw);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Synthetic "question" records are already emitted by createRun (the
      // run's question text is extracted from the fixture before it starts).
      if (line.type === "question") continue;
      run.translator.feed(line.raw);
      // Pacing: fixtures with per-line "at" timestamps play back at their
      // recorded gaps (capped per line); historical captures without
      // timestamps fall back to the per-type sleeps. Noise (delta/stats/
      // reasoning/context) is fed without delay; deltas still accumulate
      // into the final answer.
      const paced = replayPaceMs(lines, i);
      if (paced !== null) await sleep(paced);
      else if (line.type === "agent") await sleep(900);
      else if (line.type === "agent-tool") await sleep(300);
      else if (line.type === "status") await sleep(200);
    }
  } catch (err) {
    const message = redact(err instanceof Error ? err.message : String(err));
    const event: OfficeEvent = { type: "error", message, at: Date.now() };
    run.log.write(event);
    broadcast(event);
  } finally {
    run.finished = true;
  }
}

async function startReplay(name: string): Promise<Run> {
  const filePath = REPLAY_FILES[name];
  if (!filePath) throw new Error(`unknown replay "${name}"`);
  // Use the fixture's own question (if it carries one) so the broadcast
  // question event shows the real demo question. Falls back to a placeholder
  // for historical captures; an unreadable file is reported by replayFile.
  let question = `[replay:${name}] captured stream`;
  try {
    question = extractReplayQuestion(await readFile(filePath, "utf8")) ?? question;
  } catch {
    // keep the placeholder
  }
  const run = createRun(question, true); // V2b: marked as replay for the panel
  void replayFile(run, filePath);
  return run;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(text);
}

// -- static frontend (Phase 3) -------------------------------------------------

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

/** Serve a file from frontend/dist. Returns false when not found. */
async function serveStatic(pathname: string, res: ServerResponse): Promise<boolean> {
  // Decode + normalize, then confine to FRONTEND_DIST (no ../ escapes).
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  const candidate = normalize(join(FRONTEND_DIST, rel));
  if (!candidate.startsWith(FRONTEND_DIST + sep) && candidate !== FRONTEND_DIST) return false;

  // Try the exact file, then fall back to index.html for SPA routes.
  for (const target of [candidate, join(FRONTEND_DIST, "index.html")]) {
    try {
      const data = await readFile(target);
      const type = MIME[extname(target).toLowerCase()] ?? "application/octet-stream";
      res.writeHead(200, { "content-type": type });
      res.end(data);
      return true;
    } catch {
      // try next candidate
    }
  }
  return false;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/api/health") {
      json(res, 200, { ok: true, runs: runs.size, sessionsDir: SESSIONS_DIR });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/questions") {
      const body = JSON.parse((await readBody(req)) || "{}") as { text?: string; lang?: string };
      const text = (body.text ?? "").trim();
      if (!text) {
        json(res, 400, { error: "missing question text" });
        return;
      }
      // V2c: optional UI language; anything unknown falls back to Turkish.
      const lang: QuestionLang = body.lang === "en" ? "en" : "tr";
      const run = startRun(text, lang);
      json(res, 202, { runId: run.runId, sessionId: run.sessionId });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/runs") {
      json(
        res,
        200,
        [...runs.values()].map((r) => ({
          runId: r.runId,
          sessionId: r.sessionId,
          question: r.question,
          finished: r.finished,
          pendingApprovals: [...r.pending.keys()],
        })),
      );
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/approvals") {
      const all: Array<ApprovalInfo & { runId: string }> = [];
      for (const r of runs.values()) {
        for (const a of r.pending.values()) all.push({ ...a, runId: r.runId });
      }
      json(res, 200, all);
      return;
    }
    const approvalMatch = /^\/api\/approvals\/([^/]+)$/.exec(url.pathname);
    if (req.method === "POST" && approvalMatch) {
      const id = decodeURIComponent(approvalMatch[1]);
      const body = JSON.parse((await readBody(req)) || "{}") as { decision?: string };
      if (body.decision !== "approve" && body.decision !== "deny") {
        json(res, 400, { error: 'decision must be "approve" or "deny"' });
        return;
      }
      let target: Run | undefined;
      for (const r of runs.values()) {
        if (r.pending.has(id)) {
          target = r;
          break;
        }
      }
      if (!target) {
        json(res, 404, { error: "no pending approval with that id" });
        return;
      }
      let forwarded = false;
      try {
        await client.decideApproval(target.sessionId, id, body.decision);
        forwarded = true;
      } catch {
        // Strata had nothing pending for this call (e.g. session approval
        // policy "never"); the decision is still recorded for the UI.
      }
      target.translator.resolveApproval(id, body.decision === "approve" ? "approved" : "denied");
      json(res, 200, { ok: true, id, forwarded });
      return;
    }

    // V2b step 2: read-only kb/ library scan. The synthetic fixture is the
    // DEFAULT; a real kb/ is scanned only when STRATA_WORKSPACE_ROOT is
    // explicitly set (and LIBRARY_FIXTURE=1 forces the fixture). The public
    // demo therefore never needs real customer documents.
    if (req.method === "GET" && url.pathname === "/api/library") {
      const explicitRoot = process.env.STRATA_WORKSPACE_ROOT;
      let domains =
        process.env.LIBRARY_FIXTURE === "1" || !explicitRoot
          ? []
          : await scanLibrary(join(explicitRoot, "kb"));
      if (domains.length === 0) domains = SYNTHETIC_LIBRARY;
      json(res, 200, { domains });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/replay") {
      const body = JSON.parse((await readBody(req)) || "{}") as { name?: string };
      const name = body.name ?? "demo-cross-module";
      if (!(name in REPLAY_FILES)) {
        json(res, 400, { error: `unknown replay "${name}"`, available: Object.keys(REPLAY_FILES) });
        return;
      }
      const run = await startReplay(name);
      json(res, 202, { runId: run.runId, replay: name });
      return;
    }

    // Non-API GETs are served from the built frontend (Phase 3).
    if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
      const served = await serveStatic(url.pathname, res);
      if (served) return;
    }

    json(res, 404, { error: "not found" });
  } catch (err) {
    json(res, 500, { error: redact(err instanceof Error ? err.message : String(err)) });
  }
});

ws = new WebSocketServer({ server, path: "/ws" });

server.listen(PORT, () => {
  console.log(`agent-office backend listening on http://127.0.0.1:${PORT}`);
  console.log(`observing Strata at ${client.getHost()} workspace ${client.getWorkspaceId()}`);
});
