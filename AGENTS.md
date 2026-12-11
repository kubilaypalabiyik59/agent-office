# AGENTS.md — Agent Office

## Project identity

Agent Office is a development and visualization tool, not a knowledge
source. It does NOT answer D365 questions itself. It sends questions to
Strata (configured via `STRATA_WORKSPACE` / `STRATA_WORKSPACE_ROOT`, see
`.env.example`), observes the agent/subagent event stream, and visualizes
the team as 2D characters in an office.

- `backend/` — Node.js (>= 23.6) TypeScript server; `node src/server.ts`
  runs TypeScript directly (native type stripping). WS + REST, default
  port 8787.
- `frontend/` — Vite + Phaser 3 + TypeScript office visualization.
- `scripts/`, `docs/`, `samples/` — probes, reports, raw historical
  captures.
- `sessions/` and `frontend/dist/` are gitignored runtime/build output.
- The agent workspace (kb, agents, AGENTS.md) lives OUTSIDE this repo;
  point `STRATA_WORKSPACE_ROOT` at it. Default: the sanitized
  `workspace-template/` shipped with this repo.

**This workspace is for development only. Do not answer D365 questions
here.**

## Rules

1. **TypeScript strict.** Keep `"strict": true` intact; no `any` unless
   justified in a comment. Run `npm run typecheck` in `backend/` before
   committing.
2. **Tests must pass before commit.** `cd backend && npm test` — all
   tests must pass; `npm run build` in `frontend/` must succeed. Never
   commit red.
3. **Strata configuration via env vars.** The Strata host, workspace id
   and workspace root come from `STRATA_HOST`, `STRATA_WORKSPACE` and
   `STRATA_WORKSPACE_ROOT` (see `.env.example`). Never hardcode machine
   paths or workspace ids in code, docs or fixtures; `/api/library` must
   default to the synthetic fixture and only scan a real kb/ when
   `STRATA_WORKSPACE_ROOT` is explicitly set.
4. **Keep PROGRESS.md updated.** Every session: record findings, changes
   and decisions before finishing work — but keep it concise per rule 9
   (detailed history goes to `docs/progress-archive.md`).
5. **Never move or copy the project** without asking the user first.
6. `samples/` and `sessions/` content is historical raw evidence — do
   not rewrite it when sweeping for stale references.
7. **No customer data in the repo.** Never put customer names or customer
   document content into code, tests, fixtures, docs or commit messages;
   use neutral, invented examples.
8. **Ask before irreversible git commands** — `reset --hard`, `clean`,
   `push --force`, history rewrite. Never run them unprompted.
9. **Keep PROGRESS.md concise** — it must stay a short working file
   (~150 lines max): current state, key decisions, known issues, next step.
   Append detailed per-session history to `docs/progress-archive.md`
   instead, so every session does not have to read pages of old logs.
10. **Never rewrite source files through PowerShell** (`Set-Content`,
    `Out-File`, `>` redirection, anything with `-Encoding`) — it corrupts
    non-ASCII characters into mojibake and can add a UTF-8 BOM. Use the
    edit/write tools or a Node script instead. All source files are UTF-8
    without BOM; `backend/test/encoding.test.ts` fails if that regresses.
