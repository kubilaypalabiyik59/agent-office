// sync-vendor-assets.mjs — copy the whitelist of pixel-art assets the office
// needs from the two vendor packs (outside the repo) into
// frontend/public/assets/vendor/ (gitignored).
//
// Licenses (read both LICENSE.txt files in the packs):
//   - 36-office-desk-3d-pixel-art-kit (Antahonist): use in personal/commercial
//     projects, modify/combine freely; NO redistribution of the asset files.
//   - OfficeCharacters Basic v1.0.1 (Meru Stack): same terms; licence file is
//     labelled DRAFT — re-confirm before any public release.
// The copied files must never be committed; this script refuses to run into a
// path that is not gitignored. Idempotent: copies only when the source is
// newer than the destination.
//
// Usage: node scripts/sync-vendor-assets.mjs

import { cpSync, existsSync, mkdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Both packs live outside the repo (their licences forbid redistribution).
// Download them from the itch.io pages linked in README.md and point
// OFFICE_DESK_PACK / OFFICE_CHAR_PACK at the extracted folders (see
// .env.example). Defaults look inside <repo>/vendor-packs/.
const DESK_PACK =
  process.env.OFFICE_DESK_PACK ??
  path.join(repoRoot, "vendor-packs", "36-office-desk-3d-pixel-art-kit", "isometric");
const CHAR_PACK =
  process.env.OFFICE_CHAR_PACK ??
  path.join(
    repoRoot,
    "vendor-packs",
    "OfficeCharacters_Basic_v1.0.1",
    "OfficeCharacters_Basic_v1.0",
    "characters",
  );
const DEST = path.join(repoRoot, "frontend", "public", "assets", "vendor");

if (!existsSync(DESK_PACK) || !existsSync(CHAR_PACK)) {
  console.error(
    "missing vendor pack folder(s):\n" +
      `  desk pack:     ${DESK_PACK}\n` +
      `  character pack: ${CHAR_PACK}\n` +
      "Download both packs from the itch.io pages in README.md, then set\n" +
      "OFFICE_DESK_PACK / OFFICE_CHAR_PACK (see .env.example).",
  );
  process.exit(1);
}

// Guard: the destination must be gitignored, or we would be about to commit
// licensed art. git check-ignore exits 0 when the path is ignored. The
// directory is created first: a trailing-slash pattern ("vendor/") only
// matches paths that exist as directories.
mkdirSync(DEST, { recursive: true });
try {
  execFileSync("git", ["check-ignore", "-q", "frontend/public/assets/vendor"], {
    cwd: repoRoot,
    stdio: "ignore",
  });
} catch {
  console.error(
    "refusing to sync: frontend/public/assets/vendor is NOT gitignored.\n" +
      "Add it to .gitignore first (the vendor licenses forbid redistribution).",
  );
  process.exit(1);
}

// Props: per-item bucket, chosen so each sprite's measured alpha bbox best
// matches its real dimensions at the 52 px/m floor (integer buckets only;
// the pack fits every item to its canvas, so small items are oversized in
// the 128 bucket). Same table as PROP_BUCKETS in frontend/src/map.ts:
//   desk 128 (126x108 px ~ 1.6x0.8x0.74 m), bookshelf 128, whiteboard 128
//   (art includes its easel stand), chair 64 (38 px ~ 0.73 m = the 700 mm
//   base), monitor 32 (22 px ~ 0.42 m panel+stand), coffee 64 (47 px ~ 0.9 m
//   counter unit; DIMENSIONS.md has no coffee entry — 128 reads as a 1.9 m
//   vending machine, a different manifest item).
// Destination keeps the bucket in the path: props/png_<bucket>/<category>/.
const PROPS = [
  [128, "office_furniture/office_desk.png"],
  [64, "office_furniture/office_chair.png"],
  [128, "office_furniture/bookshelf.png"],
  [128, "office_furniture/whiteboard.png"],
  [32, "office_tech/office_monitor.png"],
  [64, "break_room/coffee_machine.png"],
];

// Characters: 7 agent ids + Kubi (the user's character, pack character Jade).
const CHARACTERS = ["Clara", "Hugo", "Leo", "Lia", "Nina", "Otto", "Sam", "Jade"];
const CLIPS = ["idle", "walk", "waving", "drinking", "still"];

let copied = 0;
let skipped = 0;

function copyIfNewer(src, dst) {
  if (!existsSync(src)) {
    console.error(`missing source: ${src}`);
    process.exitCode = 1;
    return;
  }
  mkdirSync(path.dirname(dst), { recursive: true });
  if (existsSync(dst) && statSync(src).mtimeMs <= statSync(dst).mtimeMs) {
    skipped++;
    return;
  }
  cpSync(src, dst);
  copied++;
}

for (const [bucket, rel] of PROPS) {
  copyIfNewer(
    path.join(DESK_PACK, `png_${bucket}`, rel),
    path.join(DEST, "props", `png_${bucket}`, ...rel.split("/")),
  );
}
for (const name of CHARACTERS) {
  copyIfNewer(path.join(CHAR_PACK, name, "a", "character.json"), path.join(DEST, "characters", name, "character.json"));
  for (const clip of CLIPS) {
    for (const ext of ["png", "json"]) {
      const rel = path.join("1x", `${clip}.${ext}`);
      copyIfNewer(
        path.join(CHAR_PACK, name, "a", "1x", `${clip}.${ext}`),
        path.join(DEST, "characters", name, "1x", `${clip}.${ext}`),
      );
    }
  }
}

console.log(
  `sync-vendor-assets: ${copied} copied, ${skipped} up to date -> ${path.relative(repoRoot, DEST)}`,
);
console.log("licenses: desk pack (Antahonist) + characters pack (Meru Stack) allow in-project use;");
console.log("redistribution of these files is forbidden — keep them gitignored.");
console.log("note: characters pack LICENSE.txt is a DRAFT; re-confirm before publishing.");