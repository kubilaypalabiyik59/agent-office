# Progress archive — detailed per-session history

Detailed session logs, moved out of PROGRESS.md on 2026-12-10 (Session 8) to
keep PROGRESS.md concise. PROGRESS.md itself now carries only current state,
key decisions, known issues and the next step. Sessions below are in
chronological order; several share the same date, so read in file order.

## 2026-12-10 — Session start: workspace-move verification → STOPPED

### Requested
Continue Agent Office after the workspace moved out of Google Drive to a new
local folder (the task named a customer-named path).

### Findings (before any changes)
1. **The task's target path does not exist.** Searched all drives (C:, D:, E:,
   F:, G:); no folder with that name anywhere.
2. **The actual workspace contents are at `STRATA_WORKSPACE_ROOT`** — it contains exactly the
   expected folders: `agent-office\`, `agents\`, `kb\`, `extracted\`, `guides\`, plus
   customer README and PPTX files. This is the current session working directory.
3. **Strata workspaces** (`~\.strata\data\workspaces.json`):
   - `<old-workspace-id>` (old customer-named workspace) → old Google Drive location
     (abandoned — must not be used anymore)
   - `<workspace-id>` "Agent_office" → `STRATA_WORKSPACE_ROOT` (the new location; already registered
     in Strata)
4. **The backend currently points at the OLD workspace:**
   - `backend\src\strata-adapter.ts`: default workspace `<old-workspace-id>` (its comment carried the old workspace name)
   - `scripts\probe-strata.mjs`: `STRATA_WORKSPACE ?? "<old-workspace-id>"`
   - `agent-office\.env` sets only `STRATA_API_KEY`, no `STRATA_WORKSPACE`
5. **No `frontend\` directory exists** in this workspace — only `backend\` has a
   `package.json`. (Task 0 mentions frontend node_modules; nothing to reinstall there.)
6. Hardcoded old-Drive references found so far (not yet changed — waiting for go-ahead):
   `backend\test\adapter.test.ts`, `backend\src\approvals.ts` (comments), docs/samples
   mention the old path historically.

### Decision
Task 0 said to confirm the backend's Strata workspace points at the new local
workspace folder, and to stop if it does not. It does not — and the named path
doesn't exist.
**Stopped here. No code changed, nothing reinstalled.**

### Next step (needs user confirmation)
Likely intended target: workspace root `STRATA_WORKSPACE_ROOT`, Strata workspace `<workspace-id>`
("Agent_office"). Confirm and the full task list (0–4) can proceed.

## 2026-12-10 — User confirmed
- Use `STRATA_WORKSPACE_ROOT` as workspace root and switch backend to `<workspace-id>`.
- Task 1 addition: also report whether old backend requests used `<old-workspace-id>` and
  whether the workspace change alone affects delegation — before changing code.

## 2026-12-10 — Task 0 progress
- `backend\node_modules` deleted, reinstalled with plain `npm install` (5 packages, 4s).
  No frontend directory exists in the workspace (only backend has a package.json).
- `npm test`: 21/21 pass. `npm run typecheck`: clean.
- Evidence: `backend\server-out.txt` shows past backend runs logged
  "workspace <old-workspace-id>" — old backend requests DID use the old Drive workspace.
- Next: find/update hardcoded old-Drive paths.

## 2026-12-10 — Task 0 DONE
Hardcoded old-location references updated (samples/ left untouched — historical
raw captures; server-out.txt left untouched — old log):
1. `backend\src\strata-adapter.ts` — DEFAULT_WORKSPACE `<old-workspace-id>` → `<workspace-id>` (+ comment)
2. `scripts\probe-strata.mjs` — default workspace `<old-workspace-id>` → `<workspace-id>`
3. `backend\src\approvals.ts` — comment example path → `STRATA_WORKSPACE_ROOT/kb/...`
4. `backend\test\adapter.test.ts` — absolute-path test case → `STRATA_WORKSPACE_ROOT/kb/x.md`
5. `.env` — added `STRATA_WORKSPACE=<workspace-id>`
6. `backend\README.md` — Drive/npm note replaced
7. `docs\phase2-report.md` — Drive note marked RESOLVED
8. `docs\phase1-findings.md` — workspace mapping line annotated (old → new)
Root `README.md` had no old paths. Re-tested after edits: 21/21 pass, typecheck clean.

Strata workspace confirmation (live): `GET http://127.0.0.1:47831/api/workspaces`
returns `<workspace-id>` "Agent_office" → `STRATA_WORKSPACE_ROOT`. Backend now defaults to it
(code default + .env). ✔

## 2026-12-10 — Task 1 analysis (reported before touching request code)
Probe vs backend request to POST /api/chat/stream — field by field:
| Field | probe-strata.mjs | backend strata-adapter.ts ask() |
|---|---|---|
| sessionId | `s_` + 11 rand chars | same (`newSessionId()`) |
| workspaceId | STRATA_WORKSPACE ?? <old-workspace-id> | config ?? STRATA_WORKSPACE ?? <old-workspace-id> (same value at the time) |
| message | question | question |
| history | [] | [] |
| mode | "manual" | "manual" |
| headers | content-type, x-strata-token, **x-strata-client: agent-office-probe** | content-type, x-strata-token (no x-strata-client) |
→ Bodies are IDENTICAL. Only difference: the probe's extra `x-strata-client`
header (cosmetic client label). Old backend runs DID use <old-workspace-id>
(server-out.txt log line). Root cause is therefore NOT the request shape:
<old-workspace-id> points at the abandoned Drive folder, so Strata loaded no workspace
instructions/kb/agents → base-model answers in English, no tools, no delegation.
Delegation is driven by workspace files (agents/solution-architect.md), so the
workspace change alone should restore Phase-1 behavior. To be verified live (task 2).

## 2026-12-10 — Task 1/2 live verification + CORRECTED root cause

### Live test on the new workspace (before deeper fix)
- Started backend detached (port 8787), asked a WMS question via `POST /api/questions`
  (run_s_mpijbo4kypg / session s_mpijbo4kypg, <workspace-id>).
- Result: model DID use tools (microsoft_docs_search) and answered in Turkish
  (the question was Turkish) — but the answer did NOT use the required
  KISA CEVAP/DETAY/MODÜLLER ARASI ETKİ/ÖNERİM/BELİRSİZ OLANLAR/KAYNAKLAR format,
  there were ZERO delegate events, and no kb/ check.
  → **The workspace change alone did NOT restore Phase-1 behavior.**

### Session-log analysis (Strata-local, not the Drive copy)
`~\.strata\data\agent\home\sessions\--E-Agent_office--\session-a7efd85f-…\session.v4.jsonl.zstd`
(concatenated zstd frames; Node `zstdDecompressSync` decodes ONLY the first frame of a
concatenated stream — must decompress per frame from each magic position):
- `system/message` = Strata's **generic assistant prompt** ("You are a helpful assistant…").
  The solution-architect instructions were never loaded. Strata does NOT auto-inject
  `agents/solution-architect.md` into chat sessions; `agentPreset` is "standard".
- `approval/policy` = "ask" for this session (the earlier "never" change applied to the
  old workspace/session, not to new ones).
- No memory events at all.

### How Phase 1 actually got its persona
- The delegating probe capture (since removed in the 2026-12-11 cleanup) carried
  a `memories-used` event referencing a customer-named "D365 agent setup"
  memory (`mem_51190cae0625`).
- Memory store `~\.strata\data\memory\cognitive.db` (SQLite): that memory is
  **workspace-scoped** to the old Google Drive workspace path and says:
  act as the architect, reply in Turkish, check kb/ first, delegate to ≤2 specialists in
  parallel, synthesize, save a KB note. A second old-workspace memory (`mem_a3473e5aa0a3`)
  documents the Strata local API (host/port/auth/request schema/event list).
- **No memory is scoped to `STRATA_WORKSPACE_ROOT`** → new-workspace sessions get no persona.

### ROOT CAUSE (final)
The architect persona + delegation rules lived ONLY as Strata workspace memories attached
to the old Drive path. Strata injects them via memory retrieval (`memories-used`). Moving
the folder + switching <workspace-id> fixed workspace resolution (tools/files work again) but
the memory lookup finds nothing for STRATA_WORKSPACE_ROOT, so sessions run with the generic
prompt: no format, no kb-first rule, no delegation.

### Fix plan (two layers)
1. **Environment**: recreate the agent-setup memory (and the Strata-API memory, updated
   with <workspace-id>) scoped to the new workspace `STRATA_WORKSPACE_ROOT`, via the memory tool so
   embeddings/FTS stay consistent. No direct DB writes.
2. **Request (deterministic)**: backend `ask()` prepends the contents of
   `agents/solution-architect.md` to the message as a SYSTEM-INSTRUCTIONS block, so
   Agent Office runs never depend on fuzzy memory retrieval. Request body shape
   (sessionId/workspaceId/message/history/mode) stays unchanged.

## 2026-12-10 — Session 2: restore after workspace copy + root-cause investigation

### Situation
A previous session moved the project to `~/agent-office` and built
`frontend\` there. That version was copied over `STRATA_WORKSPACE_ROOT\agent-office`,
overwriting the Task-0 changes recorded above. User rules: restore HERE; do not
use `agent-office_OLD` or the Google Drive copy; never move/copy the project
without asking.

### Verify + restore (DONE)
- No old backend process running; port 8787 free (only Strata's own node processes).
- `backend\node_modules` + `frontend\nnode_modules` deleted and reinstalled (`npm install`).
- Backend: **24/24 tests pass**, `tsc --noEmit` strict clean — before AND after re-applying changes.
- `frontend\` exists; `npm run build` succeeds (dist rebuilt; only a chunk-size warning).

### Changes re-applied (the copy had reverted all of them)
1. `backend\src\strata-adapter.ts` — DEFAULT_WORKSPACE `<old-workspace-id>` → `<workspace-id>` (+ interface comment)
2. `backend\src\approvals.ts` — DEFAULT_WORKSPACE_ROOT old Google Drive workspace root → `STRATA_WORKSPACE_ROOT`
3. `backend\test\adapter.test.ts` — absolute-path kb test case → `STRATA_WORKSPACE_ROOT/kb/x.md`
4. `.env` — added `STRATA_WORKSPACE=<workspace-id>`
5. `scripts\probe-strata.mjs` — default workspace → `<workspace-id>`
6. `scripts\capture-raw.mjs` — default workspace → `<workspace-id>` (leftover ref, was not in the morning list)
7. `docs\phase1-findings.md` — workspace mapping annotated (<old-workspace-id> old → <workspace-id> current)
8. `docs\phase2-report.md` — Google Drive note marked RESOLVED
`backend\README.md` was already current in the copied version (no Drive note, says 24 tests).

### Stale-reference sweep
No `~/agent-office`, `<old-workspace-id>` or Drive-path references remain in code,
scripts, docs, .env, frontend\src or the root README. Historical captures in `samples\`
and `sessions\` left untouched (raw evidence, per the Task-0 convention).

### Junk removed
`scripts\D365` (stray capture file), `samples\capture-err.txt`,
`backend\server-{err,err2,out,out2}.txt`. `.gitignore`: added `backend/server-*.txt`.

### Root-cause investigation — persistent agent instructions in Strata (NO changes made)
Mechanisms found in the installed Strata (evidence: package sources under
`F:\Strata\harness\node_modules\@deepseek-ai\*`, the active profile patch
`~\.strata\data\agent\profile-83760e1967a46392.patch.yml`, and decompressed
session logs):
1. **Workspace AGENTS.md** — `dsh-agent-instructions` plugin ("Workspace context
   loader for AGENTS.md/CLAUDE.md instruction files"), part of the `preset-standard`
   chain. Loads `AGENTS.md`/`CLAUDE.md` (+ `.local` overlays) from the project root
   (cwd upward, `.git` marker, cwd fallback) and a user-global AGENTS.md. VERIFIED:
   `E:\SRO-NEXT\AGENTS.md` appears as "Instructions from: AGENTS.md" in that
   workspace's session logs, including a session with `origin=subagent`.
   `STRATA_WORKSPACE_ROOT` has NO AGENTS.md → every session here runs the generic prompt.
2. **Agent presets** — YAML-declared capability compositions (`dsh-agent-preset`,
   `dsh-agent-preset-registry`); only `standard` declared. The subagent tool supports
   `agentPreset`/`allowedAgentPresets` config → children can be spawned under a named
   preset. Per-child `persona`/`toolFilter` config is explicitly rejected ("no longer"
   supported). Presets persist via the profile-config editor; the host-generated
   `profile-*.patch.yml` files must not be hand-edited.
3. **Skills** — `dsh-skill-filesystem` loads `~\.strata\data\agent\skills-live`
   (`.strata-skills.json` + one SKILL.md per folder), surfaced via the `skill` tool;
   on-demand, not always-on.
4. **Custom tools (Settings → Tools)** — `custom-tools.json` instructions/commands
   exposed as MCP tools (`custom-tools-mcp.mjs`); on-demand, not persistent.
5. **Memories** — retrieval-based; this is what failed after the workspace move.
   Not deterministic; per user instruction not used as the fix basis.

**Recommendation (awaiting user approval — stopped before changing anything):**
primary fix = create `STRATA_WORKSPACE_ROOT\AGENTS.md` with the shared office context
(architect role + format/kb-first/delegation rules + per-specialist sections). It is
loaded into parent AND subagent sessions, UI and API alike, deterministically.
Backend prompt injection becomes unnecessary. Optional: per-specialist SKILL.md
playbooks for heavy procedures. Agent presets only if per-role tool access is ever
needed. Under the current approval policy "never", Strata holds nothing pending;
Agent Office's own gate (approvals.ts) stays the source of approval_request events.
(Correction, see Session 3: that line was wrong - office sessions run policy "ask",
and Strata's "never" auto-REJECTS, it does not auto-approve.)

## 2026-12-10 - Session 3: AGENTS.md verified live; delegation rule; approval findings

### Repo AGENTS.md (E:\Dev\agent-office) - DONE, committed dc17d78
Project identity (dev/visualization tool - does NOT answer D365 questions; sends
them to Strata <workspace-id>, observes the event stream, visualizes the team as 2D
characters), Vite + Phaser 3 + TS frontend, TS strict, 24 tests + typecheck +
frontend build before commit, <workspace-id> target, keep PROGRESS.md updated, never
move/copy the project, sessions/ + frontend/dist/ are gitignored runtime output.

### Consultant AGENTS.md mechanism - VERIFIED
`dsh-agent-instructions` injects the workspace AGENTS.md deterministically into
parent AND subagent sessions (session cwd = workspace root). Live proof: every
session log of runs 1-2 shows exactly one "Instructions from:" entry - AGENTS.md
(= STRATA_WORKSPACE_ROOT\AGENTS.md). No CLAUDE.md is injected anywhere; the string
"CLAUDE.md" appears only as loader candidate metadata (instructionFileCandidates).

### DELEGATION DECISION rule - added to STRATA_WORKSPACE_ROOT\AGENTS.md, committed 82d932f
Architect section, after HOW YOU WORK: count the five team domains a question
involves (topics outside the domains do not count); 1 domain - may answer
yourself and state "answered without delegation (single module)" at the end of
DETAY; 2+ domains - delegation mandatory, one specialist per domain, max 2 in
parallel; before delegating only check kb/, do not research domain content.

### Live checks (backend, port 8787)
- Run 1 `s_iusjgog7vro` (WMS cycle counting - one domain): instructions loaded
  (AGENTS.md only), kb checked first, Turkish KISA CEVAP answer, KB note saved
  (kb\inventory-warehouse\cycle-counting-wms-setup.md) - but ZERO delegates:
  the 35B architect answered directly (known behavior; server.ts replay comment).
- Run 2 `s_lrt6n3o500b` (cross-module: "Bir purchase order'da financial
  dimension'lar nereden gelir ve vendor invoice posting'e nasil yansir?"):
  ALL FOUR criteria met. Two tagged delegate events - [procurement] "PO financial
  dimensions", [finance] "Dimensions to AP posting" - plus two child sessions
  (86968ea1..., 8e63e9f5...) that researched and returned; parent + both children
  show exactly one "Instructions from:" entry each; Turkish KISA CEVAP answer
  synthesizing both specialists with 6 Learn sources; KB note saved
  (kb\procurement\po-financial-dimensions-to-invoice-posting.md, reviewed: no).
  The DELEGATION DECISION rule visibly drove the behavior.

### Approval-policy findings (investigation only - no Strata-side changes made)
- Kubi's rule (Session 3): NEVER auto-approve gates on his behalf; approvals
  during live runs go through the office UI.
- The "ask"->"never" switch Kubi made applies to the chat session he toggled
  (the injected notice went to that session). Agent Office API sessions run
  permission preset `strata-manual` + approval policy **"ask"** (session log
  seq 0-2 of both runs).
- Strata's "never" policy AUTO-REJECTS every approval ask (dsh-user-approval
  src/index.ts: decide() returns 'rejected' before dispatch - the headless CI
  stance). It is NOT auto-approve; do not use it for office sessions. (This
  corrects the Session-2 assumption quoted above.)
- Why the KB write was held: `strata-gate.mjs` (F:\Strata\host\server\agent\
  plugins\strata-gate.mjs) - in Manual mode manualDecision() returns an ask for
  EVERY `write`/`edit` unconditionally (no path check); read/glob are in
  READ_ONLY_TOOLS -> never ask. Config supports only web.skipAsk and blocked[]
  (deny-list) - NO per-path allow-list exists. Session presets: strata-manual
  (ask) / strata-plan (read-only) / strata-bypass (full access, no cards - but
  that removes Strata's cards entirely, making the office-UI gate advisory only).
- OUR-SIDE GAP (found, not yet fixed): server.ts pollPending() calls
  decideTool(p.tool, {id}) using GET /api/agent/pending, which returns only
  {callId, tool, reason} - NO path arguments - so kb/ file calls can never be
  resolved to "auto" there and are held until a UI decision (Microsoft tools
  work because their policy is name-only). Fix option: capture callId->args
  from the stream (the translator already sees them) and pass them to
  decideTool in pollPending. Awaiting Kubi's decision.
- Code change this session (committed separately): approvals.ts - file READS
  (read/glob/grep/...) are auto-approved inside kb/ AND agents/ (read-only
  areas, path-normalized + realpath-hardened incl. junction-escape tests);
  writes to agents/ still require approval. Tests updated; 24/24 pass,
  typecheck clean.

### State at end of session
- Backend still running (PID 13132, port 8787) for office-UI approvals.
- Untracked KB notes in STRATA_WORKSPACE_ROOT awaiting Kubi's review:
  kb\inventory-warehouse\cycle-counting-wms-setup.md,
  kb\procurement\po-financial-dimensions-to-invoice-posting.md (both reviewed: no).

## 2026-12-10 - Session 4: V0 scale test resolved - option 1 adopted (52 px/m floor)

### What happened
- Adopted option 1 from the design doc §1: floor grid moved to the props'
  integer scale. Final constants: U = V = 52 px/m, 1 m tile = 104x52 px
  diamond; props native 1x png_128; characters native 64 px/m, not rescaled
  (chibi stylisation, ~1.23x relative to the room).
- ScaleTestScene updated (U/V 52, single footprint diamond overlay, labels);
  frontend build clean.
- Re-shot docs/v0-scale-test.png (local only, gitignored - contains vendor
  sprite pixels). Pixel-level verification of the re-shot scene:
  - footprint diamond corners land within 1 px of the projected 1.6x0.8 m
    world footprint; desk front leg tip within 1 px of the diamond near
    corner -> desk/bookshelf footprints align with the floor grid;
  - desk top 0.74 m = 38.5 px vertical: between waist (~30 px) and chest
    (~43 px) on the 66 px figure;
  - character feet on the floor tile in front of the desk, clear of the desk
    footprint (walk-cycle bob only; no float, no overlap).
- docs/office-v2-design.md §1 + §6 updated with the final 52 px/m constants
  and a "Resolution (V0 eye test, adopted)" subsection.
- .gitignore: added docs/*.png (scale-test screenshots contain vendor sprite
  pixels) and docs/customer-data-audit.md (customer data - must never enter
  the repo; see below).
- V0 committed: sync script, .gitignore, scale-test scene, main.ts wiring,
  doc update, PROGRESS.md.

### Customer-data footnote (applies to all future work)
- This project is for personal use, but earlier test runs used documents from
  real customers. Before anything is made public, all customer information
  must be removed.
- An audit of where customer names/content appear in E:\Dev\agent-office
  (files + git history) and STRATA_WORKSPACE_ROOT (kb/extracted/guides) was
  produced as docs/customer-data-audit.md. It is gitignored and uncommitted.
- New rule: never put customer names or customer document content into code,
  tests, fixtures, docs or commit messages; use neutral examples.
- Cleanup plan (details in the audit): publish from a NEW clean repo with
  fresh git history; do not rewrite the existing history.

### State at end of session
- V0 committed; V1 (movement + whiteboard + delegation walks) starts in a new
  session.

## 2026-12-10 - Session 5: V1a backend schema + synthetic cross-module replay

### Context
- Office V1 started; V1a only (backend schema per design §2 + dev fixture),
  then stopped as instructed.
- User notice: Strata approval policy flipped "ask" -> "never" for the
  session they toggled. V1a does not touch the approval flow; the demo
  replay produced zero approval cards (every tool in it is policy-auto).

### AGENTS.md (committed 6777af7)
- Rule 7: never put customer names / customer document content into code,
  tests, fixtures, docs or commit messages; neutral examples only.
- Rule 8: ask before any irreversible git command (reset --hard, clean,
  push --force, history rewrite).
- Note: rule 2 still says "all 24 tests pass" — the suite is now 37; the
  count was left untouched deliberately (only the two requested rules were
  added). Worth rewording next session.

### V1a schema (committed 1e7de2a)
1. `question` event added to OfficeEvent and broadcast by createRun()
   (replaces the bare `status waiting` broadcast; the JSONL record keeps
   sessionId). The translator still emits architect `waiting` from the
   first stream status.
2. `tool_call` gained `kind` (read/write/web/learn/shell/other) and
   `path` (workspace-relative, forward slashes, file tools only, inside
   the workspace only). Computed by the new `classifyTool()` in
   approvals.ts — the tool-name sets stay the single source of truth.
3. `delegate` gained `brief` (task description, truncated to 120 chars +
   "…" at emit time; `summary` stays the display name). Emission now
   defers past Strata's "Waiting for its turn." placeholder event
   (cleanBrief strips it) and falls back to emitting without a brief on
   any non-queued event, so a delegate is never lost.
4. Source counters (searches vs pages read, design §3): the event input
   was already there (`tool_call.tool`); what was missing was a shared
   classification — new `classifySource()` in approvals.ts
   (search: web_search family + microsoft_docs_search/code_sample_search;
   page: microsoft_docs_fetch + web_fetch/fetch_url), unit-tested.
5. New `backend/src/replay.ts`: pure helpers (parseReplayLines,
   extractReplayQuestion, replayPaceMs, 2500 ms per-line pace cap).
   /api/replay now uses fixture timestamps for pacing when present;
   captures without timestamps keep the old per-type sleeps. The run's
   question text is taken from the fixture's question record when it has
   one. New replay name: `demo-cross-module`.

### Synthetic fixture (fixtures/replay/demo-cross-module.jsonl)
- Neutral invented cross-module question (direct-delivery sales order:
  sales + procurement). Contains: question, architect kb glob + 2 reads,
  2 tagged delegates ([sales], [procurement]), specialist docs searches +
  page fetches + web search, 2 answers (verified / partially verified),
  kb write, deltas + done. Realistic timestamps over ~182 s (base
  2026-12-10T13:00:00Z). No customer data anywhere.
- Live verification through POST /api/replay (run s_rtpy8gem29g):
  question logged+broadcast, 2 delegates with briefs, tool_call kinds
  read/learn/web/write with kb paths (all approval=auto), 2 answers with
  confidence, final joined from deltas, 0 errors, 0 approval requests,
  run finished.

### Test / build state
- Backend: 37/37 tests pass (was 24), `tsc --noEmit` clean.
- Frontend: `npm run build` succeeds (unchanged code; chunk-size warning
  pre-existing).

### State at end of session
- V1a done and committed. Backend left running on port 8787 so the demo
  replay can be watched in the office UI (`POST /api/replay
  {"name":"demo-cross-module"}`). V1 frontend work (characters, movement,
  whiteboard) is NOT started — stopping here as instructed.

## 2026-12-10 - Session 6: V1b start — AGENTS.md rule 2 + layout proposal

### User notice
Strata approval policy flipped "ask" -> "never" again (user's own toggle).
V1b layout work does not touch the approval flow.

### Step 0 (committed ece7dd5)
AGENTS.md rule 2: hardcoded "all 24 tests pass" reworded to "all tests must
pass" (the suite count keeps growing; pinning it made the rule stale).

### Step 1 — layout proposal (STOPPED for approval)
- `frontend/src/iso.ts` — projection (U=V=52), sprite origins and
  `rowForHeading` extracted from scale-test.ts (single source; V0 scene
  refactored to import it, behaviour unchanged).
- `frontend/src/map.ts` — the MAP constant in world metres: room 12x8 m
  (x 0..12, y 0..8), corridor alcove x -4..0 / y 5.5..7.5 outside the west
  door (gap y 6..7); bookshelf wall on y=0 with 5 domain blocks x 2 sprites
  each (finance 1.4, procurement 3.2, sales 5.0, inventory-warehouse 8.8,
  production 10.6) + whiteboard at 6.9; six desks (architect 6,4.2;
  finance 2.8,2.6; sales 9.2,2.6; procurement 2.8,5.8;
  inventory-warehouse 9.2,5.8; production 6,6.6) each with monitor on the
  0.74 m top + chair; coffee machine SE corner 11.3,7.2; character homes
  (Clara/Hugo/Leo/Lia/Nina/Otto behind their chairs facing north, Sam in
  the corridor, Jade at kubi-home by the door); 29 waypoint nodes listed
  (edges deliberately NOT added yet — they come with the movement step).
- `frontend/src/office-v1.ts` — `OfficeV1Scene` (?scene=v1): iso floor,
  far walls + door leaf + corridor, cyan waypoint dots, all props and
  characters at native 1x with depth = round(sy), name/domain labels,
  camera fitted. Static — no movement, no events (V1c).
- `main.ts` routes ?scene=v1 to it and hides the office chrome like v0;
  the old circle OfficeScene still boots by default.
- Screenshot taken with a throwaway playwright-core script into
  docs/v1-layout.png (gitignored — contains vendor pixels; never committed).
  frontend build clean.

### Layout approval + two fixes (committed 10223e4)
- User approved the layout in principle with two fixes:
  1. **Prop scale per item**: measured alpha bboxes of all three buckets
     (throwaway PNG probe) against DIMENSIONS.md; integer buckets only.
     Chosen: desk 128 (126x108 px, 7% err vs the 1.6x0.8x0.74 m projection),
     bookshelf 128, whiteboard 128 (art includes its easel stand), chair 64
     (38 px = 0.73 m = the 700 mm base), monitor 32 (22 px ~ 0.42 m panel +
     stand; 128 read ~2.4 m tall), coffee 64 (0.9 x 0.73 m counter unit;
     DIMENSIONS.md has no coffee entry, 128 would read as a 1.9 m vending
     machine). Table lives in PROP_BUCKETS (map.ts) and the sync script now
     copies props/png_<bucket>/…; old flat vendor prop dirs deleted.
  2. **Occlusion**: the production desk at (6, 6.6) did cover the architect
     (screen-x overlap with Clara's band); moved to (5.0, 6.4), Otto's home
     to (5.0, 7.95), south-aisle junctions retuned. Architect clearly
     visible after the move.

### Step 2 — waypoint graph + walker + dev control
- `frontend/src/walker.ts`: BFS over the hand-written edge list, lerp along
  edges at 1.6 m/s, heading per edge, goTo recomputes at arrival. Bug found
  by unit check in Node: pathBetween originally returned the start node as
  the first element, making a zero-length first edge that stalled the
  walker forever (heading (0,0) → row 6); fixed with .slice(1).
- `map.ts`: EDGES (aisles north y=1.9 / middle y=4.7 / south y=7.3, vertical
  corridors x=1.4/4.5/7.5/10.6, wall row y=1.1) + node desk-architect-back.
- `office-v1.ts`: characters now walk (walk clip, row from live heading,
  depth = round(sy)); dev bar (character → node "Walk", Reset, 8-dir test,
  occlusion test) rendered in the scene only; window.__v1dev exposes state +
  the same controls for the verification scripts.

### Step 3 — direction rows: ALL 8 verified
- Live star test in the corridor (zoomed camera): legs E, SE, S, SW, W, NW,
  N, NE walked with rows 7, 0, 1, 2, 3, 4, 5, 6 respectively — each world
  heading maps to a distinct row, exactly the projection table.
- Static direction grid (dev hook showDirGrid) renders still rows 0..7 with
  the pack's own names (character.json rows) + the world heading that
  selects each: art orientations match the names (S front, SW front-left, W
  left profile, NW back-left, N back, NE back-right, E right profile, SE
  front-right). Heading→row table confirmed correct; no fix needed.
- Verification screenshots: docs/dir-*.png, docs/dir-grid.png (gitignored).

### Step 4 — occlusion check
- Occlusion test walks the architect front → behind desk → front at zoom 2:
  behind, her body is hidden by the desk sprite (head above the far edge);
  in front, she draws over the desk's left leg. depth = round(sy) handles
  both. docs/occ-behind.png, docs/occ-front.png (gitignored).

### State at end of session
- V1b complete: layout approved + fixed, walker + dev control, directions
  and occlusion verified. V1c (event wiring) not started, as instructed.
- Old circle OfficeScene still the default scene; backend untouched
  (37/37 tests, typecheck clean, frontend build clean).

## 2026-12-10 — V1c: real events drive the animations (approved "never" policy)

User review of the v1 scene produced three quick fixes plus the V1c scope.
Approval policy note from the user: changed "ask" → "never" (their side);
irrelevant to this repo except that the demo stream has no approval events.

### Step 0 — palette + canvas (commit 0d43cea)
- Palette: dark navy warehouse → light warm office (off-white walls 0xefe6d4,
  light wood floor 0xd9be93/0xd2b488 with subtle grid, grey-beige corridor
  carpet). All labels switched to dark warm ink; character labels get a light
  chip background so they stay readable on light surfaces.
- Canvas: v1 runs in Phaser RESIZE mode; the scene sizes the #game box to the
  new CONTENT bounds (map.ts) at the largest INTEGER camera zoom (1 at
  1920x1080 with the panel) — no fractional scaling anywhere, dev-test zooms
  1.6 → 2. #app centered, panel fixed 380px so available width is deterministic.
- BUG found while measuring: Phaser RESIZE mode sizes the canvas from
  `parentSize`, but refreshes parentSize only at the END of its update pass —
  a JS-driven #game resize left the canvas at its stale 960x720 size. Fix:
  `scale.getParentBounds()` before `scale.refresh()` (commit 44b849e).

### Step 1 — per-character animation queue (commit 19c2419)
- `frontend/src/anim.ts`: AnimQueue — FIFO per character, every job carries
  {kind, payload, eventType, eventAt}; walks collapse in place (newer walk
  replaces the oldest pending walk); rate = clamp(1 + 0.25*(depth-1), 1, 2.5)
  applied to walk speed and clip playback together (design §5 speed-up).
- Walker gains `busy`; dev bar walks route through the queue; "burst x5"
  button + __v1dev.burst/queues/jobLog for the speed-up demo and the audit.

### Step 2 — event wiring, V1 scope (commit 335d33a)
- frontend/src/types.ts synced with the V1a backend schema (question,
  delegate.brief, tool_call.kind/path); store tracks lastQuestion; activity
  log shows the question line.
- Mapping (design §2): question → Jade posts the card (wave beat) + Clara
  reads it, gated so the two whiteboard walks serialise; kb read with a domain
  path → walk to shelf + 2 s glow (kb globs animate nothing — no single
  domain); learn/web → own desk + monitor glow; delegate → Clara to the
  specialist desk with the brief in a bubble; answer → specialist walks to
  the architect's CURRENT node + confidence badge on arrival; kb write →
  walk to shelf; final → "answered" stamp + Clara home; approval_request →
  waving loop until approval_resolved (state-driven, not a queue job).
- Overlays / library contents / drinking stay V2/V3 as instructed.

### Step 3 — v1 default scene (commit 38b1711)
- Default URL now boots v1 with the side panels (final answer, activity,
  question input, approvals) working; ?scene=legacy → circle scene;
  ?scene=v0 unchanged (panels hidden). Verified live in the browser.

### Step 4 — verification (commits d1e521d, 44b849e, c5ceb46 + this one)
- `scripts/verify-v1c.mjs` (needs `npm i --no-save playwright-core`): replays
  demo-cross-module against the live backend, audits __v1dev.jobLog(), and
  screenshots the four required moments into docs/ (gitignored, NOT committed):
  docs/v1c-jade-post.png, v1c-clara-specialist-desk.png, v1c-answer-delivery.png,
  v1c-stamped-card.png. Result: 21 jobs, 0 without a source event, no page
  errors, all four shots captured; run twice (before/after the canvas fix).
- Debug log: every enqueueJob call console.logs `[anim] <char> <kind> <-
  <eventType>@<at> (depth, rate)` and the full log is in __v1dev.jobLog();
  enqueueJob's signature makes a job without a source event impossible.
- Screenshot review caught two visual bugs, fixed in c5ceb46: the card covered
  the "whiteboard" annotation (label hidden while a card is on the board) and
  the delegate bubble hid the speaker behind its own text (offset right).
- Known V1a artifact (not a V1c bug): Strata streams each tool call as a
  running+done pair, so the replay produces two tool_call events per call;
  the queue absorbs the duplicates (repeat walk/glow). Dedup would need a
  call id in the event schema — candidate for a later schema touch.

### State at end of session
- V1c complete: events → queue jobs → animations, ground rule enforced and
  verified; v1 is the default scene; legacy reachable. Backend untouched
  (37/37 tests still green from V1a; frontend build clean).
- Next per design §6: V2 (overlays, library shelves, approval click-to-approve
  on characters, kb-write note placement) then V3 (queue tuning, research-gap
  idle, debug overlay, hi-dpi pass).

## 2026-12-10 — Session 7: V2a (fixes + overlays + inspector + verification)

User notice: approval policy flipped "ask" -> "never" again (user's own
toggle). V2a does not touch the approval flow; the demo stream has no
approval events. Approval policy note from the user at start: same.

### Step 0 — fixes first (commits b0642b2 .. 8798801)
1. **Tool-call duplication (b0642b2).** Strata streams each tool call as
   running + done, so every run emitted two tool_call events per call.
   `tool_call` gained `callId` (Strata's id) and `url` (fetch args); the
   StreamTranslator emits ONE event per id (first sighting wins; id-less
   lines still emit). The frontend store dedupes by callId defensively and
   resets per question. Fixture tests updated to the one-event contract
   (delegation web_search 3 -> 1, pwsh 4 -> 1, control fixture 4 -> 2);
   new tests cover the pairs, id-less calls, the url field, and an
   end-to-end count against demo-cross-module (16 raw agent-tool lines ->
   8 distinct calls). 41/41 backend tests, typecheck clean.
2. **Domain-less kb reads (3b3eaa8, then CORRECTED by Kubi, landed in
   13115ad).** First interpretation was backwards (animate NOTHING). Kubi's
   required behaviour: a domain-less read/glob (e.g. `kb/**/*.md`) is a real
   event and must be VISIBLE — the character walks to the **library centre**
   (new `library` waypoint at (6.0, 1.1) + edges) and **all shelves glow
   faintly** (new `library-browse` job + `glowAllShelves`, alpha a quarter
   of a domain read). Bookkeeping note: these edits were made while
   finishing step 0.3 and therefore landed inside commit 13115ad instead of
   a separate one (recorded here; history not rewritten).
3. **Return home + anti-stacking (13115ad).** A `done` status is now a real
   event: the agent queues a walk to its own desk. Strata emits done just
   BEFORE the answer event, so the answer handler drops that walk-home job
   (`AnimQueue.removeIf`) and the delivery walk ends with a home leg
   (deliver -> home, never home -> back out). Anti-stacking: a node is
   claimed while a character stands on it or walks toward it
   (`Walker.targetNode` + `neighborsOf`); every event-driven walk start
   resolves to the first free neighbour when claimed (`standNodeFor` /
   `walkTo`). Fixes the Leo/Lia stacked-on-one-spot case.
4. **Labels (8798801).** All labels on one explicit layer (`LABEL_DEPTH`)
   above the whole prop/character depth range; character labels positioned
   by a per-frame de-overlap pass (stacks push upward when characters are
   close; the overlay badge stacks with the label in the same unit).
5. **Dev mode (fa947dc).** Dev control bar + technical scene title only with
   `?dev=1` (`OfficeV1Scene.devMode()`); `__v1dev` hooks stay (invisible,
   verification scripts use them). Normal view is clean.
6. **Replay demo button (02e1337).** "Demo" card in the side panel;
   POSTs `{name: "demo-cross-module"}` to /api/replay; disables while the
   replayed run is active.

### Step 1 — overlays (383dccb)
- `frontend/src/agent-stats.ts`: pure stats from the event stream —
  firstAt (min at over agent/from/to events), elapsed ticks at 1 Hz while
  active and freezes at done/final (frozen value = last event's at minus
  firstAt), searches vs pages read (same tool-name sets the backend
  classifies by, deduped by callId), confidence of the last answer.
- Store keeps the full run history (capped 2000, cleared per question).
- Compact badge above each character (`OVERLAY_DEPTH`): `⏱ m:ss · 🔎 n · 📚 n · glyph`;
  hidden until the agent has its first event; never hides the sprite.
- `__v1dev.overlays()` exposes the counters for verification.

### Step 2 — character inspector (e437950 + id-stability fix)
- Clicking a character opens a popover (`frontend/src/inspector.ts`):
  name, role, state; CURRENT ASSIGNMENT (specialist brief until answered /
  architect question until final); UP NEXT (the scene hands over pending
  queue snapshots — real past events only, never predictions); HISTORY
  timeline (kb reads with note names, glob as "kb browse", searches, pages
  fetched with clickable URLs, delegations sent/received, answers, done,
  approvals — every entry timestamped); LAST ANSWER (full text, confidence,
  sources as links); counters. Esc / × closes; clicking another character
  switches. A waving character's pending approval is shown (approve/deny
  action stays V2b).
- Follow-up fix: sections keep their ids across re-renders (replaceWith
  swapped id-less nodes, breaking later queries).

### Step 3 — verification (scripts/verify-v2a.mjs)
- Counts expected values FROM the fixture itself (16 raw agent-tool lines ->
  8 distinct calls; sales 🔎1/📚1, procurement 🔎1/1, architect 0/0) and
  compares with `__v1dev.overlays()`: PASS. Frozen flags + confidences
  (verified / partially verified) PASS. 18 animation jobs, every one with a
  source event. library-browse fired for the glob and no shelf read did.
  All characters settled at their own desks, none within 0.3 m of each
  other. Clean view has no dev bar/title and has the Replay button;
  ?dev=1 shows the bar. Inspector timelines: sales 5 entries, architect 7
  (2 delegations sent + browse + 2 reads + write + done), all timestamped;
  Esc closes. No page errors. **PASSED** (second run — the first failed one
  check: the script expected 5 architect entries but 7 is correct; the app
  was right, the expectation was wrong).
- Screenshots: docs/v2a-overlays.png, v2a-inspector-sales.png,
  v2a-inspector-architect.png — gitignored (vendor pixels), NOT committed.

### Test / build state
- Backend: 41/41 tests pass, `tsc --noEmit` clean. Frontend: build clean.

### State at end of session
- V2a complete and committed (b0642b2, 3b3eaa8, 13115ad, 8798801, fa947dc,
  02e1337, 383dccb, e437950 + inspector-id fix + verification script +
  this entry). Backend left running on port 8787 with the built frontend
  served, so the Replay demo button can be used immediately.
- V2 remainder (library shelf note rendering via GET /api/library,
  click-to-approve on characters, kb-write note placement) and V3 stay
  untouched, as scoped.

## V2b step-1 rework session (Kubi review fixes 1-9)

### Panel
- New pure parser `frontend/src/answer-parse.ts`: length-preserving Turkish
  fold (İ/ı/I->i, Ü/ü->u, Ö/ö->o, ...), `**` and `:` optional, headings at
  line start or bolded mid-line (**KISA CEVAP:** after a sentence — seen in a
  live run), unknown headings stay in the body, no headings -> one clean
  "CEVAP" section, preamble prepended to first section. KISA CEVAP body has
  leading/trailing bold markers stripped (fixes the "**" symptom).
- `conversation.ts` now imports the parser; old SECTION_RE removed.
- `frontend/test/answer-parse.test.ts` (10 tests, `npm test` =
  `node --test test/*.test.ts`): well-formed, dotless lowercase, dotted
  Turkish, missing sections, unknown headings, no headings, mid-line bold
  heading, preamble, bold stripping, plus a structural no-text-loss check
  over every local `sessions/*.jsonl` final answer (reads live runs in
  place; nothing copied into fixtures).
- `#panel` widened 380->500px (min 420), `#conv-thread` max-height
  430->620, fitScene availW 440->560. Footer (specialist chips + time)
  visible without scrolling; verified via docs/verify-panel.png.

### Office
- Label root cause (fix #6): shelf labels were at z=1.9m and coffee at
  0.95m — inside the ~2m shelf art / machine — dark ink on dark art,
  invisible. Depth sorting was already correct (V2a). Fix: shelf labels
  z=2.25, coffee z=1.45, and all annotation labels now carry a light chip
  background (CHIP_STYLE) like character labels.
- Jade (#7): kubi-home + start moved (1.3,6.5)->(1.9,7.3) facing east;
  sprite now clearly visible south of the door (docs/verify-office.png).
- Character labels (#8): LABEL_BASE_OFFSET 118->112, snug above the chibi
  head; layoutLabels() already repositions every frame from the walker.
- Architect overlay (#9): agentStats() now counts `delegations` (delegate
  events sent by the agent); overlay shows `🤝 N` while confidence is null
  instead of "?".
- Debug hooks added during investigation (probe/relife/bumpDepth/toggleWalls/
  toggleProps/order/charInfo/poke/texts/cam) all removed again; original
  DevApi surface intact. New `scripts/verify-v2b.mjs` keeps the
  screenshot-verification pattern; `?render=canvas` diagnostic kept in
  main.ts (documented).

### Test / build state
- Backend 41/41; frontend `npm test` 10/10; `npm run build` clean.

### State at end of session
- Fixes committed; next: V2b steps 2-4 (library, approvals UI from
  inspector, replay verification).

## V2b steps 2-4 session (library, approvals, verification)

### Step 2 - library
- `backend/src/library.ts`: read-only kb/ scan (withFileTypes, symlinks
  skipped, first-2KB head for title + `reviewed:` flag, mtime as updated).
  `GET /api/library` in server.ts; missing kb/ or LIBRARY_FIXTURE=1 falls
  back to SYNTHETIC_LIBRARY (invented neutral notes, rule 7).
- `backend/test/library.test.ts`: 3 tests (scan titles/reviewed/nesting,
  missing kb -> [], fixture well-formed). Backend 44/44.
- Frontend: office-v1 `refreshLibrary()` draws book spines per domain on its
  shelf (reviewed = warm palette, unreviewed = desaturated + 9deg tilt),
  fetched on load and after every `final` event.

### Step 3 - approvals
- Inspector's pending-approval box now has Approve/Deny buttons calling the
  same `decideApproval()` as the approvals card (V2a left them as a pointer).
- CSS: button styles extended to `.insp-approval`, flex layout for the box.

### Step 4 - verification
- scripts/verify-v2b.mjs: replays demo-cross-module, asserts all six
  sections render, KISA CEVAP has no leading `*`, footer visible; screenshots
  docs/verify-office.png + verify-panel.png. Result: green.
- docs/verify-library.png shows shelf spines (real kb scan at runtime;
  repo still ships only the synthetic fixture).

### Encoding note
- office-v1.ts carried pre-existing mojibake from an older PowerShell
  rewrite; anchors had to use the exact on-disk bytes. New code added via
  the edit tool only. (The note originally quoted the broken bytes.)
- FIXED 2026-12-11: office-v1.ts repaired to clean UTF-8 (cp1252
  round-trip per non-ASCII run, verified glyph by glyph); BOMs stripped
  from 10 tracked files (backend package/tsconfig, session-log.ts,
  make-fixtures.mjs, scripts/inspect-*.mjs + extract-prompt.mjs);
  `backend/test/encoding.test.ts` added (no mojibake sequences, no BOM);
  AGENTS.md rule 10 added: never rewrite source files through PowerShell.

### Test / build state
- Backend 44/44 + tsc clean; frontend 10/10 + build clean; replay green.

## Session 2026-12-11 (encoding fix, source titles, language option)

### Step 1 — encoding (commit b7f5214)
- Root cause of the overlay mojibake (timer/separator/emoji glyphs rendered
  as cp1252 garbage): files rewritten via PowerShell with the wrong code
  page. Only office-v1.ts carried
  mojibake (97 broken runs: section marks, em dashes, middots, emoji,
  math glyphs); 10 other tracked files carried a UTF-8 BOM.
- Repair: throwaway Node script reversed the cp1252 double-encoding per
  non-ASCII run (dry-run first, glyph-checked, incl. ◐ direction glyph);
  clean runs (≈, −, §) untouched. BOMs stripped byte-wise.
- Guard: backend/test/encoding.test.ts — scans all tracked source files
  (git ls-files; excludes samples/, sessions/, docs/, lockfiles) for the
  U+00C2 / U+00C3 / U+00E2 U+20AC / U+00F0 U+0178 sequences and any BOM;
  plus a glyph check on office-v1.ts. Patterns are \u escapes so the test
  file itself never matches. AGENTS.md rule 10 added.
- Console caveat: the pwsh console misrenders clean UTF-8 as mojibake;
  verify on-disk bytes with Node, not Get-Content.

### Step 2 — source chips show page titles (commit below)
- Strata streams fetch tools as running (preview = hostname) + done
  (preview = page title). The adapter emits one tool_call on first
  sighting, so the title now arrives as a new small event `tool_title`
  {callId, title} on the done pair (once per call); the store merges it
  into the tool_call object (shared by history + thread). If the first
  sighting is already done, the tool_call carries `title` inline.
- `pageTitle()` skips bare-hostname previews. Frontend: pure helpers in
  `frontend/src/sources.ts` (label = markdown title > event title > URL);
  chips keep href + tooltip = URL.
- Backend 50/50 + tsc clean; frontend 15/15 + build clean.

### Step 3 — language option (V2c), office side
- 3a UI strings: `frontend/src/i18n.ts` — TR/EN catalogs (~90 keys),
  localStorage `ao.lang` (default TR), `t/tf/agentLabel`, change
  notifications. Toggle (TR|EN) in the panel header next to Replay demo
  (`index.html` + `.head-actions/.lang-toggle` CSS). conversation.ts,
  inspector.ts, main.ts (static strings, conn bar, approvals, run state)
  all render through it and re-render on toggle. Answer-card section
  labels come from section ids, so a Turkish answer shows English
  headings under an EN UI and vice versa. ?dev=1 diagnostics stay English.
- 3b parser: KEYS gained `id` + English fold variants (SHORT ANSWER,
  DETAILS, CROSS-MODULE IMPACT — hyphen folds to space, RECOMMENDATION,
  UNCERTAINTIES, SOURCES); canonical TR `title` kept for compatibility.
  3 new tests (EN ideal answer, plain/hyphen variants, EN w/o short).
- 3c answer language: frontend sends {text, lang}; POST /api/questions
  validates (fallback tr); `tagQuestionLang(question, lang)` (adapter,
  tested) prepends `[lang: xx]`; only the Strata ask is tagged — events,
  session log and UI keep the clean question. Replay unaffected.
- Live check on :8788 (own server; a pre-existing 8787 instance left
  running): TR default, EN toggle, persistence across reload, replay
  answer card with EN headings + title chips. Backend 51/51, frontend
  18/18, build clean.
- STOP: STRATA_WORKSPACE_ROOT\AGENTS.md diff prepared, awaiting user approval.

### Step 3b — approval + live verification (same session)
- User approved the diff and added one ROLE DETECTION line: a `[lang: ...]`
  first line is a language tag, never a specialist tag. Written to
  STRATA_WORKSPACE_ROOT\AGENTS.md and committed there as `55bd5dc` (new
  ANSWER LANGUAGE section, both heading sets, role-detection guard;
  specialists/briefs/KB stay English).
- Replaced the stale :8787 server with the current backend (user OK'd
  stopping it). Ran two live questions through the UI via a throwaway
  playwright-core script (screenshots docs/verify-lang-en.png +
  verify-lang-tr.png, not committed):
  - EN cross-module (sales order → wave/pick/pack/ship): delegated to
    2 specialists (sales + inventory-warehouse), English answer with the
    English heading set, English briefs, English KB note
    (kb/inventory-warehouse/wave-pick-pack-ship-posting-flow.md).
    Role detection was NOT confused by the `[lang: en]` tag.
  - TR (purchase requisition → PO, single domain): answered without
    delegation (single-module, expected), Turkish answer with the Turkish
    heading set, KB note in English.
- Two live-run fixes landed (`ecb72ed`): the consultant writes
  `## KISA CEVAP`-style markdown headings (parser line-start anchor now
  accepts a `#{1,6}` prefix), and Strata sometimes puts the bare URL in a
  fetch's done preview (pageTitle() now skips URL-shaped previews).
  Backend 51/51, frontend 19/19, builds clean.

## Session 9 (2026-12-11): label fix, list fix, attachments investigation

### 0.1 Name labels sat too high (commit `a70888c`)

Kubi: near the door the Jade/Leo/Otto labels looked attached to the wrong
character. Root cause measured, not guessed: a throwaway PNG-alpha-bbox probe
over all 8 character `still.png` sheets showed the 84x124 frames only paint
rows ~35..102 (feet ~102-105, head top ~35-42). With the floor origin at row
105 (`CHAR_ORIGIN_Y = 105/124`) the head top is just ~63..70 px above the
feet — but `LABEL_BASE_OFFSET` was 112 (the "sprite top ≈ feet − 105" comment
assumed the frame top was painted; it is empty). Labels floated ~45 px over
the head, and the V2a de-overlap pushed stacked labels another ~19 px per slot
near the door. Fix: offset 72 (2..9 px gap for every pack, Sam's taller head
included); initial label/overlay positions in `drawCharacters`, the
direction-test label and the transient bubble/badge offsets now all derive
from the constant. Verified: `docs/labels-door.png` (door area) +
`docs/labels-full.png` — every label directly above its own character
(screenshots gitignored). Backend 51/51, typecheck clean, frontend build
clean.

### 0.2 Markdown lists rendered as one run-in paragraph (commit `c0e9b82`)

`renderMarkdown` only recognised `- `/`* ` bullets; numbered items (`1. …`)
fell into the paragraph branch and were joined with spaces — exactly the
reported "1. ... 2. ... 3." run-in. Fix: block parsing extracted into a pure
DOM-free `parseBlocks()` (para / heading / ul / ol blocks; `1.` and `1)` both
ordered; kind change or blank line ends a list), `renderMarkdown` is now a
thin DOM mapper over the blocks. New `frontend/test/markdown.test.ts`: 9
parser cases (incl. prose containing numbers, indented items, mixed kinds) +
3 renderer cases through a minimal DOM shim (real `<ol>`/`<ul>` emitted,
inline escaping, links inside items) + 1 extractUrls regression. Frontend
32/32. Live-verified with the demo replay: the DETAY numbered list renders as
a real ordered list (`docs/lists-panel.png`, not committed).

### 1. Attachments — investigation only (no feature code)

Goal: attach PDF/DOCX/XLSX/PPTX/TXT/MD + images (D365 error screenshots) to a
question. Findings (all live-verified 2026-12-11, neutral test data only):

- **Vision: YES.** `/v1/models` reports `input_modalities: ["text","image"]`
  for qwen4-35b-a3b-ud-q6_k_xl; `native-host.json` lastLoaded `vision: "yes"`.
  A 260-byte neutral PNG (white bg + red circle) answered "red"/"Red" through
  `/v1/chat/completions` (image_url part), `/api/chat/stream` mode=chat
  (`images` data-URL field) AND mode=manual (the office's agent path — the
  architect saw it, answered, did not delegate).
- **Strata chat attachments** (source: F:\Strata\host\server\chat-uploads.mjs,
  chat-images.mjs, index.mjs): `POST /api/chat/upload` takes multipart /
  JSON dataUrl / raw bytes. Images: PNG/JPEG/WebP by magic bytes, ≤6 MB each,
  ≤4 per message (`imageIds` on the next message), swept after 24 h. Other
  files ≤12 MB, ≤10/request, saved under the chat folder's
  `.strata/attachments/`, referenced `@path`. `/api/chat/stream` also accepts
  `images:[{url,name}]` inline (validateChatImages: data URLs, ≤4, ≤6 MB);
  a vision-less native instance would answer 409 — ours has vision.
- **Agent read tool:** `read` = UTF-8 text only (textual kinds); PDF/DOCX/
  XLSX/PPTX are raw bytes to Strata (chat-files.mjs previews). Extraction must
  happen office-side. Installed (Python 3.14, no network): PyMuPDF (pymupdf;
  `fitz` alias deprecation-warns), pypdf, python-docx, python-pptx, pandas
  (xlsx read FAILS — no openpyxl), xlsxwriter (write-only), Pillow, numpy.
  Round-trip verified: DOCX ✅ PPTX ✅ PDF ✅ XLSX via stdlib zipfile +
  sharedStrings/sheet XML ✅. Not installed: openpyxl, tesseract/pytesseract,
  easyocr, onnxruntime, pandoc, LibreOffice; repo node_modules have zero
  extraction libs → extraction helper should be Python.
- **OCR:** not needed (native vision proven); Windows.Media.Ocr.OcrEngine
  works from PowerShell with en-GB/nl-NL/tr recognizers as an optional exact-
  transcription aid.
- Consultant workspace notes: `STRATA_WORKSPACE_ROOT\inbox\` does not exist and is
  NOT gitignored (prerequisite: add `inbox/` to its .gitignore); the workspace
  already has a tracked `extracted/` folder with customer deck text and a
  `guides/` folder (pdf/docx/html/md + images) — extraction is established
  practice there; dev repo stays customer-free.

Design written to **docs/attachments-design.md** (inbox storage, extraction
pipeline, size limits, excerpts-to-specialists rule, inbox-read auto-approve
proposal, customer-derived `kb/_customer/` shelf, inbox-tray event-driven
visual with Jade drop / architect pickup, attach button + drag & drop + chips
+ thumbnails UI, build order, 4 open questions). Stopped and reported; no
feature code committed.

## Session (2026-12-11): customer-data removal + fresh git history

### Scope
Remove documents and content specific to the engagements used in earlier test
runs (approved list: four customer names; only two actually appear in the
material, the other two had zero matches in both repos). Never print customer
names in commits, logs or new files.

### STRATA_WORKSPACE_ROOT — deleted
- 4 customer PPTX decks (root, untracked)
- `extracted/` (verbatim deck-text extractions, 4 files)
- `guides/` (8 guide files in docx/html/pdf/md + 243 customer-derived page
  renders + the 13 D365 UI screenshots that shipped with them)
- 3 kb notes derived from customer material:
  `kb/production/product-configurator-planning-approach.md`,
  `kb/production/doc-verification-2026-12-09.md`,
  `kb/sales/sales-agreements-discounts-billing-unit.md`
Kept: generic D365 kb notes, `agents/`, AGENTS.md, README.

### E:\Dev\agent-office — deleted
- `samples/raw-stream-1.txt`, `samples/raw-stream-1-no-delegation-kb-answer.txt`,
  `samples/capture-trace.txt` (raw captures; the trace header carried the old
  workspace id)
- `backend/test/fixtures/delegation-trimmed.ndjson`,
  `backend/test/fixtures/no-delegation-trimmed.ndjson` (trimmed customer captures)
- `backend/scripts/make-fixtures.mjs` (its only input was the raw captures)
- ALL `sessions/*.jsonl` (live-run logs may hold customer-derived details)
- `frontend/dist/` (bundled fixture content) and all `docs/*.png` screenshots
  (text-unverifiable, regenerable)

### Fixtures replaced
New synthetic, customer-free fixtures cover the same adapter behaviour:
`delegation-synthetic.ndjson` (2 delegates, placeholder-then-brief delegate
emission, child status dedupe, auto vs approval tool classification, answers
without CONFIDENCE lines, delta join) and `no-delegation-synthetic.ndjson`
(kb-only glob + read, no delegation). `adapter.test.ts` references updated;
backend tests, typecheck and frontend build green before the new history.

### Docs neutralised
`docs/phase1-findings.md` (workspace table row, probe-runs section), this
archive (old workspace names/paths, memory title, task quote), AGENTS.md rule
7 (pointer to the now-deleted audit file removed). PROGRESS.md was already
clean; a current-state entry was added.

### Git history
Both `.git` folders deleted and re-initialised with one neutral initial commit
— user explicitly approved this irreversible step for these two repos only.
This supersedes the earlier "do not rewrite the existing history" plan (Session
4 footnote): the old histories contained the customer-derived files and could
not be kept.

### Verification
Zero-hit sweep for the customer names and customer-derived detail terms over
both working trees and the new history (content + commit messages). All kept
kb notes and docs re-read and confirmed generic. `docs/customer-data-audit.md`
deleted last, after the sweep passed.
