// V2b step 2: read-only kb/ library scan + the synthetic fixture switch.
//
// The endpoint never writes (design §4): the scan uses fs.promises with
// withFileTypes, skips symlinks, and only reads the first bytes of each note
// for its title/review flag. When the real kb/ is absent (or
// LIBRARY_FIXTURE=1), the server serves SYNTHETIC_LIBRARY instead — invented
// neutral content, so the public demo never needs customer documents.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

export interface LibraryNote {
  /** Workspace-relative note id, e.g. "procurement/procure-to-pay". */
  id: string;
  title: string;
  reviewed: boolean;
  /** ISO mtime of the note file. */
  updated: string;
}

export interface LibraryDomain {
  id: string;
  notes: LibraryNote[];
}

/** Invented, neutral demo content (no customer data — AGENTS.md rule 7). */
export const SYNTHETIC_LIBRARY: LibraryDomain[] = [
  {
    id: "procurement",
    notes: [
      { id: "procurement/procure-to-pay", title: "Procure-to-Pay overview", reviewed: true, updated: "2026-12-01T09:00:00.000Z" },
      { id: "procurement/vendor-onboarding", title: "Vendor onboarding checklist", reviewed: false, updated: "2026-12-03T09:00:00.000Z" },
    ],
  },
  {
    id: "sales",
    notes: [
      { id: "sales/direct-delivery", title: "Direct delivery flow", reviewed: true, updated: "2026-12-02T09:00:00.000Z" },
      { id: "sales/pricing", title: "Pricing setups", reviewed: false, updated: "2026-12-05T09:00:00.000Z" },
      { id: "sales/returns", title: "Returns handling", reviewed: false, updated: "2026-12-06T09:00:00.000Z" },
    ],
  },
  {
    id: "inventory-warehouse",
    notes: [
      { id: "inventory-warehouse/receiving", title: "Receiving process", reviewed: true, updated: "2026-12-04T09:00:00.000Z" },
    ],
  },
];

/** First "# " heading within the head of a markdown file, else the file name. */
function titleOf(head: string, fallback: string): string {
  for (const line of head.split("\n")) {
    const m = /^#\s+(.+)$/.exec(line.trim());
    if (m !== null) return m[1].trim();
  }
  return fallback;
}

async function scanDomain(dir: string, prefix: string, depth: number): Promise<LibraryNote[]> {
  const out: LibraryNote[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue; // no symlinks out of kb (same hardening as approvals.ts)
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      if (depth < 1) out.push(...(await scanDomain(path, `${prefix}${e.name}/`, depth + 1)));
      continue;
    }
    if (!e.name.endsWith(".md")) continue;
    let head = "";
    let reviewed = false;
    let updated = "1970-01-01T00:00:00.000Z";
    try {
      const fh = await readFile(path, "utf8");
      head = fh.slice(0, 2048);
      reviewed = /^\s*reviewed:\s*true\s*$/m.test(head);
      updated = (await stat(path)).mtime.toISOString();
    } catch {
      continue; // unreadable file: skip, never fail the scan
    }
    const id = `${prefix}${e.name.slice(0, -3)}`;
    out.push({ id, title: titleOf(head, e.name), reviewed, updated });
  }
  return out;
}

/** Scan <root>/kb into domains; [] when kb/ is missing. */
export async function scanLibrary(kbRoot: string): Promise<LibraryDomain[]> {
  let entries;
  try {
    entries = await readdir(kbRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const domains: LibraryDomain[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.isSymbolicLink()) continue;
    const notes = await scanDomain(join(kbRoot, e.name), `${e.name}/`, 0);
    if (notes.length > 0) domains.push({ id: e.name, notes });
  }
  return domains.sort((a, b) => a.id.localeCompare(b.id));
}