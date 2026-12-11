import { readFileSync } from "node:fs";
const lines = readFileSync("agent-office/samples/raw-stream-1.txt","utf8").split("\n");
let deltaChars = 0, reasoningCount = 0;
const types = {};
for (const l of lines) {
  const t = l.trim(); if(!t) continue;
  let o; try { o = JSON.parse(t); } catch { continue; }
  types[o.type] = (types[o.type] ?? 0) + 1;
  if (o.type === "delta") deltaChars += (o.text ?? "").length;
  if (o.type === "reasoning") reasoningCount++;
  if (o.type === "agent" && o.agent?.status === "completed") {
    const d = o.agent.description ?? "";
    console.log(`completed ${o.agent.name}: descLen=${d.length} hasCONFIDENCE=${/CONFIDENCE/i.test(d)}`);
    console.log("  tail:", d.slice(-300));
  }
}
console.log("delta total chars:", deltaChars, "reasoning events:", reasoningCount);
console.log("type counts:", JSON.stringify(types));
