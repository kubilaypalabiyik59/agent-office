// V2b step 2: library scan tests (temp dirs only — never the real kb/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SYNTHETIC_LIBRARY, scanLibrary } from "../src/library.ts";

test("scanLibrary reads domains, titles, reviewed flags", async () => {
  const root = await mkdtemp(join(tmpdir(), "lib-"));
  try {
    const kb = join(root, "kb");
    await mkdir(join(kb, "procurement"), { recursive: true });
    await mkdir(join(kb, "procurement", "sub"), { recursive: true });
    await writeFile(
      join(kb, "procurement", "procure-to-pay.md"),
      "# Procure-to-Pay overview\n\nreviewed: true\n",
    );
    await writeFile(join(kb, "procurement", "sub", "vendor-notes.md"), "no heading here\n");
    await mkdir(join(kb, "sales"), { recursive: true });
    await writeFile(join(kb, "sales", "ignored.txt"), "not markdown\n");
    const domains = await scanLibrary(kb);
    assert.deepEqual(domains.map((d) => d.id), ["procurement"]);
    const ids = domains[0].notes.map((n) => n.id).sort();
    assert.deepEqual(ids, ["procurement/procure-to-pay", "procurement/sub/vendor-notes"]);
    const p2p = domains[0].notes.find((n) => n.id === "procurement/procure-to-pay");
    assert.equal(p2p?.title, "Procure-to-Pay overview");
    assert.equal(p2p?.reviewed, true);
    const vn = domains[0].notes.find((n) => n.id === "procurement/sub/vendor-notes");
    assert.equal(vn?.title, "vendor-notes.md");
    assert.equal(vn?.reviewed, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("scanLibrary returns [] when kb/ is missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "lib-empty-"));
  try {
    assert.deepEqual(await scanLibrary(join(root, "kb")), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("synthetic fixture is neutral and well-formed", () => {
  assert.ok(SYNTHETIC_LIBRARY.length > 0);
  for (const d of SYNTHETIC_LIBRARY) {
    assert.ok(d.id.length > 0);
    assert.ok(d.notes.length > 0);
    for (const n of d.notes) {
      assert.ok(n.id.startsWith(`${d.id}/`));
      assert.ok(n.title.length > 0);
      assert.ok(!Number.isNaN(Date.parse(n.updated)));
      assert.equal(typeof n.reviewed, "boolean");
    }
  }
});