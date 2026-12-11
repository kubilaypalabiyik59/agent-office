# Office v2 design — every animation driven by a real event

Status: design approved with review amendments (elapsed ticks, search vs
pages-read split, footprint-alignment check, real scale-fallback options,
dynamic delivery targets, Kubi); implementation starts at V0.

Ground rule for this whole document: **never animate anything that did not
actually happen in the event stream.** Every discrete animation on screen must
trace back to a specific event (we carry `event.at` on every animation job so
the debug overlay can prove it). Looping idle/walk clips are the only things
that run without a discrete event, and even those are gated by the character's
event-derived state.

## 0. Assets, licenses, and the sync script

Two packs live outside the repo, in `<packs-folder>/`:

| Pack | Author | Format |
|---|---|---|
| `36-office-desk-3d-pixel-art-kit` | Antahonist | iso 2:1 + topdown 3/4, square canvases 32/64/128, `manifest.json`, `reference/DIMENSIONS.md` |
| `OfficeCharacters_Basic_v1.0.1` | Meru Stack | iso 2:1, 84×124 px cells @1x (168×248 @2x), 8 direction rows `S, SW, W, NW, N, NE, E, SE`, clips idle/walk/waving/drinking (+ idle_holding/walk_holding for Lia & Leo only), Aseprite JSON array format, **64 px per metre** |

### License check (read both LICENSE.txt files)

- **Desk pack:** "use these sprites in unlimited personal and commercial
  projects … ship them inside a compiled game, app"; "may NOT resell,
  redistribute or give away the asset files themselves"; attribution not
  required. Our usage (a local dev/visualization tool, asset files copied to a
  gitignored folder, never committed, never shipped as assets) is **allowed**.
- **Character pack:** same shape of license (use/modify/combine allowed; no
  redistribution of the assets themselves) **but it is labelled
  "DRAFT: review before publishing"**. Our internal, non-redistributed usage
  is allowed; we must re-read and confirm the final terms before any public
  release of Agent Office. Flagged here so it is not forgotten.

Consequence: the asset files must never enter git. The sync script below
copies a small whitelist into `frontend/public/assets/vendor/`, and
`frontend/public/assets/vendor/` must be added to `.gitignore`.

### Proposed sync script (not implemented yet)

`scripts/sync-vendor-assets.mjs` — plain Node, no deps, copies only what the
office needs:

- props (from the desk pack, `isometric/png_128/…`, see §1 for why 128):
  `office_furniture/office_desk.png`, `office_furniture/office_chair.png`,
  `office_furniture/bookshelf.png`, `office_furniture/whiteboard.png`,
  `office_tech/office_monitor.png`, `break_room/coffee_machine.png`
  → `frontend/public/assets/vendor/props/<same-subpath>.png`
- characters (8 = AGENT_IDS + Kubi: architect→Clara, finance→Hugo,
  procurement→Leo, sales→Lia, inventory-warehouse→Nina, production→Otto,
  visitor→Sam, **kubi→Jade**; palette `a`):
  `characters/<Name>/a/1x/{idle,walk,waving,drinking,still}.{png,json}`
  → `frontend/public/assets/vendor/characters/<Name>/…`
- The script refuses to run if `frontend/public/assets/vendor` is not
  gitignored, prints both license notices, and is idempotent (copy only when
  source mtime is newer).

`.gitignore` addition (one line): `frontend/public/assets/vendor/`

## 1. SCALE CHECK (first)

### Measured data

Character sheets (Clara, palette a, 1x) measured with a throwaway PNG alpha
probe (deleted after measurement):

- `walk.png` canvas 672×992 = 8 frame columns × 8 direction rows of 84×124.
  Alpha bbox 624×934 ⇒ per-cell figure ≈ **36 px wide × 66 px tall**.
- `still.png` (one column, 8 rows): bbox 34×931 ⇒ figure ≈ **34×63 px**.
- At the pack's stated 64 px/m: figure ≈ **0.55 m wide, ~1.0 m tall**; the
  84×124 cell is 1.31×1.94 m of world (headroom included). Chibi proportions:
  a ~1 m figure in a 1.94 m cell.

Prop sprites (isometric, alpha bbox, measured the same way):

| item | real size (DIMENSIONS.md) | png_32 | png_64 | png_128 |
|---|---|---|---|---|
| office_desk | 1600×800, top 740 | 29×26 | 62×52 | 126×108 |
| office_chair | seat 460, base ⌀700 | 19×30 | 38×62 | 76×126 |
| bookshelf | 800×300×1800 | 12×29 | 24×61 | 46×126 |
| whiteboard | 1200×900 | 20×30 | 40×62 | 80×126 |
| office_monitor | 531×299 panel | 22×29 | 44×62 | 88×126 |
| coffee_machine | — | 23×29 | 47×61 | 97×125 |

The three buckets are exact ×2/×4 steps of the same art (29→62→126,
26→52→108), so a bucket is purely a scale choice.

### Which bucket matches 64 px/m?

Project a 1.6×0.8 m × 0.74 m box with the standard 2:1 iso convention
(world X → screen (+u, +u/2), world Y → (−u, +u/2), world Z up → (0, −v)):

- bbox width = u·(w + d) = 2.4u
- bbox height = u·(w + d)/2 + v·h = 1.2u + 0.74v

Solving per bucket against the measured desk bbox:

| bucket | u (px/m, horizontal) | v (px/m, vertical) |
|---|---|---|
| png_32 | ≈12 | ≈15 |
| png_64 | ≈26 | ≈28 |
| png_128 | ≈52 | ≈61 |

Cross-check with the bookshelf (1.8 m tall): at u≈52/v≈61 the projected height
is ≈1.8·61 + 0.55·52 ≈ 138 px, clipped by the 128 canvas to the measured
126 — consistent. At the 64 bucket the same bookshelf would render ~70 px,
i.e. half scale.

**Result: only the 128 bucket sits in the character's 64 px/m
neighbourhood** (52–61 px/m vs 64). The 64 and 32 buckets are exactly half and
quarter scale and would render every prop half/quarter size next to the
characters. **Use `isometric/png_128` at native 1x.** (The 64 bucket at 2x is
pixel-identical; loading 128 keeps memory lower. Character 1x sheets + 128
props, presented through a ×2 nearest-neighbour camera zoom for crispness —
relative scale is pack-determined either way.)

Residual uncertainty is the per-item "fit to canvas" of the prop renderer
(bookshelf width solves to u≈42 vs desk u≈52), so the numbers above are a
band, not a proof. That is exactly what V0 is for.

### V0 test scene (build before anything else)

A throwaway Phaser scene `ScaleTestScene`:

1. Draw a 2:1 iso floor grid: 1 m tile = 104×52 px diamond at the final
   52 px/m scale (see §6 and the Resolution below for the projection),
   checkerboard of two flat colours, ~10×10 tiles.
2. Place one `office_desk` (128 bucket) with its floor contact at grid origin
   and one `bookshelf` (128 bucket) two tiles away.
3. Place one character (Clara/a) and walk it along one grid line past the desk
   and the bookshelf (walk clip, correct direction row for the heading).
4. Overlay measurement ticks: 0.25/0.5/0.75/1.0 m from the floor line, and the
   character's own height.
5. **Footprint alignment check:** draw, in a contrasting colour, the diamond
   the desk's 1.6×0.8 m footprint *should* cover at the 64 px/m floor scale,
   beside the diamond implied by the sprite's own projected size
   (≈2.4·52 px wide). Record pass/fail: does the sprite's footprint land on
   the grid diamond it is supposed to cover?

Pass criteria (from the math above, to be confirmed by eye; heights below use
the final 52 px/m floor):

- desk top (0.74 m ≈ 38 px at 52 px/m) lands between the character's waist and
  chest (figure ≈ 66 px);
- a `bookshelf` next to it reads ≈2.4× the desk-top height (1.8 m vs 0.74 m);
- the character's feet sit on the tile the desk's footprint covers, i.e. the
  desk is not dwarfing or swallowing the figure;
- no fractional scaling anywhere (pixelArt: true, nearest filter);
- the desk's footprint diamond aligns with the floor grid (check 5 above).

**If V0 fails the eye test**, tuning a "character world height constant" in
our code is NOT a fix — it changes bookkeeping, not rendered pixels. The real
options, in order:

1. **Move the floor to the props' scale.** The prop art implies u≈52 px/m; an
   integer floor at U=52 (tile diamond 104×52 px) aligns grid and props exactly
   with zero fractional scaling. Cost: the room measures in "prop metres" and
   the character keeps its native 64 px/m figure, reading ~1.23× larger
   relative to the room — acceptable chibi stylisation, documented in code.
2. **Accept the mismatch.** At U=64 the props read ~20 % small (furniture that
   looks slightly shrunk inside its tile). Only acceptable if V0's eye test
   says so; it probably will not.
3. **Regenerate or commission props at exactly 64 px/m** (nearest-integer
   steps from this pack cannot land on 64: 32→≈12, 64→≈26, 128→≈52 px/m).
   Out of scope for V0–V3; last resort.

Never scale sprites fractionally in any of these options.

### Resolution (V0 eye test, adopted)

**Option 1 is adopted.** Final projection constants (also §6):

- `U = 52` px per metre along an iso axis, `V = 52` px per metre vertical —
  integer, no fractional scaling anywhere;
- 1 m floor tile = **104×52 px** diamond; 1 m vertical edge = 52 px;
- props load at native 1× from `isometric/png_128` (their own implied scale);
- characters load at native 1× (84×124 cells, stated 64 px/m) and are **not
  rescaled**: they read ≈64/52 ≈ 1.23× larger relative to the room. This is
  accepted chibi stylisation (a ~1 m figure in a 1.94 m cell, §1 measured
  data), documented here and in `frontend/src/scale-test.ts`.

V0 eye-test results at U=V=52 (screenshot kept locally, never committed —
it contains vendor sprite pixels):

- desk and bookshelf footprints align with the floor grid: the expected
  1.6×0.8 m footprint diamond drawn at 52 px/m lands on the grid with its
  edges parallel to the tile lines, and the desk sprite's front leg tip sits
  within 1 px of the diamond's near corner (measured on the re-shot scene);
- the desk top (0.74 m ≈ 38 px) lands between the character's waist and chest
  on the 66 px figure;
- the character's feet sit on the floor tile in front of the desk, clear of
  the desk footprint (walk-cycle bob of a few px included; no float, no
  overlap).

## 2. Event → animation mapping

Event vocabulary is `backend/src/events.ts` (OfficeEvent). Tool-name sets come
from `backend/src/approvals.ts` (`FILE_READ_TOOLS`, `FILE_WRITE_TOOLS`,
`WEB_SEARCH_TOOLS`, `MS_LEARN_TOOLS`). "Missing field" notes say exactly which
schema/adapter change is proposed.

| # | real event | fields used | office animation | missing / proposed change |
|---|---|---|---|---|
| 1 | question submitted | `question` — **not in OfficeEvent today.** server.ts:97 already writes `{type:"question", text, sessionId, at}` to the session JSONL, but never broadcasts it and the union type lacks it. | Kubi (the user's character, Jade) walks from the kubi-home waypoint to the whiteboard, posts the card there (waving once, facing the board), and walks back home; **then** the architect walks to the whiteboard and reads the card (idle clip, row N) | Add `{type:"question"; text:string; at:number}` to `OfficeEvent`; broadcast it in `createRun()` (replace the bare `status waiting` broadcast at server.ts:98, keep the log write). Frontend replay already gets it from JSONL once typed. |
| 2 | kb read / glob | `tool_call{agent, tool, summary, approval, at}` with `tool ∈ FILE_READ_TOOLS`. Path is currently only inside `summary` ("verb - target") or the args-JSON fallback — not structured. | character walks to the bookshelf waypoint; the note for that domain **glows** on its shelf while the read runs (glow until the next tool_call or 2 s) | Add `path?: string` (workspace-relative, resolved with `resolveToolPath`) and `kind?: "read"\|"write"\|"web"\|"learn"\|"shell"\|"other"` to `tool_call`, computed in `handleTool` with the same helpers approvals.ts already exports. Domain shelf = first path segment under `kb/`. |
| 3 | Learn MCP / web search | `tool_call{agent, tool, at}` with `tool ∈ MS_LEARN_TOOLS ∪ WEB_SEARCH_TOOLS` | character walks to its desk-monitor waypoint and works there (idle clip facing the monitor; **no sit/type clip exists in the pack** — limitation accepted); a monitor glow toggles; source counter (§3) increments | none — `tool` + `at` suffice. |
| 4 | delegate | `delegate{from, to, summary, at}`; `summary` is currently only the child's display name (adapter line 509) | architect walks to the `to` specialist's desk waypoint; speech bubble shows the brief while the walk plays | Add `brief?: string` to `delegate` (child task description / spawn args, truncated ~120 chars at emit time). Keep `summary` = name for compatibility. |
| 5 | answer | `answer{from, to, summary, confidence, full, at}` | specialist walks from its desk to the architect's **current** position (the architect may be at the coffee machine or mid-walk; see §6 "dynamic targets"); on arrival a confidence badge (§3) pops over the pair | none. |
| 6 | kb write | `tool_call` with `tool ∈ FILE_WRITE_TOOLS` and resolved `path` inside `kb/` (policy guarantees `approval:"auto"` for these) | architect walks to the bookshelf, plays a short "place note" beat (reuse waving once, facing the shelf), a new note sprite appears on the domain shelf | needs the same `path`/`kind` addition as #2. |
| 7 | final | `final{text, at}` | the whiteboard card gets a green "answered" stamp; architect returns to desk (walk + idle) | none. |
| 8 | approval_request / approval_resolved | `approval_request{id, agent, tool, summary, at}`; `approval_resolved{id, decision, forwarded, at}` | the awaiting character raises a hand (waving clip looped) until resolved; click on the character (or the approval list) → `POST /api/approvals/:id` | none. |
| 9 | state changes | `status{agent, state, at}`, `state ∈ idle/thinking/researching/waiting/done` | governs looped clips and posture: researching→at monitor, waiting→**drinking only for the architect, only while this state is active and the character is not walking**, done→idle at desk | none. |

Drinking rule, precisely: play `drinking` iff `status.state === "waiting"` for
that character (architect: stream phases `starting|waiting|preparing`; children:
`queued`) **and** the animation queue has no walk job pending. The moment a
`thinking`/`researching` status or any tool_call arrives, the clip is dropped.
A status event is the only trigger; no timer may start drinking on its own.

Kubi, precisely: Kubi is the user's on-screen character (pack character Jade,
one of the five the agents do not use). Kubi's only scripted beat is the
question beat: on `question`, Kubi walks kubi-home → whiteboard, plays the post
beat, walks back home; only then does the architect's read-walk start (the
animation queue serialises the two walks so they can never overlap). Kubi has
no approval role and never drinks.

## 3. Per-character overlay

Three values, all computed purely from the event stream:

- **Elapsed** — `firstAt(agent) = min(at)` over events where the agent is
  `agent` (as `agent`, `from`, or `to`; a `delegate` to the specialist counts
  as its first event). While the agent is active the displayed value is
  `now − firstAt` and **ticks continuously** (a 1 Hz render tick, not an
  event). It freezes only when that agent reaches a `done` status or the run
  ends (`final`); the frozen value is the last event's `at` at freeze time
  minus `firstAt`. There are no other freeze rules.
- **Searches vs pages read** — two counters per agent from `tool_call` events:
  *searches* = search-shaped tools (`WEB_SEARCH_TOOLS` plus
  `microsoft_docs_search`, `microsoft_code_sample_search`); *pages read* =
  fetch-shaped tools (`microsoft_docs_fetch`, plus any web-fetch tool such as
  `web_fetch`/`fetch_url` once Strata surfaces one). Only **pages read** count
  as "sources"; the overlay shows "🔎 n searches · 📚 n sources". kb reads are
  *not* sources; they show as note glows instead. Before the `kind` field
  exists the frontend classifies by `tool` name against the same two sets.
- **Confidence badge** — `badge(agent) = confidence` of the **last `answer`
  event with `from === agent`**; `"unknown"` (grey badge) before any answer
  arrives and if the run ends without one. Values render as:
  verified = green check, partially verified = amber half-check,
  not verified = red x, unknown = grey "?". The badge travels with the
  character and is re-shown on the answer-delivery walk (#5).

Debug aid (V3): a toggleable list mapping each on-screen animation to its
source `event.at`, so the ground rule is auditable.

## 4. Library (the bookshelf wall)

Five shelves, one per specialist domain = `AGENT_IDS` minus architect/visitor:
`finance, procurement, sales, inventory-warehouse, production`. (Note: `kb/`
today has folders for procurement, sales, production, inventory-warehouse —
**the finance shelf starts empty**; that is correct, not a bug.)

Backend, read-only scan of `STRATA_WORKSPACE_ROOT\kb`:

- recursive `*.md` under `kb/<domain>/` only (skip `kb/README.md`,
  `kb/_template.md`);
- per note: `id` = path relative to kb (e.g. `procurement/p2p.md`), `title` =
  first `# ` line, `reviewed` = parsed from the bullet
  `- **Reviewed:** yes|no` (case-insensitive; missing ⇒ `false`), `updated` =
  file mtime;
- rescan per request (a dozen small files; no watcher needed in V2);
- **read-only**: the endpoint never writes, and the scan uses `fs.promises`
  with `withFileTypes` — no symlinks followed out of kb (same hardening idea
  as approvals.ts).

Proposed endpoint:

```
GET /api/library
→ { "domains": [ { "id": "procurement",
                   "notes": [ { "id": "procurement/procure-to-pay-…",
                                "title": "Procure-to-Pay: …",
                                "reviewed": false,
                                "updated": "2026-12-09T…Z" } ] }, … ] }
```

Frontend: one shelf per domain on the bookshelf prop; each note is a small
sprite/book spine. `reviewed:false` notes render desaturated with a tilted
spine and an "unreviewed" tag; `reviewed:true` notes get a full-colour spine
and a small check. The read-glow (#2) and new-note placement (#6) target these
sprites, so shelf contents are keyed by note `id`.

## 5. Animation queue

Per character, a FIFO queue of jobs `{ kind, payload, eventAt, enqueuedAt }`:

- every event from §2 enqueues exactly one job (walk-to, glow, bubble, badge,
  stamp, wave-on/off). Jobs that are superseded (a newer walk replaces an
  older walk) collapse in place; jobs for states that already ended are
  dropped at dequeue time.
- **Speed-up:** `rate = clamp(1 + 0.25 · (queueDepth − 1), 1, 2.5)` applied to
  clip playback and walk speed together, so a burst of events plays in order
  but visibly faster; queue depth is shown nowhere (no fake UI).
- **Long research gaps:** if the queue is empty and the character's state has
  been `researching` for > 20 s with no tool_call, the character returns to its
  desk and idles (a *state-driven* idle, not a fake event). If the state is
  `waiting`, the architect may go to the coffee machine and play `drinking`
  (§2 rule 9); specialists stay at their desks.
- Ground-rule audit: each job keeps `eventAt`; the V3 debug overlay lists jobs
  whose `eventAt` is missing — there must be none except looped idles.

## 6. Isometric movement

Projection (matches §1 Resolution): world metres `(x, y)` → screen px

```
sx = (x − y) · U          U = 52 px per metre along an iso axis
sy = (x + y) · U/2 − z · V    V = 52 px per metre vertical
```

so a 1 m tile is a 104×52 px diamond and a 1 m vertical edge is 52 px.
U=V=52 is the props' own integer scale (§1): grid and 128-bucket props align
with zero fractional scaling. Characters stay native 64 px/m art and are not
rescaled (chibi stylisation, §1 Resolution).

- **Depth sorting:** render list sorted by `sy` (then by z, then insertion
  order). Props and characters share one list; Phaser `depth = round(sy)`.
  This gives correct occlusion (character behind desk, in front of whiteboard)
  without per-object hacks.
- **8 directions:** the sheet rows are, clockwise from camera-facing:
  `S, SW, W, NW, N, NE, E, SE` (character.json `rows`). Take the movement
  vector in **world** space, `angle = atan2(dy, dx)`, snap to the nearest of
  the 8 world headings (45° sectors), then map heading → row via a constant
  table. The world-axis → screen-axis alignment (which world heading looks
  like "S" on screen) is calibrated once in V0 by walking +x/+y and recording
  which row appears; the table is then fixed in code.
- **Waypoint graph, no pathfinding:** a fixed node list in code —
  `whiteboard, bookshelf, coffee, door, kubi-home, corridor-junctions,
  desk-<agent> ×6` — with a hand-written edge list (adjacency in the room
  layout). Walking = lerp along the edge at `speed · rate` px/s with the walk
  clip and the row from the edge's heading; turning at corners picks the new
  row. ~80 lines, deterministic, and every leg of every walk in §2 is a path
  through it.
- **Dynamic targets (delivery walks):** `walkTo` accepts a node id **or** a
  live character. For a live target the walker paths to the target's *current*
  node (an answer delivery targets the architect wherever he stands — desk,
  coffee machine, or whiteboard), recomputing the remaining path at each
  waypoint arrival; if the target is mid-edge, the walker heads to that edge's
  far node and waits there. No leader-following: positions are only ever
  sampled at nodes, so every delivery walk terminates.
- **Map authoring: recommend code, not Tiled, for V1.** The packs ship **no
  floor or wall tiles**, so a Tiled map would still need our iso floor grid
  drawn in code plus a Tiled toolchain and JSON pipeline for zero V1 gain; the
  room is one screen wide and the waypoint graph is tiny. Code it as a
  `MAP` constant (room bounds + waypoint nodes + edges + prop placements in
  world metres). Revisit Tiled in V3 only if the office grows beyond one room.
- **Floor grid in code for V1:** ~30 lines of `Phaser.GameObjects.Graphics`
  drawing the 104×52 diamonds (two alternating flat tones + a subtle edge
  line), generated once at scene start. No tile assets.

## 7. Phased plan

| phase | scope | size |
|---|---|---|
| **V0** scale test | `ScaleTestScene`: floor grid, desk + bookshelf (128), one character walking past them, measurement ticks, footprint-alignment overlay; delete-or-keep decision after eyes-on check. Sync script + `.gitignore` line land here. | ~0.5–1 day, ~200–300 LOC |
| **V1** movement + whiteboard + delegation walks | sprite characters (8 incl. Kubi), waypoint movement + depth sort + direction rows, Kubi question beat + whiteboard card (question event + answered stamp), delegate/answer/kb walks (dynamic delivery targets) and bookshelf glow; backend: `question` broadcast, `tool_call.path/kind`, `delegate.brief` + tests; replace circle characters in `office.ts`. | ~2–3 days, ~500–700 LOC incl. tests |
| **V2** overlays + library | elapsed/sources/confidence overlays (§3), `GET /api/library` + shelf rendering with reviewed/unreviewed styling, approval wave + click-to-approve on characters, kb-write note placement. | ~2 days, ~350–500 LOC |
| **V3** polish | queue speed-up tuning (§5), research-gap idle + architect coffee/drinking, debug event→animation overlay, hi-dpi ×2 camera pass, PROGRESS.md write-up. | ~1–2 days, ~200–300 LOC |

Ordering is deliberate: V0 proves the two packs share one scale before a single
line of office code depends on it; the schema additions in V1 are small,
additive, and testable against the existing 25-test suite.