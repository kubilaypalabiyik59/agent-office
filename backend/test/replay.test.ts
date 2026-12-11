// Unit tests for the replay helpers (V1a). Run with: node --test test/

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REPLAY_PACE_CAP_MS,
  extractReplayQuestion,
  parseReplayLines,
  replayPaceMs,
} from "../src/replay.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO_FIXTURE = join(HERE, "..", "..", "fixtures", "replay", "demo-cross-module.jsonl");

test("parseReplayLines skips blanks and non-JSON, keeps type + at", () => {
  const lines = parseReplayLines(
    [
      '{"type":"status","phase":"starting","at":100}',
      "",
      "not json",
      '{"type":"question","text":"q","at":200}',
      '   {"type":"done"}   ',
      '{"noType":true}',
    ].join("\n"),
  );
  assert.deepEqual(lines, [
    { raw: '{"type":"status","phase":"starting","at":100}', type: "status", at: 100 },
    { raw: '{"type":"question","text":"q","at":200}', type: "question", at: 200 },
    { raw: '{"type":"done"}', type: "done", at: undefined },
  ]);
});

test("extractReplayQuestion returns the first question text, else null", () => {
  assert.equal(
    extractReplayQuestion('{"type":"status"}\n{"type":"question","text":"  How does X work? "}')
    ,
    "How does X work?",
  );
  assert.equal(extractReplayQuestion('{"type":"question","text":""}'), null);
  // Historical captures have no question record.
  assert.equal(extractReplayQuestion('{"type":"status","phase":"starting"}'), null);
  assert.equal(extractReplayQuestion("garbage\n\n"), null);
});

test("replayPaceMs follows fixture timestamps, capped, null without them", () => {
  const lines = parseReplayLines(
    [
      '{"type":"question","at":1000}',
      '{"type":"status","at":4000}', // 3 s gap -> capped
      '{"type":"status","at":5500}', // 1.5 s gap -> as is
    ].join("\n"),
  );
  assert.equal(replayPaceMs(lines, 0), null); // first line: no previous
  assert.equal(replayPaceMs(lines, 1), REPLAY_PACE_CAP_MS);
  assert.equal(replayPaceMs(lines, 2), 1500);

  // No timestamps -> fallback signalling (caller uses per-type sleeps).
  const legacy = parseReplayLines('{"type":"status"}\n{"type":"agent"}');
  assert.equal(replayPaceMs(legacy, 0), null);
  assert.equal(replayPaceMs(legacy, 1), null);

  // Out-of-order (negative gap) clamps to 0, never negative.
  const reversed = parseReplayLines('{"type":"status","at":500}\n{"type":"status","at":100}');
  assert.equal(replayPaceMs(reversed, 1), 0);
});

test("demo fixture: parses, carries a question, timestamps span ~3 minutes", () => {
  const content = readFileSync(DEMO_FIXTURE, "utf8");
  const lines = parseReplayLines(content);
  assert.ok(lines.length >= 30, "fixture should have a realistic number of events");

  const question = extractReplayQuestion(content);
  assert.ok(question && question.length > 10, "fixture must carry a question record");

  const stamped = lines.filter((l) => l.at !== undefined);
  assert.equal(stamped.length, lines.length, "every line should carry a timestamp");
  const span = (stamped[stamped.length - 1].at as number) - (stamped[0].at as number);
  assert.ok(span >= 150_000 && span <= 240_000, `span ~3 minutes, got ${span} ms`);

  // Monotonically non-decreasing timestamps.
  for (let i = 1; i < stamped.length; i++) {
    assert.ok((stamped[i].at as number) >= (stamped[i - 1].at as number), "timestamps sorted");
  }

  // Pace simulation: total playback time is bounded (gaps capped per line).
  let total = 0;
  for (let i = 1; i < lines.length; i++) total += replayPaceMs(lines, i) ?? 0;
  assert.ok(total <= (lines.length - 1) * REPLAY_PACE_CAP_MS);
});