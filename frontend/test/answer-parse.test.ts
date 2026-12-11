// V2b step 1: parser robustness tests. All content is invented/neutral —
// never customer data, never copies of live session answers (the sessions/
// test below only asserts structural properties, it does not embed content).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseAnswer, isHeadingLine } from "../src/answer-parse.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");

/** Normalise whitespace + drop bold markers for content-inclusion checks. */
function norm(s: string): string {
  return s.replace(/\*/g, " ").replace(/\s+/g, " ").trim();
}

/** Every line without a known heading must survive in some section body. */
function assertNoTextLoss(input: string, sections: { title: string; body: string }[]): void {
  const joined = norm(sections.map((s) => s.body).join("\n"));
  for (const line of input.split("\n")) {
    if (line.trim().length === 0) continue;
    if (isHeadingLine(line)) continue; // heading lines become section titles
    assert.ok(
      joined.includes(norm(line)),
      `line dropped by parser: ${JSON.stringify(line.slice(0, 80))}`,
    );
  }
}

const IDEAL = [
  "**KISA CEVAP:** Kısa ve net cevap burada.",
  "",
  "**DETAY:**",
  "1. Birinci adım.",
  "2. İkinci adım.",
  "",
  "**MODÜLLER ARASI ETKİ:** Satış maliyet tarafını taşır.",
  "",
  "**ÖNERİM:** İşaretleyiciyi açık bırakın.",
  "",
  "**BELİRSİZ OLANLAR:** Zamanlama doğrulanmadı.",
  "",
  "**KAYNAKLAR:**",
  "- [Kaynak A](https://example.invalid/a)",
  "",
  "Not: bu son satır da görünmeli.",
].join("\n");

test("well-formed answer: all six sections, short answer clean", () => {
  const p = parseAnswer(IDEAL);
  assert.deepEqual(
    p.sections.map((s) => s.title),
    ["KISA CEVAP", "DETAY", "MODÜLLER ARASI ETKİ", "ÖNERİM", "BELİRSİZ OLANLAR", "KAYNAKLAR"],
  );
  assert.notEqual(p.short, null);
  assert.ok(!(p.short ?? "").startsWith("*"), "short answer must not start with **");
  assert.ok((p.short ?? "").includes("Kısa ve net"));
  assert.ok(p.sections[5].body.includes("Not: bu son satır da görünmeli."));
  assertNoTextLoss(IDEAL, p.sections);
});

test("dotless lowercase variants are recognised", () => {
  const t = [
    "kisa cevap: cevap metni",
    "detay: ayrıntı",
    "moduller arasi etki: etki",
    "onerim: oneri",
    "belirsiz olanlar: belirsiz",
    "kaynaklar: - [x](https://example.invalid)",
  ].join("\n");
  const p = parseAnswer(t);
  assert.equal(p.sections.length, 6);
  assert.ok(p.sections.some((s) => s.title === "MODÜLLER ARASI ETKİ"));
  assertNoTextLoss(t, p.sections);
});

test("dotted Turkish headings are recognised", () => {
  const t = ["MODÜLLER ARASI ETKİ: etkiler", "ÖNERİM: öneri", "BELİRSİZ OLANLAR: belirsiz"].join("\n");
  const p = parseAnswer(t);
  assert.deepEqual(
    p.sections.map((s) => s.title),
    ["MODÜLLER ARASI ETKİ", "ÖNERİM", "BELİRSİZ OLANLAR"],
  );
  assert.equal(p.short, null);
});

test("missing sections are simply absent", () => {
  const t = "**KISA CEVAP:** sadece kısa\n\n**KAYNAKLAR:** - [k](https://example.invalid/k)";
  const p = parseAnswer(t);
  assert.deepEqual(p.sections.map((s) => s.title), ["KISA CEVAP", "KAYNAKLAR"]);
  assertNoTextLoss(t, p.sections);
});

test("unknown headings stay in the body as plain text", () => {
  const t = [
    "**DETAY:** gövde metni",
    "## Ekstra Notlar",
    "bu satır gövdede kalmalı",
    "NOT: ayrıca burada",
  ].join("\n");
  const p = parseAnswer(t);
  assert.equal(p.sections.length, 1);
  assert.equal(p.sections[0].title, "DETAY");
  assert.ok(p.sections[0].body.includes("## Ekstra Notlar"));
  assert.ok(p.sections[0].body.includes("NOT: ayrıca burada"));
  assertNoTextLoss(t, p.sections);
});

test("no headings: whole answer renders as one clean markdown section", () => {
  const t = "Başlıksız cevap.\n\nİkinci paragraf **kalın** burada.";
  const p = parseAnswer(t);
  assert.equal(p.sections.length, 1);
  assert.equal(p.sections[0].title, "CEVAP");
  assert.equal(p.sections[0].body, t);
  assert.equal(p.short, null);
});

test("mid-line bold heading splits without dropping the prefix", () => {
  const t = "Önceki cümle burada.**KISA CEVAP:** yeni cevap metni.";
  const p = parseAnswer(t);
  assert.equal(p.sections[0].title, "KISA CEVAP");
  assert.ok((p.short ?? "").includes("yeni cevap metni"));
  assert.ok(!(p.short ?? "").startsWith("*"));
  // the prefix survived (preamble is prepended to the first section)
  assert.ok(p.sections[0].body.includes("Önceki cümle burada."));
});

test("preamble before the first heading is shown", () => {
  const t = "Giriş paragrafı.\n\n**DETAY:** gövde";
  const p = parseAnswer(t);
  assert.ok(p.sections[0].body.includes("Giriş paragrafı."));
});

test("bold markers are stripped from short answers (no leading **)", () => {
  const p = parseAnswer("**KISA CEVAP:**\n**kalın gövde** metni");
  assert.ok(!(p.short ?? "").startsWith("*"));
  assert.ok(!(p.short ?? "").endsWith("*"));
});

// -- V2c: the English heading set (the consultant replies in the requested
// language; the parser must recognise both heading languages). ---------------

const IDEAL_EN = [
  "**SHORT ANSWER:** The short answer here.",
  "",
  "**DETAILS:**",
  "1. First step.",
  "2. Second step.",
  "",
  "**CROSS-MODULE IMPACT:** Carries the cost side.",
  "",
  "**RECOMMENDATION:** Keep the indicator open.",
  "",
  "**UNCERTAINTIES:** Timing not verified.",
  "",
  "**SOURCES:**",
  "- [Source A](https://example.invalid/a)",
  "",
  "Note: this last line must be visible too.",
].join("\n");

test("English heading set parses to the same canonical sections", () => {
  const p = parseAnswer(IDEAL_EN);
  assert.deepEqual(
    p.sections.map((s) => s.id),
    ["short", "details", "impact", "recommendation", "uncertainties", "sources"],
  );
  assert.deepEqual(
    p.sections.map((s) => s.title),
    ["KISA CEVAP", "DETAY", "MODÜLLER ARASI ETKİ", "ÖNERİM", "BELİRSİZ OLANLAR", "KAYNAKLAR"],
  );
  assert.ok(p.short !== null && p.short.includes("The short answer"));
  assert.ok(p.sections[5].body.includes("this last line must be visible too"));
  assertNoTextLoss(IDEAL_EN, p.sections);
});

test("plain English headings (no bold) and hyphen variants are recognised", () => {
  const t = [
    "SHORT ANSWER: short text",
    "DETAILS: detail text",
    "CROSS-MODULE IMPACT: impact text",
    "RECOMMENDATION: do it",
    "UNCERTAINTIES: unclear",
    "SOURCES: - [x](https://example.invalid/x)",
  ].join("\n");
  const p = parseAnswer(t);
  assert.deepEqual(
    p.sections.map((s) => s.id),
    ["short", "details", "impact", "recommendation", "uncertainties", "sources"],
  );
  assertNoTextLoss(t, p.sections);
});

test("markdown-heading prefixes (## KISA CEVAP) are recognised — live TR case", () => {
  // A live Turkish run used "## KISA CEVAP" / "## DETAY" (## prefix); the
  // parser must split on those too.
  // Body prose deliberately avoids starting with a bare heading phrase —
  // line-start heading phrases are headings by the documented tolerance.
  const t = [
    "## KISA CEVAP",
    "Cevap metni burada.",
    "",
    "## DETAY",
    "Açıklama gövdesi burada.",
    "",
    "## SOURCES",
    "- [x](https://example.invalid/x)",
  ].join("\n");
  const p = parseAnswer(t);
  assert.deepEqual(
    p.sections.map((s) => s.id),
    ["short", "details", "sources"],
  );
  assert.ok((p.short ?? "").includes("Cevap metni burada"));
  assertNoTextLoss(t, p.sections);
});

test("English answers without a short answer report short null", () => {
  const p = parseAnswer("**DETAILS:** only details here.");
  assert.equal(p.short, null);
  assert.equal(p.sections[0].id, "details");
});

test("live session answers parse without dropping text (local sessions/ only)", () => {
  const dir = join(REPO, "sessions");
  if (!existsSync(dir)) {
    console.log("sessions/ absent — skipping live-answer check");
    return;
  }
  const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  let checked = 0;
  for (const f of files) {
    let text = "";
    for (const l of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (l.trim().length === 0) continue;
      let e: { type?: string; text?: string };
      try {
        e = JSON.parse(l);
      } catch {
        continue;
      }
      if (e.type === "delta" && typeof e.text === "string") text += e.text;
    }
    if (text.trim().length < 40) continue; // not a final-answer stream
    checked++;
    const p = parseAnswer(text);
    assert.ok(p.sections.length >= 1, `${f}: no sections`);
    assertNoTextLoss(text, p.sections);
    for (const s of p.sections) {
      assert.ok(!(s.title === "KISA CEVAP" && (p.short ?? "").startsWith("*")), `${f}: short starts with **`);
    }
  }
  console.log(`live answers checked: ${checked}`);
});