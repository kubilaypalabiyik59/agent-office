# Agent Office - backend (Phase 2)

Observes Strata, translates its raw stream into office events, pushes them
over WebSocket, and logs every session to `../sessions/*.jsonl`.

## Run

```
npm install
npm test           # 24 unit tests (node --test, fixtures in test/fixtures)
npm run typecheck  # tsc --noEmit, strict
npm start          # node src/server.ts  -> http://127.0.0.1:8787
```

No build step: Node >= 23.6 runs the TypeScript sources directly
(type stripping). `tsc` is only used for the strict check.

## HTTP API

| Method | Path                    | Purpose                                        |
|--------|-------------------------|------------------------------------------------|
| GET    | /api/health             | liveness                                        |
| POST   | /api/questions {text}   | start an observed Strata run (202 + runId)      |
| GET    | /api/runs               | list runs and their pending approvals           |
| GET    | /api/approvals          | all approval_requests awaiting a decision       |
| POST   | /api/approvals/:id      | {decision: "approve"|"deny"}                    |
| WS     | /ws                     | live office-event stream for the browser        |

## Files

- `src/events.ts`         - office event schema (the only vocabulary the UI knows)
- `src/strata-adapter.ts` - ALL Strata parsing: token handling, client, translator
- `src/approvals.ts`      - approval policy (auto vs. ask)
- `src/session-log.ts`    - JSONL replay logging
- `src/server.ts`         - HTTP + WebSocket server
- `scripts/make-fixtures.mjs` - trims raw Phase 1 samples into test fixtures
- `test/adapter.test.ts`  - unit tests over both fixtures

See `../docs/phase2-report.md` for decisions and the shell-call inventory.
