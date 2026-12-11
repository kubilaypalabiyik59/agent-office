// replay.ts — pure helpers for replaying captured/synthetic raw Strata
// streams (office-v2-design.md V1a). Kept free of I/O and server state so
// the parsing/pace logic is unit-testable; server.ts owns the actual feeding.

export interface ReplayLine {
  /** The trimmed raw line, ready to feed to StreamTranslator. */
  raw: string;
  /** Raw Strata event type (or "question" for synthetic question records). */
  type: string;
  /** Fixture timestamp in ms epoch, when the line carries one ("at"). */
  at?: number;
}

/** Parse a replay file into lines; blank and non-JSON lines are skipped. */
export function parseReplayLines(content: string): ReplayLine[] {
  const out: ReplayLine[] = [];
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: { type?: unknown; at?: unknown };
    try {
      parsed = JSON.parse(trimmed) as { type?: unknown; at?: unknown };
    } catch {
      continue; // skip non-JSON lines
    }
    if (typeof parsed.type !== "string") continue;
    const at = typeof parsed.at === "number" ? parsed.at : undefined;
    out.push({ raw: trimmed, type: parsed.type, at });
  }
  return out;
}

/**
 * The question text of a replay file: the first synthetic "question" record.
 * Synthetic cross-module demo files carry one so the run's question (and the
 * broadcast question event) matches the fixture instead of a placeholder.
 * Returns null when the file has no question record (e.g. the historical
 * delegation capture).
 */
export function extractReplayQuestion(content: string): string | null {
  for (const line of parseReplayLines(content)) {
    if (line.type !== "question") continue;
    try {
      const text = (JSON.parse(line.raw) as { text?: unknown }).text;
      if (typeof text === "string" && text.trim().length > 0) return text.trim();
    } catch {
      // unreachable (parseReplayLines already validated JSON); stay defensive
    }
  }
  return null;
}

// Upper bound for one pacing sleep, so a sparse fixture (a large gap between
// two lines) cannot stall a replay for minutes on a single step.
export const REPLAY_PACE_CAP_MS = 2500;

/**
 * How long to sleep after feeding `lines[index]` when the fixture carries
 * timestamps: the gap to the previous line, clamped to REPLAY_PACE_CAP_MS.
 * Returns null when either line lacks "at" — the caller then falls back to
 * the per-type sleeps used by the historical captures.
 */
export function replayPaceMs(lines: ReplayLine[], index: number): number | null {
  const cur = lines[index];
  const prev = index > 0 ? lines[index - 1] : undefined;
  if (!cur || cur.at === undefined || prev === undefined || prev.at === undefined) return null;
  return Math.max(0, Math.min(cur.at - prev.at, REPLAY_PACE_CAP_MS));
}