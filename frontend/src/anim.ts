// Per-character animation queue (design doc §5).
//
// Ground rule: NEVER animate anything that did not happen in the event
// stream. Every job therefore carries the source event's type and "at";
// jobs without one must not exist (the V1c debug log proves it).
//
// FIFO per character. Superseded walks collapse in place (a newer walk
// replaces the oldest still-pending walk). The playback rate follows the
// queue depth so a burst of events plays in order but visibly faster:
// rate = clamp(1 + 0.25 * (depth - 1), 1, 2.5), applied to clip playback
// and walk speed together.

export interface AnimJob {
  /** Job discriminator, e.g. "walk" | "beat" | "post-card" | … */
  kind: string;
  /** Kind-specific data; always present, shape depends on kind. */
  payload: Record<string, unknown>;
  /** OfficeEvent type this job was enqueued from. Never empty. */
  eventType: string;
  /** The source event's "at" (ms epoch). Never NaN. */
  eventAt: number;
  /** Wall-clock enqueue time (queue bookkeeping, not the event time). */
  enqueuedAt: number;
}

/** Design §5 speed-up: queue depth drives one rate for clips AND walk speed. */
export function queueRate(depth: number): number {
  return Math.min(2.5, Math.max(1, 1 + 0.25 * (depth - 1)));
}

export class AnimQueue {
  readonly charId: string;
  private readonly jobs: AnimJob[] = [];
  private readonly now: () => number;

  constructor(charId: string, now: () => number = () => Date.now()) {
    this.charId = charId;
    this.now = now;
  }

  /** Pending jobs only — the running job is owned by the scene, not here. */
  get depth(): number {
    return this.jobs.length;
  }

  /** Playback/walk rate implied by the current queue depth (design §5). */
  get rate(): number {
    return queueRate(this.jobs.length);
  }

  head(): AnimJob | null {
    return this.jobs[0] ?? null;
  }

  /**
   * Enqueue a job. A walk job supersedes the oldest still-pending walk
   * (collapse in place, design §5); everything else appends FIFO.
   */
  enqueue(job: Omit<AnimJob, "enqueuedAt">): AnimJob {
    const full: AnimJob = { ...job, enqueuedAt: this.now() };
    if (full.kind === "walk") {
      const idx = this.jobs.findIndex((j) => j.kind === "walk");
      if (idx >= 0) {
        this.jobs[idx] = full;
        return full;
      }
    }
    this.jobs.push(full);
    return full;
  }

  dequeue(): AnimJob | null {
    return this.jobs.shift() ?? null;
  }

  /** Remove every pending job matching pred; returns how many were removed.
   *  (V2a: an answer supersedes the walk-home job its done status queued.) */
  removeIf(pred: (job: AnimJob) => boolean): number {
    let removed = 0;
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      if (pred(this.jobs[i])) {
        this.jobs.splice(i, 1);
        removed++;
      }
    }
    return removed;
  }

  /** All pending jobs (copy) — used by the debug log. */
  snapshot(): AnimJob[] {
    return [...this.jobs];
  }

  clear(): void {
    this.jobs.length = 0;
  }
}