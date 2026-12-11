// Live-capture the RAW Strata NDJSON stream to a file as events arrive.
// Usage: node capture-raw.mjs "<question>" <outFile>
// Token is never printed or written.
import { appendFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const HOST = process.env.STRATA_HOST ?? "http://127.0.0.1:47831";
const WORKSPACE_ID = process.env.STRATA_WORKSPACE;
if (!WORKSPACE_ID) {
  console.error("set STRATA_WORKSPACE to your Strata workspace id (see .env.example)");
  process.exit(1);
}
const question = process.argv[2];
const outFile = process.argv[3];
if (!question || !outFile) {
  console.error('Usage: node capture-raw.mjs "<question>" <outFile>');
  process.exit(1);
}
writeFileSync(outFile, "");

const res0 = await fetch(`${HOST}/`);
const html = await res0.text();
const token = html.match(/<meta name="strata-token" content="([^"]+)"/)?.[1];
if (!token) { console.error("no token"); process.exit(1); }

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
let id = "";
for (const b of randomBytes(11)) id += alphabet[b % alphabet.length];
const sessionId = `s_${id}`;
console.log(`session=${sessionId} workspace=${WORKSPACE_ID}`);

const res = await fetch(`${HOST}/api/chat/stream`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-strata-token": token, "x-strata-client": "agent-office-capture" },
  body: JSON.stringify({ sessionId, workspaceId: WORKSPACE_ID, message: question, history: [], mode: "manual" }),
});
if (!res.ok || !res.body) { console.error(`stream failed: ${res.status}`); process.exit(1); }

const reader = res.body.getReader();
const dec = new TextDecoder();
let buf = "";
let count = 0;
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  buf += dec.decode(value, { stream: true });
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    appendFileSync(outFile, line + "\n");
    count++;
    // print a compact trace of event types as they arrive
    try { const j = JSON.parse(line); const t = j.type ?? "?";
      const extra = j.status ? `:${j.status}` : j.name ? `:${j.name}` : "";
      console.log(`#${count} ${t}${extra}`);
    } catch { console.log(`#${count} (unparsed)`); }
  }
}
console.log(`DONE ${count} events -> ${outFile}`);