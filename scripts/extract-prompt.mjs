import { readFileSync, writeFileSync } from "node:fs";
const p = process.env.STRATA_CHAT_FILE;
if (!p) {
  console.error("set STRATA_CHAT_FILE to an exported Strata chat JSON file (see .env.example)");
  process.exit(1);
}
const j = JSON.parse(readFileSync(p, "utf8"));
const msgs = j.session.messages;
for (let i = 0; i < msgs.length; i++) console.log(i, msgs[i].role, (msgs[i].content||"").length, "chars |", (msgs[i].content||"").slice(0,100).replace(/\n/g," "));
const first = msgs.find(m => m.role === "user");
writeFileSync("agent-office/docs/original-prompt-extracted.txt", first.content, "utf8");
console.log("saved first user message:", first.content.length, "chars");
