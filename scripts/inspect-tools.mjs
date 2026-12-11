import { readFileSync } from "node:fs";
for (const f of ["agent-office/samples/raw-stream-1.txt","agent-office/samples/raw-stream-1-no-delegation-kb-answer.txt"]) {
  const lines = readFileSync(f,"utf8").split("\n");
  const tools = new Map();
  const agents = new Map(); // id -> {name, states:[], firstQueuedDesc, completedDesc}
  for (const l of lines) {
    const t = l.trim(); if(!t) continue;
    let o; try { o = JSON.parse(t); } catch { continue; }
    if (o.type === "agent-tool" && o.tool) {
      const rec = tools.get(o.tool.name) ?? {count:0, sampleId:o.tool.id, states:new Set(), childIds:new Set()};
      rec.count++;
      if (o.tool.state) rec.states.add(o.tool.state);
      const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):/.exec(o.tool.id ?? "");
      if (m) rec.childIds.add(m[1]);
      tools.set(o.tool.name, rec);
    }
    if (o.type === "agent" && o.agent) {
      const a = o.agent;
      const rec = agents.get(a.id) ?? {name:a.name, states:[], completedDesc:null};
      if (rec.states[rec.states.length-1] !== a.status) rec.states.push(a.status);
      if (a.status === "completed") rec.completedDesc = a.description;
      agents.set(a.id, rec);
    }
  }
  console.log("=== " + f + " ===");
  for (const [k,v] of tools) console.log(`tool "${k}" x${v.count} states=${[...v.states].join(",")} sampleId=${v.sampleId}${v.childIds.size? " CHILD="+[...v.childIds].join("|"):""}`);
  for (const [id,a] of agents) console.log(`agent ${a.name} (${id}) states=${a.states.join("->")}\n  completed: ${(a.completedDesc||"").slice(0,400)}`);
}
