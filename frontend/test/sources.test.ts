// V2c: source chips must show the page title, never the raw URL, with the
// URL kept as link + tooltip. These tests cover the pure label resolution
// (the DOM part is a one-liner in conversation.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { sourceTitleMap, resolveSourceLabel } from "../src/sources.ts";

const URL = "https://learn.microsoft.com/example/direct-delivery-overview";

test("sourceTitleMap collects url -> title from fetch events", () => {
  const map = sourceTitleMap([
    { type: "question" },
    { type: "tool_call", url: URL, title: "Direct delivery overview" },
    { type: "tool_call", url: "https://example.com/other" }, // no title yet
    { type: "tool_call", url: "https://example.com/blank", title: "   " },
    { type: "tool_title", callId: "x", title: "ignored" },
  ]);
  assert.equal(map.size, 1);
  assert.equal(map.get(URL), "Direct delivery overview");
});

test("markdown title wins when it is a real title", () => {
  const titles = new Map([[URL, "Direct delivery overview"]]);
  assert.equal(resolveSourceLabel("Direct Delivery (learn)", URL, titles), "Direct Delivery (learn)");
});

test("event title is used when the markdown label is empty or the URL", () => {
  const titles = new Map([[URL, "Direct delivery overview"]]);
  assert.equal(resolveSourceLabel("", URL, titles), "Direct delivery overview");
  assert.equal(resolveSourceLabel(undefined, URL, titles), "Direct delivery overview");
  assert.equal(resolveSourceLabel(URL, URL, titles), "Direct delivery overview");
  assert.equal(resolveSourceLabel("  ", URL, titles), "Direct delivery overview");
});

test("URL is the last resort when no title exists anywhere", () => {
  assert.equal(resolveSourceLabel(undefined, URL, new Map()), URL);
  assert.equal(resolveSourceLabel("", URL, new Map()), URL);
});

test("labels are trimmed", () => {
  const titles = new Map([[URL, "  Padded title  "]]);
  assert.equal(resolveSourceLabel(undefined, URL, titles), "Padded title");
  assert.equal(resolveSourceLabel("  Padded md  ", URL, new Map()), "Padded md");
});