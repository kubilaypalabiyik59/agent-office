// V2b: minimal, dependency-free markdown renderer for the conversation panel.
// Renders the subset the architect's answers actually use: **bold**, *italic*,
// `code`, [link](url), ### headings, "- " bullets, "1." / "1)" ordered lists
// and paragraphs. Input is HTML-escaped FIRST, so no event/specialist text can
// inject markup; links only accept http(s) URLs.
//
// The block structure is parsed by parseBlocks() — pure, DOM-free, unit-tested
// (test/markdown.test.ts); renderMarkdown() is the thin DOM mapper.

export type Block =
  | { kind: "para"; lines: string[] }
  | { kind: "heading"; level: number; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] };

const BULLET_RE = /^\s*[-*]\s+(.*)$/;
const ORDERED_RE = /^\s*\d{1,3}[.)]\s+(.*)$/;

/** Split markdown text into blocks. Consecutive bullet lines form ONE <ul>,
 *  consecutive numbered lines (1. or 1)) form ONE <ol>; a change of list kind
 *  or any other line ends the list. Blank lines separate paragraphs. */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { kind: "ul" | "ol"; items: string[] } | null = null;

  const flushPara = (): void => {
    if (para.length > 0) blocks.push({ kind: "para", lines: para });
    para = [];
  };
  const flushList = (): void => {
    if (list !== null) blocks.push(list);
    list = null;
  };

  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    const bullet = BULLET_RE.exec(line);
    const ordered = ORDERED_RE.exec(line);
    if (heading) {
      flushPara();
      flushList();
      blocks.push({ kind: "heading", level: Math.min(heading[1].length, 4), text: heading[2] });
    } else if (bullet !== null || ordered !== null) {
      const kind = bullet !== null ? "ul" : "ol";
      const item = (bullet ?? ordered)?.[1] ?? "";
      flushPara();
      if (list === null || list.kind !== kind) {
        flushList();
        list = { kind, items: [] };
      }
      list.items.push(item);
    } else if (line.trim() === "") {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return blocks;
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/** Inline markdown -> escaped HTML string. Order matters (bold before italic). */
function inline(src: string): string {
  let out = esc(src);
  // [text](url) — http(s) only.
  out = out.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (_m, text: string, url: string) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  });
  // Bare URLs.
  out = out.replace(/(^|[\s(])((?:https?:\/\/)[^\s)<]+)/g, (_m, pre: string, url: string) => {
    return `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  return out;
}

/** Render markdown text into a <div> (caller appends it to the DOM). */
export function renderMarkdown(text: string): HTMLElement {
  const root = document.createElement("div");
  root.className = "md";
  for (const block of parseBlocks(text)) {
    switch (block.kind) {
      case "para": {
        const p = document.createElement("p");
        p.innerHTML = inline(block.lines.join(" "));
        root.append(p);
        break;
      }
      case "heading": {
        const h = document.createElement(block.level >= 3 ? "h4" : "h3");
        h.innerHTML = inline(block.text);
        root.append(h);
        break;
      }
      case "ul":
      case "ol": {
        const el = document.createElement(block.kind);
        for (const item of block.items) {
          const li = document.createElement("li");
          li.innerHTML = inline(item);
          el.append(li);
        }
        root.append(el);
        break;
      }
    }
  }
  return root;
}

/** Extract every http(s) URL from markdown/plain text (for source chips). */
export function extractUrls(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const linkRe = /\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g;
  const bareRe = /(^|[\s(])((?:https?:\/\/)[^\s)<]+)/g;
  for (const m of text.matchAll(linkRe)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      out.push(m[1]);
    }
  }
  for (const m of text.matchAll(bareRe)) {
    if (!seen.has(m[2])) {
      seen.add(m[2]);
      out.push(m[2]);
    }
  }
  return out;
}