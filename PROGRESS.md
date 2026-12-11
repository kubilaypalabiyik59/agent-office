# PROGRESS

Detailed per-session history lives in `docs/progress-archive.md`.
Keep this file concise: current state, key decisions, known issues, next step.
Append detailed history to the archive instead (AGENTS.md rule 9).

## Current state (2026-12-11, public-release prep)

- Repo prepared for a PUBLIC GitHub release: no customer names/content, no
  secrets, no personal machine paths or workspace ids in tracked content
  (docs swept to neutral placeholders; `.env`/`sessions/`/`frontend/dist/`/
  vendor assets/`docs/*.png` gitignored and untracked).
- Config via env vars only: `STRATA_HOST`, `STRATA_WORKSPACE`,
  `STRATA_WORKSPACE_ROOT`, `PORT`, `LIBRARY_FIXTURE`, `OFFICE_DESK_PACK`,
  `OFFICE_CHAR_PACK`, `CHROME_EXE`, `STRATA_CHAT_FILE` (see `.env.example`).
  No default workspace id (live runs require `STRATA_WORKSPACE`); default
  workspace root is the in-repo `workspace-template/`; `/api/library`
  defaults to the synthetic fixture and scans a real kb/ only when
  `STRATA_WORKSPACE_ROOT` is explicitly set. Fixed `.env` load order in
  server.ts (was read after env-dependent constants).
- Added: `workspace-template/` (sanitized consultant setup: AGENTS.md,
  agents/specialists/*.md, kb/README.md, kb/_template.md — "the user"
  wording, no kb notes), `README.md`, `LICENSE` (MIT + third-party asset
  note), `.env.example`.
- Author/committer email of all commits set to the user's GitHub no-reply
  address (history rewrite approved for this repo only); local user.email
  set accordingly.

## Earlier (2026-12-11, customer-data removal + fresh git history)

- Removed all customer-specific material from both repos per the approved
  plan: consultant workspace decks, extractions, guides (incl. page renders)
  and derived kb notes; repo raw captures, trimmed fixtures, ALL session
  logs, `frontend/dist` and all `docs/*.png` screenshots.
- Test fixtures replaced with synthetic, neutral ones covering the same
  adapter behaviour; backend tests, typecheck and frontend build green.
- Docs neutralised (phase1-findings, progress-archive, AGENTS.md rule 7);
  no customer names remain in the working trees.
- Both repos re-initialised with a single neutral initial commit (user
  explicitly approved; the old histories contained customer-derived files).
- Verified with a zero-hit name/detail sweep over trees + new history;
  kept kb notes and docs reviewed as generic; audit file deleted afterwards.
  Details: docs/progress-archive.md.

## Earlier (2026-12-11, attachments investigation + two UI fixes)

- **Label fix** (`a70888c`): character name labels sat ~45 px over the chibi
  head (frames only paint rows ~35..102 of 124; floor origin row 105), and the
  door de-overlap stacked them 100+ px up — reading as attached to the wrong
  character. `LABEL_BASE_OFFSET` 112 → 72; initial label/overlay, dir-test
  label and bubble/badge offsets all derive from the constant. Verified with a
  door-area screenshot (docs/labels-door.png, not committed).
- **List fix** (`c0e9b82`): numbered items fell through to the paragraph
  branch and ran together ("1. … 2. …"). markdown.ts block parsing extracted
  into pure `parseBlocks()` (para/heading/ul/ol); `renderMarkdown` is a thin
  DOM mapper. New `frontend/test/markdown.test.ts` (parser + renderer via a
  DOM shim). Frontend 32/32 tests, backend 51/51, builds clean.
- **Attachments**: investigation only, no feature code. Model IS vision-
  capable (input_modalities text+image; red-circle test image answered
  correctly via /v1, /api/chat/stream chat-mode AND agent mode). Strata chat
  API takes images (PNG/JPEG/WebP ≤6 MB, ≤4/msg) and files (≤12 MB, ≤10) via
  /api/chat/upload or an inline `images` field. Agent `read` parses text only
  — PDF/DOCX/XLSX/PPTX need local extraction (Python has pymupdf/python-docx/
  python-pptx; XLSX via stdlib zip+XML, no openpyxl). OCR optional (native
  vision works; Windows.Media.Ocr en/nl/tr present). Full design + evidence in
  **docs/attachments-design.md** (inbox at STRATA_WORKSPACE_ROOT\inbox\<run>,
  extraction, excerpts to specialists, approval, customer-derived KB shelf,
  inbox-tray visual, attach UI). Stopped for review — no code written.

## Earlier (2026-12-11, V2c language option complete)

- Encoding fix: office-v1.ts mojibake repaired to clean UTF-8, BOMs
  stripped from 10 files, `backend/test/encoding.test.ts` added, AGENTS.md
  rule 10 (never rewrite source via PowerShell). Details: progress-archive.
- Source chips (V2c): chips show the page title (markdown label, else the
  fetch event's title via new `tool_title` event merged by callId in the
  store); URL stays the link + tooltip. Pure logic in
  `frontend/src/sources.ts` (5 tests), adapter + 3 tests, `pageTitle`
  skips hostname-only previews.
- Language option (V2c) COMPLETE: TR/EN toggle in the panel header
  (`frontend/src/i18n.ts`, localStorage `ao.lang`, default TR); parser
  recognises both heading sets (incl. `##`-prefixed headings); backend
  sends `[lang: xx]` with the question. Consultant workspace updated
  (STRATA_WORKSPACE_ROOT `55bd5dc`): architect replies in the tagged language
  (Turkish default) with the matching heading set; `[lang:]` is never a
  specialist tag; briefs/KB stay English. Live-verified both directions
  (docs/verify-lang-en.png / verify-lang-tr.png, not committed): EN
  cross-module question delegated to 2 specialists, English answer +
  English headings; TR question answered in Turkish with TR headings;
  KB notes and briefs English in both. Live-run fixes landed `ecb72ed`
  (markdown heading prefix; URL previews are not titles). ?dev=1
  diagnostics text stays English. Backend currently runs on :8787.

## Earlier state (2026-12-10, V2b complete)

- V0 (scale), V1 (movement/whiteboard/delegation), V1a/b/c (schema, layout,
  event wiring) and V2a (fixes, overlays, character inspector) are complete
  and committed. Backend 41/41 tests, typecheck clean; frontend build clean.
- v1 is the default scene (`?scene=legacy` circle scene, `?scene=v0` scale
  test); `?dev=1` shows the dev bar. Side panel is now the V2b conversation
  panel: chat thread (question bubbles + answer cards), Timeline tab,
  Enter-to-send input, approvals card, Replay demo button.
- Synthetic replay fixture: `fixtures/replay/demo-cross-module.jsonl` (repo
  root; cross-module sales+procurement question, 8 distinct tool calls,
  2 delegates, structured KISA CEVAP answer, no customer data). Replay via
  `POST /api/replay {"name":"demo-cross-module"}` or the panel button.
- Verification scripts (playwright-core, `npm i --no-save playwright-core`
  first): `scripts/verify-v1c.mjs`, `scripts/verify-v2a.mjs`. Screenshots go
  to `docs/*.png` (gitignored — vendor sprite pixels; never commit).
- Backend run: `cd backend && node src/server.ts` (port 8787, serves built
  frontend from `frontend/dist`).

## V2b scope (this session)

0. PROGRESS.md split into short current-state file + `docs/progress-archive.md`.
1. Conversation panel redesign: chat thread (Kubi bubbles + architect answer
   cards with rendered markdown, collapsible sections, source chips,
   specialist footer), Timeline tab, Enter-to-send input. Mockup in the real
   UI with replay data → screenshot → STOP for approval before finishing.
2. Library (design §4): `GET /api/library` scanning `STRATA_WORKSPACE_ROOT\kb`
   read-only; shelf note sprites, reviewed/unreviewed styling, read-glow and
   kb-write placement; synthetic-fixture switch for public demos.
3. Approvals: approve/deny from the waving character's inspector via the
   existing approvals endpoint; clear error if forwarding to Strata fails.
4. Verify with the replay, one screenshot per feature (not committed).

## Key decisions (durable)

- Strata workspace `<workspace-id>` → `STRATA_WORKSPACE_ROOT`; never `<old-workspace-id>`/Drive.
- Architect persona is injected deterministically via workspace AGENTS.md;
  memory retrieval is not the fix basis.
- Ground rule: never animate anything not in the event stream; every job
  carries `eventAt`.
- Scale: U = V = 52 px/m; props native 1x png_128; characters native 1x
  (chibi, ~1.23x). No fractional scaling.
- Approval policy is now "never" (set by the user, Strata side); the
  office-side gate (`backend/src/approvals.ts`) still emits
  approval_request events, and decisions are recorded for the UI even when
  Strata has nothing pending to forward. kb/ and agents/ READS are
  auto-approved.
- Customer data: never in repo; synthetic fixtures only for anything public
  (library demo data must come from a fixture, never the real kb).

## Known issues

- Strata streams tool calls as running+done pairs; frontend dedupes by
  `callId` defensively (schema fix already landed in V2a step 0.1).
- 35B architect sometimes answers single-domain questions without delegating
  (known behavior, server.ts replay comment).
- Vendor character pack license is labelled DRAFT — re-check before any
  public release.
- Backend `pollPending()` lacks call arguments, so kb/ write calls can't be
  auto-resolved there (awaiting Kubi's decision; not in V2b scope).

## Known issues (V2c live runs)

- The architect sometimes writes reasoning before the first heading; the
  parser prepends it to the first section, so SHORT ANSWER/KISA CEVAP can
  start with that preamble (cosmetic; no text loss by design).
- Strata fetch previews are sometimes the bare URL instead of a title, so
  chips fall back to URLs (guarded since `ecb72ed`; real titles still win).

## Next step

V3 (drinking, circle scene, polish) per design.

---
Root cause of the "labels hidden behind props": the shelf/coffee labels sat
at z=1.9m/0.95m — INSIDE the ~2m shelf art — so dark ink rendered on dark
books (invisible), while depth sorting was already correct. V2a had fixed
the ordering; the remaining bug was placement + contrast.

Session 8 log: step 0 done — PROGRESS.md split (history moved to
docs/progress-archive.md unchanged), AGENTS.md rule 9 added, rule 4
reworded to point at it. Committed separately.