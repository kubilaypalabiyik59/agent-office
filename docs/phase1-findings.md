# Phase 1 findings — Strata's real event format

Discovered 2026-12-09 by inspecting the Strata desktop app on this machine
(config, session logs, and the web UI's JS bundle) plus two live probe runs.

## Endpoint & auth

| What | Value |
|---|---|
| Host | `http://127.0.0.1:47831` (Strata desktop app; port from `DSH_WEB_URL` env) |
| Auth token | `<meta name="strata-token" content="...">` on `GET /` — send as header `x-strata-token` |
| Writes | require the token header (+ `content-type: application/json`) |
| Reads (GET) | work without a token on localhost |
| Send question | `POST /api/chat/stream` |
| Body | `{ sessionId, workspaceId, message, history: [], mode: "manual" }` — `sessionId` is client-generated (UI uses `s_` + 11 random chars); a fresh id creates a fresh chat |
| Response | NDJSON: one JSON event per line, streamed until the whole turn (incl. background subagents) finishes |
| Workspaces | `GET /api/workspaces` — previous workspace `<old-workspace-id>` (old Google Drive location, abandoned) → Agent_office = `<workspace-id>` (`STRATA_WORKSPACE_ROOT`, current) |
| Pending approvals | `GET /api/agent/pending` |
| Approve/deny | `POST /api/chat/approval` `{ sessionId: <chatId>, toolId, decision: "approve"|"deny" }` |

The browser never needs to know the token flow — the backend holds it (put it in
`.env`, per the project rules).

## Live stream event types (from a Phase 1 probe capture)

`start, queued, status, agent-tool, agent-tool-draft, agent, activity-group,
delta, reasoning, stats, beat, context, memories-used, done`

### Delegation → our `delegate` event
Each subagent emits `agent` events in its lifecycle:

```json
{"type":"agent","agent":{"id":"c837fe0d-…","name":"Procurement: P2P requisition→PO",
 "description":"Waiting for its turn.","status":"queued","durationMs":0,"tokens":0,"updatedAt":…}}
```

- `status`: `queued` → `working` (repeated heartbeat updates while it works) → `completed`
- the `completed` event's `description` contains **"Done — result sent to the parent
  agent. Summary: …"** — the one-line answer summary we need for bubbles/panels.
- `agent-tool` events carry the tool work; **subagent tool calls appear with ids
  prefixed by the child session id**: `"id":"<childSessionId>:<callId>"`, with
  `state: proposed | running | done`, `name`, `args`, `preview`, `verb`, `target`.

### Status → our `status` event
`status` events are the *parent's* phase (`thinking`, `tool`, `answering`, `idle`).
Map child state from `agent` events: `working` → researching, `queued` → waiting,
`completed` → done.

### Answers → our `answer` / `final` events
- Subagent answers: `agent` completed-event summary (live), full text only in the
  child's session log on disk (`agent/inbox/spliced` events with `source.kind:
  "subagent"`).
- Parent's final answer: `delta` events after children complete; `done` ends the stream.

### Tool calls → our `tool_call` event
`agent-tool` events (parent + children, children identifiable by the id prefix).

## What is NOT in the live stream
- Subagent internal reasoning/thinking text and full transcripts. Those live in
  session logs: `~\.strata\data\agent\home\sessions\<workspace-slug>\<sessionId>\session.v4.jsonl.zstd`
  — **concatenated zstd frames** (scan for magic `28 B5 2F FD`, decompress each
  frame separately; Node 24 `zlib.zstdDecompressSync` per frame works).
  Child sessions are marked `"origin":"subagent"`, `"parentSession":…`, and carry
  a `subagent/descriptor` event with the label.
- Confidence levels — Strata has no confidence field; the architect's prompt asks
  specialists to cite sources, so confidence must be inferred or omitted.

## Approval gotcha (hit during probing)
A subagent's `web_search` triggered an approval prompt even though the session
policy was `never` (policy events showed `ask` for the child). It sat pending
until approved via `/api/chat/approval` with the **prefixed** toolId and the
**parent chat's** sessionId. The backend must watch `/api/agent/pending` and
auto-approve (or surface approvals) — otherwise delegation stalls.

## Probe runs
The two raw Phase 1 captures that backed this document (a delegating run with
2 subagents, and a control run answered straight from kb/) were removed in the
2026-12-11 customer-data cleanup because they embedded customer document
content. Their event shapes live on as the synthetic test fixtures
`backend/test/fixtures/delegation-synthetic.ndjson` and
`backend/test/fixtures/no-delegation-synthetic.ndjson`.
`scripts/probe-strata.mjs` remains the zero-dependency probe script.