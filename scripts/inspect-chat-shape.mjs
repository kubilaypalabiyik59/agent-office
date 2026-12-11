import { readFileSync } from "node:fs";
const p = process.env.STRATA_CHAT_FILE;
if (!p) {
  console.error("set STRATA_CHAT_FILE to an exported Strata chat JSON file (see .env.example)");
  process.exit(1);
}
const j = JSON.parse(readFileSync(p, "utf8"));
function shape(o, d=0, path="") {
  if (d > 2) return;
  for (const k of Object.keys(o ?? {})) {
    const v = o[k];
    const t = Array.isArray(v) ? `array[${v.length}]` : typeof v;
    console.log(`${path}${k}: ${t}`);
    if (v && typeof v === "object" && !Array.isArray(v) && d < 2) shape(v, d+1, path+k+".");
  }
}
shape(j);
