// Encoding regression test: no tracked source file may contain typical
// mojibake sequences (the signature of files rewritten through PowerShell
// with the wrong code page) or a UTF-8 BOM.
//
// History: frontend/src/office-v1.ts once carried cp1252 mojibake and
// several files carried a BOM (see docs/progress-archive.md, "Encoding
// note"). Patterns below are written as \u escapes so this file itself
// never contains a literal mojibake sequence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, sep } from "node:path";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Files that are historical raw evidence or prose quoting broken bytes are
// out of scope (AGENTS.md rules 6 and 9); generated lockfiles are not source.
const EXCLUDE_DIRS = ["samples/", "sessions/", "docs/"];
const EXCLUDE_FILES = [/package-lock\.json$/];
const SOURCE_EXT = /\.(ts|tsx|js|mjs|cjs|json|html|css|ndjson|jsonl)$/i;

// Typical mojibake signatures (double-encoded UTF-8 read as cp1252):
// U+00C2 (A-circumflex), U+00C3 (A-tilde), U+00E2 U+20AC, U+00F0 U+0178.
// Labels are code point names so this file never contains a literal match.
const MOJIBAKE: Array<[string, string]> = [
  ["\u00C2", "U+00C2"],
  ["\u00C3", "U+00C3"],
  ["\u00E2\u20AC", "U+00E2 U+20AC"],
  ["\u00F0\u0178", "U+00F0 U+0178"],
];

function trackedSourceFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "-z"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  return out
    .split("\0")
    .filter(Boolean)
    .filter((f) => SOURCE_EXT.test(f))
    .filter((f) => !EXCLUDE_DIRS.some((d) => f.startsWith(d)))
    .filter((f) => !EXCLUDE_FILES.some((re) => re.test(f)))
    .map((f) => resolve(repoRoot, f));
}

test("tracked source files contain no mojibake sequences", () => {
  const problems: string[] = [];
  for (const file of trackedSourceFiles()) {
    const text = readFileSync(file, "utf8");
    for (const [seq, label] of MOJIBAKE) {
      if (text.includes(seq)) {
        problems.push(`${file.slice(repoRoot.length + 1)}: contains ${label}`);
      }
    }
  }
  assert.deepEqual(problems, [], "mojibake found — restore clean UTF-8");
});

test("tracked source files have no UTF-8 BOM", () => {
  const problems: string[] = [];
  for (const file of trackedSourceFiles()) {
    const head = readFileSync(file).subarray(0, 3);
    if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) {
      problems.push(file.slice(repoRoot.length + 1));
    }
  }
  assert.deepEqual(problems, [], "BOM found — rewrite the file without one");
});

test("the overlay glyphs in office-v1.ts are real characters again", () => {
  // Guards the specific user-visible bug: the overlay rendered its timer,
  // separator and emoji as cp1252 mojibake instead of the real glyphs.
  const file = resolve(repoRoot, "frontend" + sep + "src" + sep + "office-v1.ts");
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes("\u23F1"), "missing ⏱ glyph");
  assert.ok(text.includes("\u00B7"), "missing · separator");
  assert.ok(text.includes("\u00A7"), "missing § reference");
});