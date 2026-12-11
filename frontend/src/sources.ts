// V2c: pure helpers for the answer card's source chips. Kept DOM-free so
// they can be unit-tested in node (frontend/test/sources.test.ts).
//
// A source chip shows the PAGE TITLE — never the raw URL — with the URL kept
// as the link target and tooltip. The title comes from (in priority order):
//   1. the KAYNAKLAR markdown's own label, when it is a real title
//      ([Some Page](https://...)),
//   2. the fetch event's title (the backend's tool_title event, merged into
//      the tool_call event by the store),
//   3. the URL itself (last resort — older streams have no titles).

/** Minimal shape needed from events: a tool_call with url/title, anything else. */
export interface SourceEventLike {
  type: string;
  url?: string;
  title?: string;
}

/** Map of URL -> page title from the thread's fetch events. Later titles
 *  win (a done pair always arrives after the running pair). */
export function sourceTitleMap(events: readonly SourceEventLike[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const ev of events) {
    if (ev.type !== "tool_call" || ev.url === undefined || ev.title === undefined) continue;
    if (ev.title.trim().length > 0) map.set(ev.url, ev.title.trim());
  }
  return map;
}

/** True when a markdown label is a usable title (not empty, not the URL
 *  itself, not something that is just the URL's hostname). */
function isUsableLabel(label: string, url: string): boolean {
  const t = label.trim();
  if (t.length === 0 || t === url) return false;
  return true;
}

/** Resolve the chip label for one source URL. */
export function resolveSourceLabel(
  mdLabel: string | undefined,
  url: string,
  titles: ReadonlyMap<string, string>,
): string {
  if (mdLabel !== undefined && isUsableLabel(mdLabel, url)) return mdLabel.trim();
  const fromEvent = titles.get(url)?.trim();
  if (fromEvent !== undefined && fromEvent.length > 0) return fromEvent;
  return url;
}