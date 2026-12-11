// V1 office scene (docs/office-v2-design.md §6): the office as the MAP
// constant in frontend/src/map.ts, rendered at the adopted 52 px/m iso scale
// with depth sorting. V1c: real events drive the animations — every OfficeEvent
// becomes per-character animation-queue jobs (§5) that carry the source
// event's type and "at"; nothing is ever animated that did not happen in the
// event stream (ground rule; audit via the console log / __v1dev.jobLog()).
// The dev bar (character -> node "Walk", burst, reset, 8-direction test,
// occlusion test) exists only in this scene so movement can be tested
// without events; window.__v1dev exposes the same controls plus live state
// for the verification scripts.

import Phaser from "phaser";
import {
  CHARACTERS,
  CONTENT,
  CORRIDOR,
  DOOR,
  NODES,
  PROPS,
  PROP_BUCKETS,
  ROOM,
  SHELF_LABELS,
  WALL_H,
  type MapChar,
  type PropKind,
} from "./map.ts";
import { CHAR_ORIGIN_Y, iso, rowForHeading } from "./iso.ts";
import { Walker, WALK_SPEED, neighborsOf } from "./walker.ts";
import { AnimQueue, type AnimJob } from "./anim.ts";
import { store } from "./store.ts";
import { agentStats, formatElapsed } from "./agent-stats.ts";
import { setUpNextProvider } from "./inspector.ts";
import type { Confidence, OfficeEvent } from "./types.ts";

const WALK_FRAMES = 8;

// Light, warm real-office palette (Kubi review: the dark navy walls/floor
// read as a warehouse). Light beige walls, light wood floor, subtle grid;
// all labels use dark warm ink so they stay readable on the light surfaces.
const PAL = {
  pageBg: "#efe7d8", // canvas background (shows around the room)
  wallN: 0xefe6d4, // off-white / light beige walls
  wallEdge: 0xd8cbb2,
  wallCorridor: 0xe4d8c2,
  floorA: 0xd9be93, // light wood, alternating plank tones
  floorB: 0xd2b488,
  floorLine: 0xc3a377, // subtle grid
  corridor: 0xcbbfa8, // light grey-beige carpet
  corridorLine: 0xb9ac93,
  door: 0x8a6b47,
  nodeDot: 0x9a7b52,
  inkLabel: "#5c4a33", // shelf / whiteboard / coffee / door annotations
  inkChar: "#3a2f22", // character name labels
  charLabelBg: "rgba(250,246,238,0.8)",
} as const;

// V2a: every annotation/character label renders on ONE layer above the whole
// prop + character depth range (depth = round(sy), roughly 0..600), so no
// label is ever hidden behind a sprite. Transient overlays (bubble, badge)
// sit one step higher (10001).
const LABEL_DEPTH = 10000;

/** Warm spine colours for reviewed library notes (V2b step 2). */
const REVIEWED_SPINE = [0x8a5a33, 0x6d7f45, 0x7a4a5a, 0x4a6a8a];

interface LibraryDomain {
  id: string;
  notes: Array<{ id: string; title: string; reviewed: boolean; updated: string }>;
}

/** Light chip behind annotation labels (V2b #6): guarantees readability on
 *  wall, on dark prop art, or on the page background. */
const CHIP_STYLE = {
  fontFamily: "monospace",
  fontSize: "12px",
  color: PAL.inkChar,
  backgroundColor: PAL.charLabelBg,
  padding: { x: 3, y: 1 },
};
// V2a overlay badges sit one step above labels (transient bubbles/badges use
// 10001; the overlay stays topmost so the stats are never covered).
const OVERLAY_DEPTH = 10002;

// Home waypoint node per character id.
const HOME_NODE: Record<string, string> = {
  architect: "desk-architect",
  finance: "desk-finance",
  procurement: "desk-procurement",
  sales: "desk-sales",
  "inventory-warehouse": "desk-inventory-warehouse",
  production: "desk-production",
  visitor: "corridor",
  kubi: "kubi-home",
};

/** Running queue job: which job, sub-phase within it, seconds in phase. */
interface JobState {
  job: AnimJob;
  /** Current sub-phase (kind-specific). */
  phase: number;
  /** Seconds elapsed in the current phase. */
  t: number;
  /** True once the current phase has begun. */
  started: boolean;
}

interface CharView {
  def: MapChar;
  sprite: Phaser.GameObjects.Sprite;
  label: Phaser.GameObjects.Text;
  /** V2a (design §3): compact stats badge above the label (elapsed ·
   *  searches · pages · confidence). Hidden until the agent has events. */
  overlay: Phaser.GameObjects.Text;
  walker: Walker;
  /** Per-character FIFO animation queue (design §5). */
  queue: AnimQueue;
  /** The job currently running (dequeued, owned until it completes). */
  active: JobState | null;
  /** Accumulated clip time, scaled by the queue rate (design §5 speed-up). */
  animT: number;
  /** Facing override while a non-walk job runs (e.g. face the whiteboard). */
  faceOverride: { x: number; y: number } | null;
  /** Looping clip override ("wave" for the approval beat). */
  clipOverride: "wave" | null;
}

/** Ground-rule audit record: every animation job with its source event. */
export interface JobLogEntry {
  char: string;
  kind: string;
  eventType: string;
  eventAt: number;
}

// Dev-state snapshot for the verification scripts (window.__v1dev.state()).
interface CharState {
  id: string;
  x: number;
  y: number;
  walking: boolean;
  row: number;
}

const PACKS = [...new Set(CHARACTERS.map((c) => c.pack))];

// Vendor file per prop kind; the bucket comes from PROP_BUCKETS (map.ts).
const PROP_FILE: Record<PropKind, string> = {
  desk: "office_furniture/office_desk.png",
  chair: "office_furniture/office_chair.png",
  bookshelf: "office_furniture/bookshelf.png",
  whiteboard: "office_furniture/whiteboard.png",
  monitor: "office_tech/office_monitor.png",
  coffee: "break_room/coffee_machine.png",
};

// Floor-contact origin per kind: measured alpha-bbox bottom row / canvas
// height (throwaway PNG probe, scripts/tmp-bbox.mjs).
const PROP_ORIGIN: Record<PropKind, number> = {
  desk: 117 / 128,
  bookshelf: 126 / 128,
  chair: 62 / 64,
  whiteboard: 126 / 128,
  monitor: 29 / 32,
  coffee: 62 / 64,
};

// -- event-wiring helpers (design §2, V1 scope) ----------------------------------

/** The five bookshelf domains (design §4). A kb/ path animates only when its
 *  first segment is one of these — anything else (e.g. a kb glob) did not
 *  happen at a specific shelf, so it animates nothing (ground rule). */
const SHELF_DOMAINS = new Set(SHELF_LABELS.map(([domain]) => domain));

/** Domain of a workspace-relative kb path ("kb/sales/x.md" -> "sales"),
 *  null when the path has no single domain (glob patterns, other roots). */
function domainOfKbPath(path: string): string | null {
  const m = /^kb\/([^/]+)\//.exec(path);
  return m !== null && SHELF_DOMAINS.has(m[1]) ? m[1] : null;
}

/** Agents with a desk station in the office (the six work positions). */
const DESK_AGENTS = new Set([
  "architect",
  "finance",
  "procurement",
  "sales",
  "inventory-warehouse",
  "production",
]);

/** Confidence badge colours + glyphs (design §3; overlays themselves are V2,
 *  the badge pop on answer delivery is V1 per Kubi's V1 scope). */
const BADGE: Record<Confidence, { color: number; glyph: string }> = {
  verified: { color: 0x34c77b, glyph: "✓" },
  "partially verified": { color: 0xf7a54f, glyph: "◐" },
  "not verified": { color: 0xe75f8f, glyph: "✕" },
  unknown: { color: 0x9aa3ad, glyph: "?" },
};

export class OfficeV1Scene extends Phaser.Scene {
  constructor() {
    super("v1");
  }

  /** V2a: true only with ?dev=1 — dev bar + technical title are hidden
   *  otherwise so the normal view stays clean. */
  static devMode(): boolean {
    return new URLSearchParams(window.location.search).get("dev") === "1";
  }

  preload(): void {
    for (const kind of Object.keys(PROP_FILE) as PropKind[]) {
      this.load.image(
        `p-${kind}`,
        `/assets/vendor/props/png_${PROP_BUCKETS[kind]}/${PROP_FILE[kind]}`,
      );
    }
    for (const pack of PACKS) {
      // still.png = one frame per direction row; walk.png = 8 frames per row
      // (84x124 cells, row-major).
      this.load.spritesheet(`still-${pack}`, `/assets/vendor/characters/${pack}/1x/still.png`, {
        frameWidth: 84,
        frameHeight: 124,
      });
      this.load.spritesheet(`walk-${pack}`, `/assets/vendor/characters/${pack}/1x/walk.png`, {
        frameWidth: 84,
        frameHeight: 124,
      });
      // waving clip: approval beat (looped until resolved) + the whiteboard
      // post beat (played once).
      this.load.spritesheet(`wave-${pack}`, `/assets/vendor/characters/${pack}/1x/waving.png`, {
        frameWidth: 84,
        frameHeight: 124,
      });
    }
  }

  private views: CharView[] = [];

  // 8-direction test: star of legs around the corridor centre, clockwise
  // from E. Each leg: walk out (LEG_S), walk back (LEG_S), next leg.
  private dirTest: { view: CharView; leg: number; t: number } | null = null;
  private static readonly DIR_HEADINGS: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];
  private static readonly LEG_S = 1.4; // seconds per half-leg (out or back)
  private static readonly LEG_R = 0.8; // m

  create(): void {
    this.drawFloor();
    this.drawWalls();
    this.drawNodeDots();
    this.drawProps();
    this.buildMonitorPositions();
    this.drawCharacters();
    this.fitCamera();
    // V2a (Kubi): the normal view must look clean — the technical scene title
    // and the dev control bar only render with ?dev=1. The __v1dev hooks stay
    // (they are invisible and the verification scripts use them).
    if (OfficeV1Scene.devMode()) {
      this.add
        .text(12, 8, "V1 office — every animation traces back to an event (§5 debug log in the console / __v1dev.jobLog())", {
          fontFamily: "monospace",
          fontSize: "13px",
          color: PAL.inkLabel,
        })
        .setScrollFactor(0)
        .setDepth(LABEL_DEPTH);
      this.buildDevBar();
    }
    this.exposeDevHooks();
    // Event wiring (design §2): the store broadcasts every OfficeEvent; the
    // scene turns each into queue jobs that carry the event's type + "at".
    this.unsub = store.subscribe((event) => {
      if (event) {
        this.onEvent(event);
        // V2b step 2: shelf contents refresh when a run ends.
        if (event.type === "final") void this.refreshLibrary();
      }
    });
    void this.refreshLibrary();
    // V2a overlays (design §3): the elapsed value TICKS at 1 Hz while the
    // agent is active (a render tick, not an event); counters/confidence
    // change only with events. Everything derives from store.state.history.
    this.time.addEvent({ delay: 1000, loop: true, callback: () => this.refreshOverlays() });
    this.refreshOverlays();
    // V2a inspector: hand it the per-character pending-queue snapshots
    // ("up next" = jobs already queued from past events, never predictions).
    setUpNextProvider((charId) => {
      const v = this.viewFor(charId);
      return v
        ? v.queue.snapshot().map((j) => ({ kind: j.kind, eventType: j.eventType, eventAt: j.eventAt }))
        : [];
    });
    this.events.once("shutdown", () => this.unsub?.());
  }

  /** Recompute every character's overlay badge from the event history. */
  private refreshOverlays(): void {
    const now = Date.now();
    for (const v of this.views) {
      const s = agentStats(store.state.history, v.def.id, now);
      if (s.firstAt === null) {
        v.overlay.setVisible(false);
        continue;
      }
      // V2b (Kubi): no more bare "?" — while there is no confidence yet, show
      // how many delegations this agent has sent so far.
      const glyph =
        s.confidence === null ? `🤝 ${s.delegations}` : (BADGE[s.confidence]?.glyph ?? "?");
      v.overlay.setText(
        `⏱ ${formatElapsed(s.elapsedMs)} · 🔎 ${s.searches} · 📚 ${s.pages} · ${glyph}`,
      );
      v.overlay.setVisible(true);
    }
  }

  private unsub: (() => void) | null = null;

  update(_time: number, delta: number): void {
    const dt = delta / 1000;
    if (this.dirTest) {
      this.updateDirTest(dt);
    }
    // Occlusion test phase 2: once the architect reaches the behind-desk
    // node, walk her back to the front (front -> back -> front).
    if (this.occlusionPhase2) {
      const v = this.views.find((c) => c.def.id === "architect");
      if (v && !v.walker.walking && v.walker.nodeId === "desk-architect-back") {
        v.walker.goTo("desk-architect");
        this.occlusionPhase2 = false;
      }
    }
    this.tickQueues(dt);
    for (const v of this.views) {
      if (this.dirTest && v === this.dirTest.view) continue; // driven by the test
      // Queue rate (design §5): a deep queue speeds up walk AND clips together.
      v.walker.update(dt, WALK_SPEED * v.queue.rate);
      v.animT += dt * v.queue.rate;
      const p = iso(v.walker.x, v.walker.y);
      v.sprite.setPosition(p.x, p.y);
      v.sprite.setDepth(Math.round(p.y));
      // Labels are positioned by layoutLabels() below (de-overlapped stack).
      // Approval wave (design §2 #8): a character holding an unresolved
      // approval_request loops the waving clip facing the camera until the
      // approval_resolved event removes it (no timer, no fake state).
      const waving = this.isWaving(v.def.id) && !v.walker.walking;
      const face = v.faceOverride ?? v.walker.heading;
      const row = rowForHeading(face.x, face.y);
      if (v.walker.walking) {
        // 10 fps walk cycle at the queue rate.
        v.sprite.setTexture(`walk-${v.def.pack}`, row * WALK_FRAMES + (Math.floor(v.animT * 10) % WALK_FRAMES));
      } else if (waving) {
        // 8 fps wave loop, row S = facing the camera.
        v.sprite.setTexture(`wave-${v.def.pack}`, Math.floor(v.animT * 8) % WALK_FRAMES);
      } else if (v.clipOverride === "wave") {
        // 8 fps wave loop for job beats (e.g. the whiteboard post beat).
        v.sprite.setTexture(`wave-${v.def.pack}`, row * WALK_FRAMES + (Math.floor(v.animT * 8) % WALK_FRAMES));
      } else {
        v.sprite.setTexture(`still-${v.def.pack}`, row);
      }
    }
    this.layoutLabels();
    this.followAttachments();
  }

  // -- label layout (V2a) ------------------------------------------------------
  // Every label renders ABOVE all sprites (LABEL_DEPTH, one layer above the
  // whole prop/character depth range ~0..600). Character labels also never
  // overlap: when two characters stand close, the later label pushes upward
  // into a free slot instead of colliding (deterministic: creation order).

  /** Screen Y of a character label's bottom edge before de-overlap. Sits
   *  just above the chibi head and moves with the walker every frame via
   *  layoutLabels(). Measured (scripts/tmp-bbox probe, 2026-12-11): the
   *  84x124 frames only paint rows ~35..102, so with the floor origin at
   *  row 105 the head top is just ~63..70 px above the feet — NOT at the
   *  frame top (feet − 105). Offset 72 keeps a ~2..9 px gap for every pack;
   *  the old 112 left labels floating ~45 px over the head, and near the
   *  door the de-overlap pushed them 100+ px up, reading as attached to the
   *  wrong character. */
  private static readonly LABEL_BASE_OFFSET = 72;

  private layoutLabels(): void {
    const placed: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];
    for (const v of this.views) {
      const p = iso(v.walker.x, v.walker.y);
      const lb = v.label.getBounds();
      const lw = lb.width;
      const lh = lb.height;
      const hasOverlay = v.overlay.visible;
      const ob = hasOverlay ? v.overlay.getBounds() : null;
      const ow = ob?.width ?? 0;
      const oh = ob?.height ?? 0;
      // The stack (label at the bottom, overlay above it when shown) is the
      // de-overlap unit: two characters standing close never share a slot.
      const stackH = lh + (hasOverlay ? oh + 3 : 0);
      const halfW = Math.max(lw, ow) / 2;
      let bottom = p.y - OfficeV1Scene.LABEL_BASE_OFFSET; // label origin (0.5, 1)
      for (;;) {
        const box = { x0: p.x - halfW, x1: p.x + halfW, y0: bottom - stackH, y1: bottom };
        const hit = placed.some(
          (o) => box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0,
        );
        if (!hit) break;
        bottom -= stackH + 3; // push the whole stack one slot up
      }
      placed.push({ x0: p.x - halfW, x1: p.x + halfW, y0: bottom - stackH, y1: bottom });
      v.label.setPosition(p.x, bottom);
      if (hasOverlay) v.overlay.setPosition(p.x, bottom - lh - 3);
    }
  }

  // -- animation queue (design §5) ------------------------------------------------

  /** Every job ever enqueued in this run, with its source event — the
   *  ground-rule audit log (V1c step 4). Exposed via __v1dev.jobLog(). */
  private jobLog: JobLogEntry[] = [];

  private viewFor(charId: string): CharView | undefined {
    return this.views.find((v) => v.def.id === charId);
  }

  // -- anti-stacking (V2a): two characters must never stand on the same spot
  // (Leo and Lia once ended stacked on the architect's delivery spot). A node
  // is claimed while a character stands on it or walks toward it; a walk job
  // then uses the preferred node if free, else the first free neighbour.

  /** True when another character stands on nodeId or has claimed it as its
   *  walk target. */
  private isNodeClaimed(nodeId: string, forChar: string): boolean {
    for (const other of this.views) {
      if (other.def.id === forChar) continue;
      const w = other.walker;
      if (!w.walking && w.nodeId === nodeId) return true;
      if (w.targetNode === nodeId) return true;
    }
    return false;
  }

  /** preferred when free, else the first free neighbour, else preferred. */
  private standNodeFor(charId: string, preferred: string): string {
    if (!this.isNodeClaimed(preferred, charId)) return preferred;
    for (const nb of neighborsOf(preferred)) {
      if (!this.isNodeClaimed(nb, charId)) return nb;
    }
    return preferred;
  }

  /** Start a walk, never onto a spot another character holds. */
  private walkTo(v: CharView, nodeId: string): void {
    v.walker.goTo(this.standNodeFor(v.def.id, nodeId));
  }

  /** Enqueue a job and record it in the ground-rule audit log. The ground
   *  rule: every animation traces back to a specific event — eventType and
   *  eventAt are mandatory here, so a job without one cannot be created. */
  enqueueJob(
    charId: string,
    kind: string,
    payload: Record<string, unknown>,
    eventType: string,
    eventAt: number,
  ): void {
    const v = this.viewFor(charId);
    if (!v) return;
    v.queue.enqueue({ kind, payload, eventType, eventAt });
    this.jobLog.push({ char: charId, kind, eventType, eventAt });
    if (this.jobLog.length > 500) this.jobLog.splice(0, this.jobLog.length - 500);
    console.log(
      `[anim] ${charId} ${kind} <- ${eventType}@${eventAt} (queue depth ${v.queue.depth}, rate ${v.queue.rate.toFixed(2)})`,
    );
  }

  /** Queue speed-up demo (design §5): walk + beat + walk + beat + walk. */
  private enqueueBurstDemo(charId: string): void {
    const at = Date.now();
    this.enqueueJob(charId, "walk", { target: "door" }, "dev", at);
    this.enqueueJob(charId, "beat", { duration: 0.6, face: [0, -1] }, "dev", at);
    this.enqueueJob(charId, "walk", { target: "whiteboard" }, "dev", at);
    this.enqueueJob(charId, "beat", { duration: 0.6, face: [0, -1] }, "dev", at);
    this.enqueueJob(charId, "walk", { target: HOME_NODE[charId] }, "dev", at);
  }

  private tickQueues(dt: number): void {
    for (const v of this.views) {
      // Drop jobs whose state already ended at dequeue time (design §5).
      for (;;) {
        const head = v.queue.head();
        if (head === null || !this.isStaleJob(v, head)) break;
        v.queue.dequeue();
      }
      if (!v.active) {
        const head = v.queue.dequeue();
        if (head) v.active = { job: head, t: 0, started: false, phase: 0 };
      }
      if (v.active && this.advanceJob(v, v.active, dt)) {
        v.active = null;
        v.faceOverride = null;
        v.clipOverride = null;
      }
    }
  }

  /** True when the job's source state ended while it waited (design §5). */
  private isStaleJob(_v: CharView, _job: AnimJob): boolean {
    return false;
  }

  /** Advance the running job; returns true when it is done. */
  private advanceJob(v: CharView, st: JobState, dt: number): boolean {
    st.t += dt;
    switch (st.job.kind) {
      case "walk": {
        if (!st.started) {
          st.started = true;
          v.faceOverride = null;
          this.walkTo(v, st.job.payload.target as string);
        }
        return !v.walker.busy;
      }
      case "beat": {
        if (!st.started) {
          st.started = true;
          const f = st.job.payload.face as [number, number] | undefined;
          v.faceOverride = f ? { x: f[0], y: f[1] } : null;
          v.clipOverride = (st.job.payload.clip as "wave" | undefined) ?? null;
        }
        return st.t >= (st.job.payload.duration as number);
      }
      // Event-driven kinds (design §2) — one handler per animation mapping.
      case "question-beat":
        return this.jobQuestionBeat(v, st);
      case "read-card":
        return this.jobReadCard(v, st);
      case "kb-read":
        return this.jobKbRead(v, st);
      case "library-browse":
        return this.jobLibraryBrowse(v, st);
      case "kb-write":
        return this.jobKbWrite(v, st);
      case "desk-work":
        return this.jobDeskWork(v, st);
      case "delegate-beat":
        return this.jobDelegateBeat(v, st);
      case "deliver":
        return this.jobDeliver(v, st);
      case "final-beat":
        return this.jobFinalBeat(v, st);
      default:
        // Kinds without a handler here cannot block the queue forever.
        return true;
    }
  }

  // -- event wiring (design §2, V1 scope) ----------------------------------------
  //
  // Every OfficeEvent becomes zero or more queue jobs; every job carries the
  // source event's type and "at" (ground rule). Events without a V1 animation
  // mapping (status, error, deltas) enqueue nothing — nothing is animated
  // that did not happen in the event stream.

  /** approval_request id -> character id currently holding the gate. */
  private pendingWave = new Map<string, string>();
  /** Set when Jade's post beat completes — opens Clara's read gate so the
   *  two whiteboard walks can never overlap (design §2 #1). */
  private questionBeatDone = false;
  /** Whiteboard card (question text), stamped "answered" on final. */
  private card: Phaser.GameObjects.Container | null = null;
  private cardStamp: Phaser.GameObjects.Text | null = null;
  /** "whiteboard" annotation; hidden while the card occupies the board. */
  private whiteboardLabel: Phaser.GameObjects.Text | null = null;
  /** Speech bubble showing the delegate brief; the char it rides on. */
  private bubble: Phaser.GameObjects.Container | null = null;
  private bubbleChar = "architect";
  /** Confidence badge; the char it rides on. */
  private badge: Phaser.GameObjects.Container | null = null;
  private badgeChar = "architect";
  /** Screen position of each desk's monitor, keyed by desk label. */
  private monitorPos = new Map<string, { x: number; y: number }>();

  private onEvent(ev: OfficeEvent): void {
    switch (ev.type) {
      case "question": {
        // §2 #1: Jade (kubi) posts the question at the whiteboard, then
        // Clara walks over and reads it. The read gate serialises the two.
        this.questionBeatDone = false;
        this.enqueueJob("kubi", "question-beat", { text: ev.text }, "question", ev.at);
        this.enqueueJob("architect", "read-card", {}, "question", ev.at);
        break;
      }
      case "tool_call": {
        if (ev.kind === "read" && ev.path !== undefined && ev.path.startsWith("kb/")) {
          const domain = domainOfKbPath(ev.path);
          if (domain !== null) {
            // §2 #2: walk to the domain shelf; the block glows while reading.
            this.enqueueJob(ev.agent, "kb-read", { node: `shelf-${domain}`, domain }, "tool_call", ev.at);
          } else {
            // V2a (Kubi correction): a domain-less kb read/glob (e.g.
            // "kb/**/*.md", kb/README.md) IS a real event and must be visible:
            // the character walks to the library centre and ALL shelves glow
            // faintly — the read touched the whole collection, no one shelf.
            this.enqueueJob(ev.agent, "library-browse", {}, "tool_call", ev.at);
          }
        } else if ((ev.kind === "learn" || ev.kind === "web") && DESK_AGENTS.has(ev.agent)) {
          // §2 #3: work at the own desk monitor; monitor glow.
          this.enqueueJob(ev.agent, "desk-work", {}, "tool_call", ev.at);
        } else if (ev.kind === "write" && ev.path !== undefined && ev.path.startsWith("kb/")) {
          // §2 #6: walk to the domain shelf block (note placement is V2).
          const domain = domainOfKbPath(ev.path);
          if (domain !== null) {
            this.enqueueJob(ev.agent, "kb-write", { node: `shelf-${domain}` }, "tool_call", ev.at);
          }
        }
        break;
      }
      case "delegate": {
        // §2 #4: walk to the specialist's desk; the bubble shows the brief
        // while the walk plays.
        if (ev.to === "architect") break;
        const from = DESK_AGENTS.has(ev.from) ? ev.from : "architect";
        this.enqueueJob(
          from,
          "delegate-beat",
          { node: `desk-${ev.to}`, brief: ev.brief ?? ev.summary },
          "delegate",
          ev.at,
        );
        break;
      }
      case "answer": {
        // §2 #5: the specialist walks to the architect's CURRENT position
        // (dynamic target, design §6); a confidence badge pops on arrival.
        if (ev.from === "architect" || !DESK_AGENTS.has(ev.from)) break;
        // V2a: the done status arrives just BEFORE the answer event, so a
        // walk-home job is already queued. Drop it — the deliver job ends at
        // the character's own desk anyway (deliver-then-home, never
        // home-then-back-out).
        const v = this.viewFor(ev.from);
        v?.queue.removeIf(
          (j) => j.kind === "walk" && j.payload.target === HOME_NODE[ev.from],
        );
        this.enqueueJob(ev.from, "deliver", { confidence: ev.confidence }, "answer", ev.at);
        break;
      }
      case "status": {
        // V2a: a `done` status is a real event — the agent walks back to its
        // own desk (design §2 #9). If an answer follows milliseconds later,
        // the answer handler drops this job and the delivery walk ends at the
        // desk instead (see case "answer").
        if (ev.state === "done") {
          const home = HOME_NODE[ev.agent];
          if (home !== undefined) {
            this.enqueueJob(ev.agent, "walk", { target: home }, "status", ev.at);
          }
        }
        break;
      }
      case "final": {
        // §2 #7: the whiteboard card gets the "answered" stamp; Clara returns
        // to her desk.
        this.enqueueJob("architect", "final-beat", {}, "final", ev.at);
        break;
      }
      case "approval_request": {
        // §2 #8: not a queue job — the awaiting character loops the waving
        // clip until the matching approval_resolved arrives.
        this.pendingWave.set(ev.id, ev.agent);
        break;
      }
      case "approval_resolved": {
        this.pendingWave.delete(ev.id);
        break;
      }
      default:
        // status/error: no V1 animation (drinking + state-driven idles are
        // V2/V3 per Kubi's V1 scope). Nothing to enqueue — ground rule.
        break;
    }
  }

  /** True while a character holds an unresolved approval_request. */
  private isWaving(charId: string): boolean {
    for (const c of this.pendingWave.values()) if (c === charId) return true;
    return false;
  }

  // -- job implementations (design §2) -------------------------------------------
  // Phase convention: st.phase counts sub-beats; st.started means the
  // current phase has begun; st.t is seconds in the current phase.

  /** §2 #1 — Jade: walk to the whiteboard, wave once + post the card, walk
   *  home. Sets questionBeatDone so Clara's read gate can open. */
  private jobQuestionBeat(v: CharView, st: JobState): boolean {
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          this.walkTo(v, "whiteboard");
        }
        if (v.walker.busy) return false;
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break; // fall through into the post beat
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          v.faceOverride = { x: 0, y: -1 }; // face the board
          v.clipOverride = "wave"; // wave once (8-frame clip)
        }
        if (st.t < 1.0) return false;
        v.clipOverride = null;
        this.postCard(String(st.job.payload.text ?? ""));
        this.questionBeatDone = true;
        st.phase = 2;
        st.t = 0;
        st.started = false;
        break; // fall through into the walk home
      }
      case 2: {
        if (!st.started) {
          st.started = true;
          v.faceOverride = null;
          this.walkTo(v, HOME_NODE.kubi);
        }
        return !v.walker.busy;
      }
      default:
        return true;
    }
    return false;
  }

  /** §2 #1 (second half) — Clara: gated until the card is posted (the two
   *  walks serialise), then walk to the whiteboard and read it. */
  private jobReadCard(v: CharView, st: JobState): boolean {
    if (!this.questionBeatDone) return false; // gate
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          this.walkTo(v, "whiteboard");
        }
        if (v.walker.busy) return false;
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break;
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          v.faceOverride = { x: 0, y: -1 }; // idle facing the board
        }
        return st.t >= 1.6;
      }
      default:
        return true;
    }
    return false;
  }

  /** §2 #2 — walk to the domain shelf; the block glows while reading. */
  private jobKbRead(v: CharView, st: JobState): boolean {
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          this.walkTo(v, st.job.payload.node as string);
        }
        if (v.walker.busy) return false;
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break;
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          v.faceOverride = { x: 0, y: -1 };
          this.glowShelf(st.job.payload.domain as string); // glows ~2 s
        }
        return st.t >= 2.0;
      }
      default:
        return true;
    }
    return false;
  }

  /** V2a — domain-less kb read/glob: walk to the library centre, all shelves
   *  glow faintly (the read touched the whole collection, no one shelf). */
  private jobLibraryBrowse(v: CharView, st: JobState): boolean {
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          this.walkTo(v, "library");
        }
        if (v.walker.busy) return false;
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break;
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          v.faceOverride = { x: 0, y: -1 }; // face the shelf wall
          this.glowAllShelves(); // faint glow on every block, ~2 s
        }
        return st.t >= 2.0;
      }
      default:
        return true;
    }
    return false;
  }

  /** §2 #6 — walk to the domain shelf block; face it briefly. */
  private jobKbWrite(v: CharView, st: JobState): boolean {
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          this.walkTo(v, st.job.payload.node as string);
        }
        if (v.walker.busy) return false;
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break;
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          v.faceOverride = { x: 0, y: -1 }; // "place note" beat is V2
        }
        return st.t >= 1.0;
      }
      default:
        return true;
    }
    return false;
  }

  /** §2 #3 — walk to the own desk and work at the monitor; monitor glow. */
  private jobDeskWork(v: CharView, st: JobState): boolean {
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          this.walkTo(v, `desk-${v.def.id}`);
        }
        if (v.walker.busy) return false;
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break;
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          v.faceOverride = { x: 0, y: -1 }; // face the monitor (no sit clip)
          this.glowMonitor(v.def.id);
        }
        return st.t >= 2.5;
      }
      default:
        return true;
    }
    return false;
  }

  /** §2 #4 — bubble with the brief, walk to the specialist's desk, dwell. */
  private jobDelegateBeat(v: CharView, st: JobState): boolean {
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          this.showBubble(v.def.id, String(st.job.payload.brief ?? ""));
        }
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break;
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          this.walkTo(v, st.job.payload.node as string);
        }
        if (v.walker.busy) return false;
        st.phase = 2;
        st.t = 0;
        st.started = false;
        break;
      }
      case 2: {
        if (st.t < 1.0) return false; // dwell at the desk
        this.hideBubble();
        return true;
      }
      default:
        return true;
    }
    return false;
  }

  /** §2 #5 — walk to the architect's CURRENT node (dynamic target, design
   *  §6); on arrival a confidence badge pops over the pair. V2a: the job
   *  ends with a walk back to the delivering character's own desk (the done
   *  status that precedes the answer already asked for it — the answer
   *  handler dropped that queued job so the order is deliver → home). */
  private jobDeliver(v: CharView, st: JobState): boolean {
    const architect = this.viewFor("architect");
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          const target = architect !== undefined ? architect.walker.nodeId : HOME_NODE.architect;
          this.walkTo(v, target);
        }
        if (v.walker.busy) return false;
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break;
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          this.showBadge("architect", (st.job.payload.confidence as Confidence) ?? "unknown");
        }
        if (st.t < 3.0) return false;
        st.phase = 2;
        st.t = 0;
        st.started = false;
        break; // fall through into the walk home
      }
      case 2: {
        // V2a: return home (never stack on the architect's spot).
        if (!st.started) {
          st.started = true;
          v.faceOverride = null;
          this.walkTo(v, HOME_NODE[v.def.id]);
        }
        return !v.walker.busy;
      }
      default:
        return true;
    }
    return false;
  }

  /** §2 #7 — stamp the whiteboard card "answered", then walk home. */
  private jobFinalBeat(v: CharView, st: JobState): boolean {
    switch (st.phase) {
      case 0: {
        if (!st.started) {
          st.started = true;
          this.stampCard();
        }
        st.phase = 1;
        st.t = 0;
        st.started = false;
        break;
      }
      case 1: {
        if (!st.started) {
          st.started = true;
          this.walkTo(v, HOME_NODE[v.def.id]);
        }
        return !v.walker.busy;
      }
      default:
        return true;
    }
    return false;
  }

  // -- scene effects (card, glows, bubble, badge) ---------------------------------

  /** Screen position of the whiteboard prop centre (card anchor). */
  private static readonly CARD_POS = iso(6.9, 0.25, 0.9);

  /** Post the question card on the whiteboard (replaces any earlier card). */
  private postCard(text: string): void {
    this.clearCard();
    if (this.whiteboardLabel !== null) this.whiteboardLabel.setVisible(false);
    const cx = OfficeV1Scene.CARD_POS.x;
    const cy = OfficeV1Scene.CARD_POS.y - 72; // board face, above the easel
    const shown = text.length > 90 ? `${text.slice(0, 89).trimEnd()}…` : text;
    const bg = this.add.rectangle(0, 0, 76, 84, 0xfdfbf4).setStrokeStyle(1, 0xb9a88c);
    const heading = this.add
      .text(0, -38, "QUESTION", { fontFamily: "monospace", fontSize: "8px", color: "#8a7355" })
      .setOrigin(0.5, 0);
    const body = this.add
      .text(0, -26, shown, {
        fontFamily: "monospace",
        fontSize: "8px",
        color: PAL.inkChar,
        wordWrap: { width: 68 },
        lineSpacing: 1,
      })
      .setOrigin(0.5, 0);
    this.card = this.add.container(cx, cy, [bg, heading, body]).setDepth(140);
  }

  /** Green "answered" stamp on the card (design §2 #7). No card -> no stamp. */
  private stampCard(): void {
    if (this.card === null || this.cardStamp !== null) return;
    this.cardStamp = this.add
      .text(0, 0, "ANSWERED", {
        fontFamily: "monospace",
        fontSize: "13px",
        fontStyle: "bold",
        color: "#2e7d32",
        backgroundColor: "rgba(253,251,244,0.7)",
        padding: { x: 3, y: 1 },
      })
      .setOrigin(0.5)
      .setAngle(-12)
      .setAlpha(0.92);
    this.card.add(this.cardStamp);
  }

  private clearCard(): void {
    this.cardStamp = null;
    if (this.card !== null) {
      this.card.destroy();
      this.card = null;
    }
    if (this.whiteboardLabel !== null) this.whiteboardLabel.setVisible(true);
  }

  /** Warm glow over one bookshelf block for ~2 s (design §2 #2). Depth sits
   *  just above the shelves, below any character standing in front. */
  private glowShelf(domain: string): void {
    const cx = SHELF_LABELS.find(([d]) => d === domain)?.[1];
    if (cx === undefined) return;
    const p = iso(cx, 0.35, 0.9);
    const glow = this.add
      .rectangle(p.x, p.y, 96, 104, 0xffd966, 0.4)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(Math.round((cx + 0.35) * 26) + 2);
    this.tweens.add({ targets: glow, alpha: 0, duration: 2000, onComplete: () => glow.destroy() });
  }

  /** V2a: faint glow over EVERY bookshelf block (~2 s) — a domain-less kb
   *  read/glob touched the whole collection, so all shelves react faintly
   *  while the character stands at the library centre. */
  private glowAllShelves(): void {
    for (const [, cx] of SHELF_LABELS) {
      const p = iso(cx, 0.35, 0.9);
      const glow = this.add
        .rectangle(p.x, p.y, 96, 104, 0xffd966, 0.16) // faint: alpha a quarter of a domain read
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(Math.round((cx + 0.35) * 26) + 2);
      this.tweens.add({
        targets: glow,
        alpha: 0,
        duration: 2000,
        onComplete: () => glow.destroy(),
      });
    }
  }

  // -- library shelves (V2b step 2) ------------------------------------------------
  // GET /api/library returns the kb/ scan (or the synthetic fixture when the
  // real kb/ is absent). Each domain's notes render as book spines on its
  // shelf: reviewed = warm colour, unreviewed = desaturated + tilted (design
  // §4). Spines are keyed by note id so the read-glow / new-note beats can
  // target them later without re-scanning.
  private librarySpines: Phaser.GameObjects.Rectangle[] = [];

  private async refreshLibrary(): Promise<void> {
    let domains: LibraryDomain[] = [];
    try {
      const res = await fetch("/api/library");
      if (res.ok) domains = ((await res.json()) as { domains: LibraryDomain[] }).domains;
    } catch {
      return; // offline: keep whatever is on the shelves
    }
    for (const s of this.librarySpines) s.destroy();
    this.librarySpines = [];
    for (const dom of domains) {
      const cx = SHELF_LABELS.find(([d]) => d === dom.id)?.[1];
      if (cx === undefined) continue; // domain without a shelf block: skip
      const notes = dom.notes.slice(0, 8);
      const base = iso(cx, 0.35, 1.3);
      const depth = Math.round((cx + 0.35) * 26) + 3;
      const w = 8;
      const gap = 3;
      const x0 = base.x - ((notes.length * (w + gap) - gap) / 2) + w / 2;
      notes.forEach((n, i) => {
        const spine = this.add
          .rectangle(x0 + i * (w + gap), base.y, w, 26, n.reviewed ? REVIEWED_SPINE[i % REVIEWED_SPINE.length] : 0xb7b0a4, 0.95)
          .setDepth(depth);
        if (!n.reviewed) spine.setAngle(9);
        this.librarySpines.push(spine);
      });
    }
  }

  /** Cool pulsing glow on a desk monitor while its owner works (design §2 #3). */
  private glowMonitor(agentId: string): void {
    const p = this.monitorPos.get(agentId);
    if (p === undefined) return;
    const glow = this.add
      .rectangle(p.x, p.y, 20, 13, 0xbfe8ff, 0.5)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(9500);
    this.tweens.add({ targets: glow, alpha: 0.15, duration: 350, yoyo: true, repeat: 6 });
    this.time.delayedCall(2600, () => glow.destroy());
  }

  /** Screen position of each desk's monitor, keyed by the desk's label. */
  private buildMonitorPositions(): void {
    let lastDesk = "";
    for (const prop of PROPS) {
      if (prop.kind === "desk" && prop.label) lastDesk = prop.label;
      if (prop.kind === "monitor" && lastDesk !== "") {
        this.monitorPos.set(lastDesk, iso(prop.x, prop.y, (prop.z ?? 0) + 0.3));
      }
    }
  }

  /** Speech bubble with the delegate brief (design §2 #4). */
  private showBubble(charId: string, brief: string): void {
    this.hideBubble();
    this.bubbleChar = charId;
    const shown = brief.length > 90 ? `${brief.slice(0, 89).trimEnd()}…` : brief;
    const text = this.add
      .text(0, 0, shown, {
        fontFamily: "monospace",
        fontSize: "10px",
        color: PAL.inkChar,
        wordWrap: { width: 170 },
        backgroundColor: "rgba(253,251,244,0.95)",
        padding: { x: 6, y: 4 },
      })
      .setOrigin(0, 1);
    this.bubble = this.add.container(0, 0, [text]).setDepth(10001);
  }

  private hideBubble(): void {
    if (this.bubble !== null) {
      this.bubble.destroy();
      this.bubble = null;
    }
  }

  /** Confidence badge popping over a character (design §2 #5). */
  private showBadge(charId: string, confidence: Confidence): void {
    if (this.badge !== null) {
      this.badge.destroy();
      this.badge = null;
    }
    this.badgeChar = charId;
    const style = BADGE[confidence] ?? BADGE.unknown;
    const circle = this.add.circle(0, 0, 9, style.color).setStrokeStyle(1, 0xfdfbf4);
    const glyph = this.add
      .text(0, 0, style.glyph, {
        fontFamily: "monospace",
        fontSize: "11px",
        fontStyle: "bold",
        color: "#ffffff",
      })
      .setOrigin(0.5);
    this.badge = this.add.container(0, 0, [circle, glyph]).setDepth(10001).setAlpha(0);
    this.tweens.add({ targets: this.badge, alpha: 1, duration: 180 });
    this.time.delayedCall(3200, () => {
      if (this.badge !== null) {
        this.badge.destroy();
        this.badge = null;
      }
    });
  }

  /** Bubbles and badges ride above their character's head. */
  private followAttachments(): void {
    if (this.bubble !== null) {
      const v = this.viewFor(this.bubbleChar);
      if (v !== undefined) {
        const p = iso(v.walker.x, v.walker.y);
        // Offset to the character's right: an overhead bubble would hide the
        // sprite and the name label behind its own text. Bottom edge sits
        // just above the head (see LABEL_BASE_OFFSET).
        this.bubble.setPosition(p.x + 40, p.y - OfficeV1Scene.LABEL_BASE_OFFSET + 6);
      }
    }
    if (this.badge !== null) {
      const v = this.viewFor(this.badgeChar);
      if (v !== undefined) {
        const p = iso(v.walker.x, v.walker.y);
        this.badge.setPosition(p.x + 24, p.y - OfficeV1Scene.LABEL_BASE_OFFSET - 14);
      }
    }
  }

  // -- 8-direction + occlusion tests ------------------------------------------------

  private updateDirTest(dt: number): void {
    const test = this.dirTest;
    if (!test) return;
    test.t += dt;
    const perLeg = 2 * OfficeV1Scene.LEG_S;
    const tt = test.t % perLeg;
    const out = tt < OfficeV1Scene.LEG_S;
    const frac = out ? tt / OfficeV1Scene.LEG_S : (perLeg - tt) / OfficeV1Scene.LEG_S;
    const [hx, hy] = OfficeV1Scene.DIR_HEADINGS[test.leg % 8];
    const len = Math.hypot(hx, hy);
    const cx = -2;
    const cy = 6.5;
    const x = cx + (hx / len) * OfficeV1Scene.LEG_R * frac;
    const y = cy + (hy / len) * OfficeV1Scene.LEG_R * frac;
    test.view.walker.x = x;
    test.view.walker.y = y;
    test.view.walker.heading = { x: out ? hx / len : -hx / len, y: out ? hy / len : -hy / len };
    test.view.walker.walking = true;
    const p = iso(x, y);
    test.view.sprite.setPosition(p.x, p.y);
    test.view.sprite.setDepth(Math.round(p.y));
    test.view.label.setPosition(p.x, p.y - OfficeV1Scene.LABEL_BASE_OFFSET);
    const row = rowForHeading(test.view.walker.heading.x, test.view.walker.heading.y);
    test.view.sprite.setTexture(`walk-${test.view.def.pack}`, row * WALK_FRAMES + (Math.floor(this.time.now / 100) % WALK_FRAMES));
    if (test.t >= perLeg) {
      test.t = 0;
      test.leg += 1;
    }
  }

  private startOcclusionTest(): void {
    const v = this.views.find((c) => c.def.id === "architect");
    if (!v) return;
    v.walker.reset(HOME_NODE.architect);
    v.walker.goTo("desk-architect-back");
    // The follow-up walk is queued once the first leg completes (Walker
    // recomputes at arrival only while a target is set, so chain here).
    this.occlusionPhase2 = true;
    // Zoom onto the desk area so the occlusion is visible in screenshots.
    this.cameras.main.setZoom(2);
    this.cameras.main.centerOn(110, 240);
  }

  private camHome(): void {
    this.fitScene();
  }

  // -- camera: integer zoom, canvas trimmed to the drawn content --------------
  // Kubi review: no fractional scaling anywhere — the camera zoom is an
  // integer and the #game box is sized to the room's screen bounds (CONTENT),
  // so the canvas uses the available page width without leaving warehouse-sized
  // empty margins. The scene runs in Phaser.Scale.RESIZE mode (main.ts).

  private onWindowResize = (): void => this.fitScene();

  private fitScene(): void {
    const c = CONTENT;
    const cw = c.x1 - c.x0;
    const ch = c.y1 - c.y0;
    // Available width = page width minus the side panel (fixed 380 px) and
    // page padding; 0 when the panel is hidden (screenshot/dev mode).
    const panel = document.getElementById("panel");
    const panelVisible = panel !== null && panel.style.display !== "none";
    const availW = Math.max(480, window.innerWidth - (panelVisible ? 560 : 56));
    const availH = Math.max(320, window.innerHeight - 90);
    let zoom = 1;
    while (zoom < 3 && cw * (zoom + 1) <= availW && ch * (zoom + 1) <= availH) zoom += 1;
    const w = Math.min(availW, cw * zoom + 48);
    const h = Math.min(availH, ch * zoom + 48);
    const gameEl = document.getElementById("game");
    if (gameEl) {
      const nw = `${Math.floor(w)}px`;
      const nh = `${Math.floor(h)}px`;
      const changed = gameEl.style.width !== nw || gameEl.style.height !== nh;
      if (changed) {
        gameEl.style.width = nw;
        gameEl.style.height = nh;
      }
      // RESIZE mode sizes the canvas from `parentSize`, but Phaser refreshes
      // parentSize only at the END of its update pass — after a JS-driven box
      // change the bounds must be re-read first, or the canvas keeps the
      // stale size from the previous pass.
      this.scale.getParentBounds();
      this.scale.refresh();
    }
    const cam = this.cameras.main;
    cam.setZoom(zoom);
    cam.centerOn((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2);
  }

  private occlusionPhase2 = false;

  // Direction-row grid: draws all 8 sheet rows of one pack side by side in
  // camera space with the pack's own row names (character.json `rows`) and
  // the world heading that must select each row. Verifies the heading->row
  // table against the art in one screenshot.
  private dirGridObjects: Phaser.GameObjects.GameObject[] = [];

  private showDirGrid(): void {
    this.hideDirGrid();
    const names = ["S", "SW", "W", "NW", "N", "NE", "E", "SE"];
    // world heading that selects each row (inverse of the snap table)
    const world = ["SE", "S", "SW", "W", "NW", "N", "NE", "E"];
    for (let row = 0; row < 8; row++) {
      const x = 70 + row * 115;
      const spr = this.add.sprite(x, 260, `still-Clara`, row).setOrigin(0.5, CHAR_ORIGIN_Y).setScrollFactor(0).setDepth(10001);
      const t1 = this.add.text(x, 330, `row ${row} = ${names[row]}`, { fontFamily: "monospace", fontSize: "14px", color: "#e8eef7" }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(10001);
      const t2 = this.add.text(x, 352, `world ${world[row]}`, { fontFamily: "monospace", fontSize: "12px", color: "#35d0e0" }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(10001);
      this.dirGridObjects.push(spr, t1, t2);
    }
    const cap = this.add.text(480, 60, "direction grid — Clara still rows 0..7 (pack names) + the world heading that selects each", { fontFamily: "monospace", fontSize: "14px", color: "#cfd8e3" }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(10001);
    this.dirGridObjects.push(cap);
  }

  private hideDirGrid(): void {
    for (const o of this.dirGridObjects) o.destroy();
    this.dirGridObjects = [];
  }

  private exposeDevHooks(): void {
    interface DevApi {
      state(): CharState[];
      startDirTest(charId?: string): void;
      stopDirTest(): void;
      startOcclusion(): void;
      showDirGrid(): void;
      hideDirGrid(): void;
      walkTo(charId: string, nodeId: string): void;
      reset(): void;
      /** Ground-rule audit: every animation job with its source event. */
      jobLog(): JobLogEntry[];
      /** Live beat flags for the verification scripts (V1c step 4). */
      flags(): {
        questionBeatDone: boolean;
        hasCard: boolean;
        hasStamp: boolean;
        bubble: boolean;
        badge: boolean;
        pendingWave: number;
      };
      /** Currently running job per character (kind + phase). */
      activeJobs(): Array<{ id: string; kind: string; phase: number }>;
      /** Pending queue depth + rate per character (design §5). */
      queues(): Array<{ id: string; depth: number; rate: number }>;
      /** Burst test: three jobs for one character -> queue speed-up (design §5). */
      burst(charId?: string): void;
      hideBar(): void;
      /** Select a character (opens its inspector) — V2a verification uses it. */
      select(charId: string | null): void;
      /** V2a overlay counters per agent (design §3) — the verification
       *  script compares these against the fixture's own counts. */
      overlays(): Array<{
        id: string;
        firstAt: number | null;
        elapsedMs: number;
        frozen: boolean;
        searches: number;
        pages: number;
        confidence: string | null;
      }>;
    }
    const api: DevApi = {
      state: () =>
        this.views.map((v) => ({
          id: v.def.id,
          x: v.walker.x,
          y: v.walker.y,
          walking: v.walker.walking,
          row: rowForHeading(v.walker.heading.x, v.walker.heading.y),
        })),
      startDirTest: (charId) => {
        const v = this.views.find((c) => c.def.id === (charId ?? "architect")) ?? this.views[0];
        this.dirTest = { view: v, leg: 0, t: 0 };
        // Zoom onto the corridor so the direction rows are readable.
        this.cameras.main.setZoom(2);
        this.cameras.main.centerOn(-442, 117);
      },
      stopDirTest: () => {
        if (!this.dirTest) return;
        const v = this.dirTest.view;
        this.dirTest = null;
        v.walker.reset(HOME_NODE[v.def.id]);
        this.camHome();
      },
      startOcclusion: () => this.startOcclusionTest(),
      showDirGrid: () => this.showDirGrid(),
      hideDirGrid: () => this.hideDirGrid(),
      walkTo: (charId, nodeId) => {
        // Dev walks go through the same queue as event-driven ones.
        this.enqueueJob(charId, "walk", { target: nodeId }, "dev", Date.now());
      },
      reset: () => this.resetScene(),
      jobLog: () => [...this.jobLog],
      flags: () => ({
        questionBeatDone: this.questionBeatDone,
        hasCard: this.card !== null,
        hasStamp: this.cardStamp !== null,
        bubble: this.bubble !== null,
        badge: this.badge !== null,
        pendingWave: this.pendingWave.size,
      }),
      activeJobs: () =>
        this.views
          .filter((v) => v.active !== null)
          .map((v) => ({ id: v.def.id, kind: v.active!.job.kind, phase: v.active!.phase })),
      queues: () => this.views.map((v) => ({ id: v.def.id, depth: v.queue.depth, rate: v.queue.rate })),
      burst: (charId) => this.enqueueBurstDemo(charId ?? "architect"),
      hideBar: () => {
        const bar = document.getElementById("v1dev");
        if (bar) bar.style.display = "none";
      },
      select: (charId) => store.select(charId),
      overlays: () =>
        this.views.map((v) => {
          const s = agentStats(store.state.history, v.def.id, Date.now());
          return {
            id: v.def.id,
            firstAt: s.firstAt,
            elapsedMs: s.elapsedMs,
            frozen: s.frozen,
            searches: s.searches,
            pages: s.pages,
            confidence: s.confidence,
          };
        }),
    };
    (window as unknown as { __v1dev?: DevApi }).__v1dev = api;
  }

  /** Dev reset: walkers home, queues cleared, event effects removed. */
  private resetScene(): void {
    this.dirTest = null;
    for (const v of this.views) {
      v.walker.reset(HOME_NODE[v.def.id]);
      v.queue.clear();
      v.active = null;
      v.faceOverride = null;
      v.clipOverride = null;
    }
    this.pendingWave.clear();
    this.questionBeatDone = false;
    this.clearCard();
    this.hideBubble();
    if (this.badge !== null) {
      this.badge.destroy();
      this.badge = null;
    }
    this.camHome();
  }

  // -- dev control bar ---------------------------------------------------------------

  private buildDevBar(): void {
    const bar = document.createElement("div");
    bar.id = "v1dev";
    bar.style.cssText =
      "position:fixed;left:0;right:0;bottom:0;display:flex;gap:8px;align-items:center;" +
      "padding:6px 10px;background:#161b26;color:#cfd8e3;font:12px monospace;z-index:50;";

    const charSel = document.createElement("select");
    for (const c of CHARACTERS) {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = c.label;
      charSel.append(o);
    }
    const nodeSel = document.createElement("select");
    for (const n of NODES) {
      const o = document.createElement("option");
      o.value = n.id;
      o.textContent = n.id;
      nodeSel.append(o);
    }
    const mk = (text: string, fn: () => void): HTMLButtonElement => {
      const b = document.createElement("button");
      b.textContent = text;
      b.style.cssText = "background:#2b3444;color:#e8eef7;border:1px solid #44506b;padding:3px 10px;cursor:pointer;";
      b.onclick = fn;
      return b;
    };
    const walkBtn = mk("Walk", () => {
      this.enqueueJob(charSel.value, "walk", { target: nodeSel.value }, "dev", Date.now());
    });
    const resetBtn = mk("Reset", () => this.resetScene());
    const burstBtn = mk("burst x5", () => this.enqueueBurstDemo(charSel.value));
    const dirBtn = mk("8-dir test", () => {
      if (this.dirTest) this.stopDir();
      else {
        this.dirTest = { view: this.views.find((v) => v.def.id === charSel.value) ?? this.views[0], leg: 0, t: 0 };
        this.cameras.main.setZoom(2);
        this.cameras.main.centerOn(-442, 117);
      }
    });
    const occBtn = mk("occlusion test", () => this.startOcclusionTest());
    bar.append(charSel, nodeSel, walkBtn, burstBtn, resetBtn, dirBtn, occBtn);
    document.body.append(bar);
    this.events.once("shutdown", () => bar.remove());
  }

  private stopDir(): void {
    if (!this.dirTest) return;
    const v = this.dirTest.view;
    this.dirTest = null;
    v.walker.reset(HOME_NODE[v.def.id]);
    this.camHome();
  }

  // -- floor -------------------------------------------------------------------

  private drawFloor(): void {
    const g = this.add.graphics().setDepth(-100);
    for (let ty = ROOM.y0; ty < ROOM.y1; ty++) {
      for (let tx = ROOM.x0; tx < ROOM.x1; tx++) {
        this.tile(g, tx, ty, (tx + ty) % 2 === 0 ? PAL.floorA : PAL.floorB);
      }
    }
    // Corridor: flat fill + 1 m grid lines (half-metre band, not tile-aligned).
    const c = CORRIDOR;
    const pts = [iso(c.x0, c.y0), iso(c.x1, c.y0), iso(c.x1, c.y1), iso(c.x0, c.y1)];
    g.fillStyle(PAL.corridor, 1);
    g.fillPoints(pts, true);
    g.lineStyle(1, PAL.corridorLine, 1);
    for (let x = c.x0 + 1; x < c.x1; x++) {
      g.lineBetween(iso(x, c.y0).x, iso(x, c.y0).y, iso(x, c.y1).x, iso(x, c.y1).y);
    }
    for (let y = Math.ceil(c.y0); y < c.y1; y++) {
      g.lineBetween(iso(c.x0, y).x, iso(c.x0, y).y, iso(c.x1, y).x, iso(c.x1, y).y);
    }
    g.strokePoints(pts, true);
  }

  private tile(g: Phaser.GameObjects.Graphics, tx: number, ty: number, color: number): void {
    const a = iso(tx, ty);
    const b = iso(tx + 1, ty);
    const c = iso(tx + 1, ty + 1);
    const d = iso(tx, ty + 1);
    g.fillStyle(color, 1);
    g.fillPoints([a, b, c, d], true);
    g.lineStyle(1, PAL.floorLine, 0.6);
    g.strokePoints([a, b, c, d], true);
  }

  // -- walls ---------------------------------------------------------------------

  // Only the two far walls are drawn (north y=0, west x=0) plus the corridor's
  // far walls; the near walls (x=12, y=8) stay open so the room is visible.
  private drawWalls(): void {
    const g = this.add.graphics().setDepth(-90);
    const wall = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      z0 = 0,
      z1 = WALL_H,
      corridorWall = false,
    ): void => {
      const quad = [iso(x0, y0, z0), iso(x1, y1, z0), iso(x1, y1, z1), iso(x0, y0, z1)];
      g.fillStyle(corridorWall ? PAL.wallCorridor : PAL.wallN, 1);
      g.fillPoints(quad, true);
      g.lineStyle(1, PAL.wallEdge, 1);
      g.strokePoints(quad, true);
    };
    // North wall (bookshelf wall).
    wall(ROOM.x0, ROOM.y0, ROOM.x1, ROOM.y0);
    // West wall with the door gap (y 6..7) and a lintel above it.
    wall(ROOM.x0, ROOM.y0, ROOM.x0, DOOR.y0);
    wall(ROOM.x0, DOOR.y1, ROOM.x0, ROOM.y1);
    wall(ROOM.x0, DOOR.y0, ROOM.x0, DOOR.y1, 2.0, WALL_H);
    // Door leaf, swung into the corridor.
    const leaf = [iso(0, DOOR.y0), iso(-0.9, DOOR.y0 + 0.15), iso(-0.9, DOOR.y0 + 0.15, 1.95), iso(0, DOOR.y0, 1.95)];
    g.fillStyle(PAL.door, 1);
    g.fillPoints(leaf, true);
    // Corridor far walls: north side (y = 5.5) and west end (x = -4).
    wall(CORRIDOR.x0, CORRIDOR.y0, CORRIDOR.x1, CORRIDOR.y0, 0, WALL_H, true);
    wall(CORRIDOR.x0, CORRIDOR.y0, CORRIDOR.x0, CORRIDOR.y1, 0, WALL_H, true);
  }

  // -- waypoint node dots -----------------------------------------------------------

  private drawNodeDots(): void {
    const g = this.add.graphics().setDepth(-50);
    for (const n of NODES) {
      const p = iso(n.x, n.y);
      g.fillStyle(PAL.nodeDot, 0.45);
      g.fillCircle(p.x, p.y, 2.5);
    }
  }

  // -- props --------------------------------------------------------------------------

  private drawProps(): void {
    for (const prop of PROPS) {
      const p = iso(prop.x, prop.y, prop.z ?? 0);
      this.add
        .image(p.x, p.y, `p-${prop.kind}`)
        .setOrigin(0.5, PROP_ORIGIN[prop.kind])
        .setDepth(Math.round(p.y));
      if (prop.label && prop.kind === "whiteboard") {
        // Hidden while a question card occupies the board (postCard/clearCard).
        this.whiteboardLabel = this.add
          .text(p.x, p.y - 78, prop.label, CHIP_STYLE)
          .setOrigin(0.5, 1)
          .setDepth(LABEL_DEPTH);
      }
    }
    // Domain labels above each bookshelf block + coffee/door annotations.
    // V2b (Kubi #6): the shelf art is ~2 m tall, so a label at z=1.9 was drawn
    // ONTO the dark books (dark ink on dark art = invisible). Labels now sit
    // above the prop tops AND carry a light chip background, so they read
    // against wall, art or page alike.
    for (const [domain, cx] of SHELF_LABELS) {
      const p = iso(cx, 0.35, 2.25);
      this.add.text(p.x, p.y, domain, CHIP_STYLE).setOrigin(0.5, 1).setDepth(LABEL_DEPTH);
    }
    const coffee = iso(11.3, 7.2, 1.45);
    this.add.text(coffee.x, coffee.y, "coffee", CHIP_STYLE).setOrigin(0.5, 1).setDepth(LABEL_DEPTH);
    const door = iso(0, 6.5, 2.3);
    this.add.text(door.x, door.y, "door", CHIP_STYLE).setOrigin(0.5, 1).setDepth(LABEL_DEPTH);
  }

  // -- characters ----------------------------------------------------------------------

  private drawCharacters(): void {
    for (const c of CHARACTERS) {
      const row = rowForHeading(c.fx, c.fy);
      const p = iso(c.x, c.y);
      const sprite = this.add
        .sprite(p.x, p.y, `still-${c.pack}`, row)
        .setOrigin(0.5, CHAR_ORIGIN_Y)
        .setDepth(Math.round(p.y));
      const label = this.add
        .text(p.x, p.y - OfficeV1Scene.LABEL_BASE_OFFSET, c.label, {
          fontFamily: "monospace",
          fontSize: "12px",
          color: PAL.inkChar,
          backgroundColor: PAL.charLabelBg,
          padding: { x: 4, y: 1 },
        })
        .setOrigin(0.5, 1)
        .setDepth(LABEL_DEPTH);
      // V2a: clicking a character opens the inspector for it (the store's
      // selection drives the popover; Esc or × closes it).
      sprite.setInteractive();
      sprite.on("pointerdown", () => store.select(c.id));
      // V2a overlay badge (design §3): small, above the name label, never
      // over the sprite. Hidden until the agent has at least one event.
      const overlay = this.add
        .text(p.x, p.y - OfficeV1Scene.LABEL_BASE_OFFSET - 20, "", {
          fontFamily: "monospace",
          fontSize: "10px",
          color: PAL.inkChar,
          backgroundColor: PAL.charLabelBg,
          padding: { x: 3, y: 1 },
        })
        .setOrigin(0.5, 1)
        .setDepth(OVERLAY_DEPTH)
        .setVisible(false);
      const walker = new Walker(HOME_NODE[c.id]);
      walker.heading = { x: c.fx, y: c.fy };
      this.views.push({
        def: c,
        sprite,
        label,
        overlay,
        walker,
        queue: new AnimQueue(c.id),
        active: null,
        animT: 0,
        faceOverride: null,
        clipOverride: null,
      });
    }
  }

  // -- camera -------------------------------------------------------------------------

  private fitCamera(): void {
    this.fitScene();
    window.addEventListener("resize", this.onWindowResize);
    this.events.once("shutdown", () => window.removeEventListener("resize", this.onWindowResize));
  }
}
