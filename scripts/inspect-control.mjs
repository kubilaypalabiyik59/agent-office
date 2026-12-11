import { readFileSync } from "node:fs";
const lines = readFileSync("agent-office/samples/raw-stream-1-no-delegation-kb-answer.txt","utf8").split("\n");
const types = {};
let deltaChars = 0;
for (const l of lines) {
  const t = l.trim(); if(!t) continue;
  let o; try { o = JSON.parse(t); } catch { types["<not-json>"]=(types["<not-json>"]??0)+1; continue; }
  types[o.type] = (types[o.type] ?? 0) + 1;
  if (o.type === "delta") deltaChars += (o.text ?? "").length;
}
console.log("no-delegation counts:", JSON.stringify(types), "deltaChars:", deltaChars);
