// Phase 1 probe: send one question to the local Strata host and capture the
// RAW event stream to samples/raw-stream-1.txt. Zero dependencies (Node >= 18).
//
// Usage: node probe-strata.mjs "<question>" [outputFile]
//
// How it works (discovered 2026-12-09 by inspecting the Strata web UI bundle):
//   1. GET  http://127.0.0.1:47831/          -> read <meta name="strata-token">
//   2. POST http://127.0.0.1:47831/api/chat/stream   (NDJSON response stream)
//      headers: x-strata-token, content-type: application/json
//      body:    { sessionId, workspaceId, message, history, mode }
//
// The token is NEVER printed and never written to the output file.

import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = process.env.STRATA_HOST ?? "http://127.0.0.1:47831";
const WORKSPACE_ID = process.env.STRATA_WORKSPACE;
if (!WORKSPACE_ID) {
  console.error("set STRATA_WORKSPACE to your Strata workspace id (see .env.example)");
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const question = process.argv[2];
const outFile = resolve(here, process.argv[3] ?? "raw-stream-1.txt");

if (!question) {
  console.error('Usage: node probe-strata.mjs "<question>" [outputFile]');
  process.exit(1);
}

async function getToken() {
  const res = await fetch(`${HOST}/`);
  if (!res.ok) throw new Error(`GET / failed: ${res.status}`);
  const html = await res.text();
  const m = html.match(/<meta name="strata-token" content="([^"]+)"/);
  if (!m) throw new Error("strata-token meta tag not found - is the host up?");
  return m[1];
}

function newSessionId() {
  // UI sessions look like "s_xxxxxxxxxxx" (s_ + 11 chars).
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (const b of randomBytes(11)) id += alphabet[b % alphabet.length];
  return `s_${id}`;
}

const token = await getToken();
const sessionId = newSessionId();
console.log(`host=${HOST} workspace=${WORKSPACE_ID} session=${sessionId}`);
console.log(`question: ${question}`);
console.log(`writing raw stream to ${outFile}`);

const res = await fetch(`${HOST}/api/chat/stream`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-strata-token": token,
    "x-strata-client": "agent-office-probe",
  },
  body: JSON.stringify({
    sessionId,
    workspaceId: WORKSPACE_ID,
    message: question,
    history: [],
    mode: "manual",
  }),
});

if (!res.ok || !res.body) {
  const text = await res.text().catch(() => "");
  console.error(`POST /api/chat/stream failed: ${res.status} ${text.slice(0, 300)}`);
  process.exit(1);
}

// Write every byte of the raw response straight to the file.
const chunks = [];
const decoder = new TextDecoder();
const reader = res.body.getReader();
let lines = 0;
let pending = "";
for (;;) {
  const { done, value } = await reader.read();
  if (done) break;
  chunks.push(Buffer.from(value));
  pending += decoder.decode(value, { stream: true });
  const parts = pending.split("\n");
  pending = parts.pop() ?? "";
  lines += parts.length;
  process.stdout.write(`\rreceived ${lines} lines, ${(Buffer.concat(chunks).length / 1024).toFixed(1)} KiB`);
}
if (pending.trim()) lines += 1;

writeFileSync(outFile, Buffer.concat(chunks));
console.log(`\ndone: ${lines} lines written to ${outFile}`);

// Quick summary of stream event types for the Phase 1 report.
const text = Buffer.concat(chunks).toString("utf8");
const types = {};
for (const line of text.split("\n")) {
  const t = line.trim();
  if (!t) continue;
  try {
    const o = JSON.parse(t);
    const key = o.type ?? o.kind ?? "<no-type>";
    types[key] = (types[key] ?? 0) + 1;
  } catch {
    types["<not-json>"] = (types["<not-json>"] ?? 0) + 1;
  }
}
console.log("event types seen:", JSON.stringify(types, null, 2));