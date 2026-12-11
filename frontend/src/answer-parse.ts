// V2b (step 1 fixes): robust parsing of the architect's ANSWER FORMAT
// (workspace AGENTS.md). Pure + DOM-free so the unit tests can run it under
// `node --test` without a browser.
//
// Tolerance rules (Kubi review):
//  - headings are case-insensitive and accept Turkish characters with and
//    without diacritics (MODÜLLER/MODULLER, ÖNERİM/ONERIM, KİSA/KISA, ...);
//  - ** bold markers and colons around a heading are optional;
//  - a heading may start a line, or appear mid-line when it is BOLDed
//    (**KISA CEVAP:** after a sentence — seen in a live run);
//  - unknown headings are ordinary text and stay in the surrounding body;
//  - if no known heading is found, the whole answer renders as ONE clean
//    markdown section ("CEVAP") — no text is ever dropped, and anything
//    outside known sections is still shown (preamble is prepended to the
//    first section).

export interface AnswerSection {
  /** Stable section id (short/details/impact/recommendation/uncertainties/
   *  sources, or "answer" for the no-heading fallback). V2c: the UI uses it
   *  to translate the heading; `title` stays the canonical TR label. */
  id: string;
  title: string;
  body: string;
}

export interface ParsedAnswer {
  /** KISA CEVAP / SHORT ANSWER body when the answer carries the canonical
   *  format, else null. */
  short: string | null;
  sections: AnswerSection[];
}

/** Canonical sections, in the order the format lists them. V2c: every section
 *  accepts BOTH heading languages — the Turkish canonical title and the
 *  English equivalent (KISA CEVAP / SHORT ANSWER, DETAY / DETAILS,
 *  MODÜLLER ARASI ETKİ / CROSS-MODULE IMPACT, ÖNERİM / RECOMMENDATION,
 *  BELİRSİZ OLANLAR / UNCERTAINTIES, KAYNAKLAR / SOURCES). Matching runs
 *  against the folded variants (see flat()). */
const KEYS: ReadonlyArray<{ id: string; title: string; folded: readonly string[] }> = [
  { id: "short", title: "KISA CEVAP", folded: ["kisa cevap", "short answer"] },
  { id: "details", title: "DETAY", folded: ["detay", "details"] },
  { id: "impact", title: "MODÜLLER ARASI ETKİ", folded: ["moduller arasi etki", "cross module impact"] },
  { id: "recommendation", title: "ÖNERİM", folded: ["onerim", "recommendation"] },
  { id: "uncertainties", title: "BELİRSİZ OLANLAR", folded: ["belirsiz olanlar", "uncertainties"] },
  { id: "sources", title: "KAYNAKLAR", folded: ["kaynaklar", "sources"] },
];

// Length-preserving fold: Turkish diacritics collapse onto their base letter
// (İ/ı/I -> i, Ü/ü -> u, ...), bold markers become spaces. Length preservation
// keeps indices valid on the ORIGINAL line, so a fold-space match can be
// translated back to a slice of the raw text.
const FOLD: Record<string, string> = {
  İ: "i",
  ı: "i",
  I: "i",
  Ü: "u",
  ü: "u",
  Ö: "o",
  ö: "o",
  Ğ: "g",
  ğ: "g",
  Ş: "s",
  ş: "s",
  Ç: "c",
  ç: "c",
  "*": " ",
  // V2c: a hyphen folds to a space so "CROSS-MODULE IMPACT" matches the
  // folded key "cross module impact" (length-preserving, like the others).
  "-": " ",
};

function flat(line: string): string {
  let out = "";
  for (const ch of line) out += FOLD[ch] ?? ch.toLowerCase();
  return out;
}

/** Regex for one folded key: flexible spacing, an optional markdown heading
 *  prefix ("## KISA CEVAP" — seen in a live TR run), an optional colon, and
 *  a boundary so "detay" does not match "detaylı". */
function keyRegex(folded: string, anchors: boolean): RegExp {
  const body = [...folded]
    .map((c) => (c === " " ? "\\s+" : c))
    .join("\\s*");
  const tail = "\\s*:?(?=\\s|$)";
  const prefix = anchors ? "^\\s*(?:#{1,6}\\s*)?" : "";
  return new RegExp(`${prefix}${body}${tail}`, "g");
}

/** One regex per folded variant, each tagged with its section index. */
const ANY_RES: ReadonlyArray<{ re: RegExp; key: number }> = KEYS.flatMap((k, key) =>
  k.folded.map((folded) => ({ re: new RegExp(keyRegex(folded, false).source, "g"), key })),
);

interface HeadingHit {
  idx: number;
  /** Index into the raw line where the section body starts. */
  at: number;
  /** Index into the raw line where the heading token itself starts. */
  headingStart: number;
}

function findHeading(line: string): HeadingHit | null {
  const fl = flat(line);
  // 1. heading at the start of the line (bold/colon optional), any language.
  for (let key = 0; key < KEYS.length; key++) {
    for (const folded of KEYS[key].folded) {
      const m = new RegExp(keyRegex(folded, true).source, "").exec(fl);
      if (m !== null) return { idx: key, at: skipNoise(line, m[0].length), headingStart: 0 };
    }
  }
  // 2. bolded heading mid-line (**KEY:** after a sentence). Only accepted
  //    when the raw line actually bolds it, so prose can never trip a split.
  for (const { re, key } of ANY_RES) {
    const scanner = new RegExp(re.source, "g");
    let m: RegExpExecArray | null;
    while ((m = scanner.exec(fl)) !== null) {
      const at = m.index;
      if (at > 0 && line[at - 1] === "*" && line[at - 2] === "*") {
        return { idx: key, at: skipNoise(line, at + m[0].length), headingStart: at - 2 };
      }
    }
  }
  return null;
}

/** True when a known section heading occurs on this line (line-start with
 *  optional bold/colon, or bolded mid-line). Used by the unit tests to know
 *  which lines turn into section titles instead of staying in a body. */
export function isHeadingLine(line: string): boolean {
  return findHeading(line) !== null;
}

/** Skip stray bold markers / spaces left between a heading and its body. */
function skipNoise(line: string, from: number): number {
  let at = from;
  while (at < line.length && (line[at] === "*" || line[at] === " " || line[at] === "\t")) at++;
  return at;
}

/** Strip leading/trailing bold markers + whitespace from a section body. */
function trimBold(s: string): string {
  return s.replace(/^[*\s]+/, "").replace(/[*\s]+$/, "");
}

/** Split the final answer into the canonical sections. Answers without any
 *  known heading render as one "CEVAP" section — never a wall of raw
 *  markdown, never a dropped paragraph. */
export function parseAnswer(text: string): ParsedAnswer {
  const lines = text.split("\n");
  const sections: AnswerSection[] = [];
  const preamble: string[] = [];
  let cur: AnswerSection | null = null;

  for (const line of lines) {
    const hit = findHeading(line);
    if (hit === null) {
      if (cur !== null) cur.body += "\n" + line;
      else preamble.push(line);
      continue;
    }
    // A mid-line heading splits its own line: the prefix stays with the
    // previous section (or the preamble) so no text is lost. flat() is
    // length-preserving, so hit.at indexes the raw line directly.
    if (hit.headingStart > 0) {
      const pre = line.slice(0, hit.headingStart).trim();
      if (pre.length > 0) {
        if (cur !== null) cur.body += "\n" + pre;
        else preamble.push(pre);
      }
    }
    if (cur !== null) sections.push(cur);
    cur = { id: KEYS[hit.idx].id, title: KEYS[hit.idx].title, body: line.slice(hit.at) };
  }
  if (cur !== null) sections.push(cur);

  if (sections.length === 0) {
    return { short: null, sections: [{ id: "answer", title: "CEVAP", body: text }] };
  }

  const pre = preamble.join("\n").trim();
  if (pre.length > 0) {
    sections[0] = { ...sections[0], body: `${pre}\n${sections[0].body}` };
  }

  const shortSec = sections.find((s) => s.id === "short");
  return {
    short: shortSec === undefined ? null : trimBold(shortSec.body),
    sections,
  };
}