import { readFileSync } from "node:fs";
const lines = readFileSync("agent-office/samples/raw-stream-1.txt","utf8").split("\n");
const seen = new Set();
const out = {};
function keep(key, obj, max=900) { if (!seen.has(key)) { seen.add(key); out[key] = JSON.stringify(obj).slice(0,max); } }
for (const l of lines) {
  const t = l.trim(); if(!t) continue;
  let o; try { o = JSON.parse(t); } catch { continue; }
  switch (o.type) {
    case "start": keep("start", o, 400); break;
    case "status": keep("status:"+JSON.stringify(o).slice(0,80), o, 300); break;
    case "agent": {
      const a = o.agent;
      keep(`agent-full:${a.id}`, o, 1200);           // full first event incl. all fields
      keep(`agent-${a.id}-${a.status}`, o, 1400);     // one per status
      break;
    }
    case "agent-tool": {
      const tool = o.tool;
      const base = tool.id.includes(":") ? tool.id.split(":")[1] : tool.id;
      keep(`tool-full:${tool.name}:${base}`, o, 1100);
      break;
    }
    case "delta": keep("delta", o, 300); break;
    case "done": keep("done", o, 500); break;
    case "stats": keep("stats", o, 400); break;
  }
}
for (const [k,v] of Object.entries(out)) console.log(`### ${k}\n${v}\n`);
