// Lists in answer sections must render as real lists, never as one run-in
// paragraph ("1. ... 2. ... 3."). Covers the pure block parser (parseBlocks)
// and, via a minimal DOM shim, the renderer (renderMarkdown).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBlocks, renderMarkdown, extractUrls } from "../src/markdown.ts";

// -- parseBlocks ----------------------------------------------------------------

test("numbered items become ONE ol block, not a run-in paragraph", () => {
  const blocks = parseBlocks("1. first item\n2. second item\n3. third item");
  assert.deepEqual(blocks, [
    { kind: "ol", items: ["first item", "second item", "third item"] },
  ]);
});

test("parenthesised numbering (1)) is an ordered list too", () => {
  const blocks = parseBlocks("1) alpha\n2) beta");
  assert.deepEqual(blocks, [{ kind: "ol", items: ["alpha", "beta"] }]);
});

test("bulleted items become ONE ul block", () => {
  const blocks = parseBlocks("- alpha\n- beta\n* gamma");
  assert.deepEqual(blocks, [{ kind: "ul", items: ["alpha", "beta", "gamma"] }]);
});

test("a list after prose keeps both (paragraph, then list)", () => {
  const blocks = parseBlocks("Intro sentence.\n1. one\n2. two");
  assert.deepEqual(blocks, [
    { kind: "para", lines: ["Intro sentence."] },
    { kind: "ol", items: ["one", "two"] },
  ]);
});

test("a change of list kind ends the previous list", () => {
  const blocks = parseBlocks("1. one\n2. two\n- a\n- b");
  assert.deepEqual(blocks, [
    { kind: "ol", items: ["one", "two"] },
    { kind: "ul", items: ["a", "b"] },
  ]);
});

test("a blank line ends a list even without a new list starting", () => {
  const blocks = parseBlocks("1. one\n\nplain text");
  assert.deepEqual(blocks, [
    { kind: "ol", items: ["one"] },
    { kind: "para", lines: ["plain text"] },
  ]);
});

test("headings and paragraphs stay intact around lists", () => {
  const blocks = parseBlocks("## DETAY\n\n**KISA CEVAP:** text\n1. a\n2. b");
  assert.deepEqual(blocks, [
    { kind: "heading", level: 2, text: "DETAY" },
    { kind: "para", lines: ["**KISA CEVAP:** text"] },
    { kind: "ol", items: ["a", "b"] },
  ]);
});

test("indented list items are still list items", () => {
  const blocks = parseBlocks("  1. nested-looking one\n  2. nested-looking two");
  assert.deepEqual(blocks, [{ kind: "ol", items: ["nested-looking one", "nested-looking two"] }]);
});

test("a line that merely contains numbers is prose, not a list", () => {
  const blocks = parseBlocks("The order was 1. confirmed on Friday.");
  assert.deepEqual(blocks, [{ kind: "para", lines: ["The order was 1. confirmed on Friday."] }]);
});

// -- renderMarkdown (minimal DOM shim — the real DOM is a browser-only dep) ----

interface FakeEl {
  tagName: string;
  className: string;
  innerHTML: string;
  children: FakeEl[];
}

function fakeEl(tagName: string): FakeEl {
  return { tagName, className: "", innerHTML: "", children: [], append(...kids: FakeEl[]) {
    this.children.push(...kids);
  } };
}

function withFakeDocument<T>(fn: () => T): T {
  const saved = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElement: (tagName: string) => fakeEl(tagName),
  };
  try {
    return fn();
  } finally {
    (globalThis as { document?: unknown }).document = saved;
  }
}

test("renderer emits a real <ol> for numbered items (regression: run-in paragraph)", () => {
  const root = withFakeDocument(() => renderMarkdown("1. one\n2. two\n3. three"));
  assert.equal(root.className, "md");
  assert.equal(root.children.length, 1);
  const ol = root.children[0];
  assert.equal(ol.tagName, "ol");
  assert.equal(ol.children.length, 3);
  assert.equal(ol.children[0].tagName, "li");
  assert.equal(ol.children[2].innerHTML, "three");
});

test("renderer emits a real <ul> for bullets and escapes inline content", () => {
  const root = withFakeDocument(() => renderMarkdown("- <b>x</b> & **bold**"));
  const ul = root.children[0];
  assert.equal(ul.tagName, "ul");
  assert.equal(ul.children.length, 1);
  const li = ul.children[0];
  assert.ok(li.innerHTML.includes("&lt;b&gt;x&lt;/b&gt; &amp;"));
  assert.ok(li.innerHTML.includes("<strong>bold</strong>"));
});

test("renderer keeps links inside list items functional", () => {
  const root = withFakeDocument(() =>
    renderMarkdown("- [Docs](https://learn.microsoft.com/example/x)"),
  );
  const li = root.children[0].children[0];
  assert.ok(li.innerHTML.includes('<a href="https://learn.microsoft.com/example/x"'));
});

// -- extractUrls regression (unchanged behaviour) --------------------------------

test("extractUrls still finds markdown links and bare URLs", () => {
  const urls = extractUrls(
    "- [Docs](https://learn.microsoft.com/example/a)\nsee https://learn.microsoft.com/example/b",
  );
  assert.deepEqual(urls, [
    "https://learn.microsoft.com/example/a",
    "https://learn.microsoft.com/example/b",
  ]);
});