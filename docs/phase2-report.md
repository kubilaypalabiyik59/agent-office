# Phase 2 report - backend, adapter, approvals, logging

Date: 2026-12-09. Scope: Phase 2 only (backend + adapter + tests + WebSocket
server + JSONL logging). No frontend yet; no live end-to-end question run
(a Phase 1 question took ~20 minutes, so only a startup smoke test was done).

## What was built

```
agent-office/
  backend/
    src/events.ts          office event schema (delegate, tool_call, answer,
                           status, final + new approval_request/approval_resolved)
    src/strata-adapter.ts  the ONE module that parses Strata: token retrieval,
                           HTTP client, StreamTranslator
    src/approvals.ts       approval policy (pure function, unit-tested)
    src/session-log.ts     JSONL session logging for Phase 4 replay
    src/server.ts          HTTP + WebSocket server (port 8787)
    scripts/make-fixtures.mjs
    test/adapter.test.ts   21 tests, all passing
    test/fixtures/*.ndjson trimmed from both raw Phase 1 samples
    tsconfig.json          strict, noEmit (Node runs .ts directly)
  sessions/                <timestamp>_<sessionId>.jsonl per run
  .gitignore               .env and node_modules excluded
```

Verification: `npm test` -> 21/21 pass. `tsc --noEmit` (strict) -> clean.
Server smoke test: starts, `/api/health` OK, `/api/approvals` and `/api/runs`
respond. No question was sent to Strata.

## 1. Approvals - no blanket auto-approve

Phase 1's auto-approve loop is confirmed gone: no background jobs running,
`GET /api/agent/pending` returned an empty list, and the Phase 1 chat log
records the loop ending cleanly.

Policy implemented in `src/approvals.ts` (function `decideTool`):

| Tool                                   | Decision  |
|----------------------------------------|-----------|
| shell tools (pwsh, cmd, bash, ...)     | ASK - always, even with a kb/ target |
| web_search                             | auto      |
| tool names containing "microsoft"      | auto      |
| read/write/glob/grep with ALL paths inside `kb/` | auto |
| read/write/glob/grep outside `kb/` or without a path | ASK |
| anything unknown                       | ASK       |

Non-auto tools produce `approval_request {id, agent, tool, summary}` exactly
once per tool call (deduplicated across stream states and the pending-list
poller). The UI decides via `POST /api/approvals/:id {decision}`; the backend
forwards it to Strata's `/api/chat/approval` and emits `approval_resolved`.
If Strata holds nothing pending (its session policy is "never"), the decision
is still recorded locally and `forwarded: false` is reported.

### Shell calls seen in Phase 1 (so they can be restricted in Strata)

- Tool `pwsh` (scope "shell"), called by the PARENT solution-architect,
  4 stream events for one logical call: "Save P2P KB note via Set-Content".
  It wrote `kb/procurement/...` via a Set-Content here-string.
- No specialist/subagent made any shell call in Phase 1.
- Recommendation: in Strata, restrict shell to the parent architect only if
  needed, or deny it entirely - our gate already forces a user decision for
  every pwsh call regardless.

## 2. Auth

The `x-strata-token` is fetched inside `strata-adapter.ts` (GET / -> the
`<meta name="strata-token">` tag), cached in a module-private variable only.
It is never logged, never written to disk; every error path passes through
`redact()` before leaving the module.

## 3. Agent identity

Strata's live stream has NO structured field identifying which agent
definition a subagent uses. The `agent` event carries only
`{id, name, description, status, durationMs, tokens, updatedAt}` - verified
against `samples/raw-stream-1.txt`. Identity is therefore mapped from the
name+description text with an explicit keyword table (procurement, finance,
sales, inventory-warehouse, production, architect). Zero matches or multiple
matches resolve to `"visitor"`. Nothing is guessed.

## 4. Confidence

`parseConfidence` reads only a `CONFIDENCE:` line (verified / partially
verified / not verified, case-insensitive). Missing line -> `"unknown"`,
which was added to the schema. No heuristics anywhere. In both Phase 1
samples the completed child descriptions contain no CONFIDENCE line (they are
truncated summaries), so answers from real runs will show "unknown" unless
the specialist's full answer text is surfaced - noted for Phase 3.

## 5. Noise

Strata repeats `working` heartbeats for each child and emits many parent
phase changes. The translator emits a `status` event only when the mapped
state actually changes (tested: 2 working heartbeats -> 1 researching event;
no consecutive duplicate architect states).

## 6. Tests

Fixtures trimmed from both raw samples (`npm run fixtures` regenerates them):
noise event types dropped, repeated child heartbeats collapsed, everything
else kept verbatim.

- `delegation-trimmed.ndjson` (from the delegating run): 2 delegate events,
  per-child status dedup, web_search auto, `read agents/specialists/...` ->
  approval_request, `read kb\_template.md` auto, `glob kb/**/*.md` auto,
  pwsh -> exactly 1 approval_request, 2 answers with confidence "unknown",
  final text equals the concatenation of all deltas.
- `no-delegation-trimmed.ndjson` (control): no delegates, all tools auto,
  no approval requests, final present.

21/21 tests pass; strict typecheck clean.

## 7. Official /v1 API - evaluated and rejected

Probed `http://127.0.0.1:47831/v1` with the provided key (probe only):

- Works: `GET /v1/models` (200), `POST /v1/chat/completions` - non-stream,
  SSE streaming, and function calling all work.
- Missing (all 404): `/v1/agents`, `/v1/workspaces`, `/v1/sessions`,
  `/v1/runs`, `/v1/threads`, `/v1/responses`, `/v1/docs`, `/openapi.json`.

`/v1` is a plain OpenAI-compatible inference endpoint. It cannot run the
workspace's agents (solution architect + specialists), exposes no delegation
or subagent events, has no approval mechanism and no built-in tools. It
therefore cannot feed the office visualization.

Decision: keep the internal API for observation, and STRATA_API_KEY is not
used anywhere in the codebase (the .env value exists only because it was
supplied for probing; nothing reads it).

## Known limitations / next steps

- Pending-approval reconciliation polls `GET /api/agent/pending` every 2 s
  while a run is active; under Strata's current "never" session policy the
  poller will usually find nothing - our own gate is what produces
  approval_request events.
- Phase 3 (frontend) can render directly from the JSONL session logs and the
  WebSocket stream.
- Google Drive note — RESOLVED (2026-12-10): the project now lives at
  `STRATA_WORKSPACE_ROOT`, outside Google Drive; `npm install` works there normally.
  (Original note: npm extraction corrupts inside the Drive folder; deps were
  installed outside Drive and copied in.)
