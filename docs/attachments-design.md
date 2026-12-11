# Attachments design — files & pictures for a question

Status: **investigation + proposal only. No feature code was written.**
Goal: attach files (PDF, DOCX, XLSX, PPTX, TXT/MD) and images (screenshots,
e.g. D365 error messages) to a question and get an analysis from the team.

Note (2026-12-11, after writing): the consultant workspace's customer material
(the `extracted/` and `guides/` folders referenced below) was removed in the
customer-data cleanup — see PROGRESS.md. The design itself is unaffected.

Everything in §1 was verified live on 2026-12-11 against the running Strata
host (127.0.0.1:47831) and this machine. Neutral test data only — no customer
content was used in any probe.

---

## 1. Findings (evidence)

### a) Is the model vision-capable? Can images go through the APIs? — YES to both.

**The model declares image input.** `GET /v1/models` (with the serving API
key from Strata's state) reports for `qwen4-35b-a3b-ud-q6_k_xl`:

```json
"architecture": { "input_modalities": ["text", "image"], "output_modalities": ["text"] }
```

and the native host loaded it with vision on (`~/.strata/data/native-host.json`
→ `lastLoaded: { model: "qwen4-35b-a3b-ud-q6_k_xl", "vision": "yes" }`).

**Live proof with one small neutral image.** A 260-byte 64×64 PNG (white
background, red circle — no customer data) was sent three ways:

| Path | Request shape | Result |
|---|---|---|
| `/v1/chat/completions` | OpenAI-style `content: [{type:"text"},{type:"image_url", image_url:{url:"data:…"}}]` | HTTP 200 — reply: **"red"** |
| `/api/chat/stream` (`mode:"chat"`) | `images: [{ url: "data:image/png;base64,…", name }]` | HTTP 200 — reply: **"Red"** |
| `/api/chat/stream` (`mode:"manual"`, the agent path the office uses) | same `images` field | HTTP 200 — architect replied **"Red"** and did **not** delegate |

So images work through **both** the public `/v1` API and the internal
`/api/chat/stream`, including the full agent turn. Strata's own vision gate
(`host/server/index.mjs`: a native instance without vision answers `409
"This model was started without picture reading…"`) is **passed** for the
currently loaded instance.

### b) Does Strata's chat API accept file attachments? Format/size? — YES.

Source: `F:\Strata\host\server\chat-uploads.mjs`, `chat-images.mjs`,
`index.mjs` (read directly).

**Upload endpoint** — `POST /api/chat/upload?sessionId=&name=` accepts three
body forms: `multipart/form-data` (several files), JSON `{name, dataUrl}` or
`{files:[{name, dataUrl}]}`, or raw bytes with a content type.

| | Images | Other files |
|---|---|---|
| Accepted types | **PNG, JPEG, WebP** (detected by magic bytes, not by name) | any file type |
| Per-file limit | **6 MB** (`MAX_IMAGE_BYTES`) | **12 MB** (`MAX_UPLOAD_BYTES`) |
| Per-message limit | **4 pictures** (`MAX_IMAGES`) | 10 files per upload request |
| How the next message uses it | upload returns an `id`; the message names it via `imageIds` | saved under the chat folder's `.strata/attachments/`; the message names it via `@path` so the agent reads it |
| Retention | swept after **24 h** | kept in the chat folder |

**Direct field on the chat stream** — `POST /api/chat/stream` also takes
`images: [{url, name}]` inline (merged with `imageIds`), validated by
`validateChatImages`: data URLs `data:image/(png|jpeg|webp);base64,…`, ≤4
per message, ≤6 MB each. **This is the simplest transport for the office** —
no separate upload round-trip needed.

Non-image files sent through `/api/chat/upload` land in Strata's own locations
(`DATA_DIR/uploads`, `<chat-folder>/.strata/attachments/`) — **not** in a
location we control. That is why the office design below keeps its own inbox
and only uses Strata's `images` field for pictures (see §2.1).

### c) What can the agent's read tool parse? What is installed locally?

**Agent tools.** The harness exposes `read` (text) and `read_image`
(`host/server/agent/deliverables.mjs`). `read` parses **UTF-8 text directly**
(TXT, MD, CSV/TSV, code, HTML — the "textual" kinds). It does **not** decode
PDF/DOCX/XLSX/PPTX binaries; Strata's own file preview treats those as raw
bytes (`chat-files.mjs`: pdf → raw URL, unknown kinds → "no preview"). So
office documents must be **extracted to text before the agent reads them**.

**Already installed on this machine (Python 3.14.7 — no network needed):**

| Format | Library | Round-trip verified |
|---|---|---|
| PDF | **PyMuPDF** (`import pymupdf`; legacy alias `fitz`, prints a deprecation warning) and `pypdf` | ✅ text extracted |
| DOCX | **python-docx** (`import docx`) | ✅ paragraphs read back |
| PPTX | **python-pptx** (`import pptx`) | ✅ slide titles/text read back |
| XLSX | ⚠️ **no openpyxl** → `pandas.read_excel` fails. Workaround verified: xlsx is a zip of XML — stdlib `zipfile` + `sharedStrings.xml`/`sheet*.xml` parsing reads cells fine | ✅ |
| TXT/MD | direct read | ✅ |
| Images | Pillow (`PIL`), numpy | — (not needed; see (a)/(d)) |

**Not installed:** openpyxl, pdfplumber, pdfminer, tesseract/pytesseract,
easyocr, rapidocr, onnxruntime; no pandoc, no LibreOffice, no pdftotext, no
ImageMagick (`convert.exe` in System32 is the disk tool, not ImageMagick).
**Node side:** the repo has **no** extraction libraries installed (no
mammoth/pdf-parse/xlsx/exceljs/sharp/tesseract.js in any node_modules) — the
extraction step should therefore live in a small Python helper, matching what
is already installed.

### d) If images were not supported, what OCR exists locally? — moot, but available.

Images **are** supported (a: the model reads them natively), so OCR is not
required for the feature. For completeness, the local OCR options are:

1. **The model itself** (recommended): vision confirmed working; it can read
   screenshots directly, including D365 error dialogs.
2. **Windows built-in OCR**: WinRT `Windows.Media.Ocr.OcrEngine` loads and
   lists recognizers **en-GB, nl-NL, tr** — usable from PowerShell/Python for
   exact text transcription when pixel-perfect error codes matter more than
   understanding. No install needed.
3. Tesseract & friends: not installed; network installs are not possible
   right now, so they are not an option today.

Design consequence: screenshots go to the architect **as images** (native
vision). OCR stays an optional enhancement for exact error-code
transcription, never a dependency.

---

## 2. Proposed design

### 2.1 Storage: a gitignored inbox in the consultant workspace

```
STRATA_WORKSPACE_ROOT\                 ← consultant workspace (<workspace-id>), git repo
├── inbox\                       ← NEW, must be added to STRATA_WORKSPACE_ROOT\.gitignore
│   └── <runId>\                 ← one folder per office run (run_s_…)
│       ├── original\            ← the user's files, byte-for-byte
│       └── extracted\           ← text/markdown conversions (one .md per file)
└── kb\ …                        ← unchanged
```

- The office backend writes here **by absolute path**; the dev repo
  (`E:\Dev\agent-office`) never sees an attachment byte, an extracted text or
  a customer name (AGENTS.md rule 7 stays intact — verified: the dev repo has
  no code path that would copy uploads in).
- `inbox/` is **not ignored today** (`git check-ignore` exits 1) — adding
  `inbox/` to `STRATA_WORKSPACE_ROOT\.gitignore` is a prerequisite of the feature.
  (Note: the workspace's `extracted/` folder with customer deck text *is*
  tracked there today; that is the consultant workspace's own choice and out
  of our scope — the office inbox will not follow that pattern.)
- Pictures do **not** need the inbox for the model to see them (they travel
  as `images` data URLs, §2.3), but the office still keeps a copy in
  `original/` for the record, the UI thumbnails and re-runs.
- Sweep: delete `inbox/<runId>/` older than 7 days at startup (mirrors
  Strata's own 24 h upload sweep; longer because the consultant may re-run).

### 2.2 Extraction to text/markdown before the architect reads

A small Python helper (`backend/extract.py`, invoked via `child_process`,
**not** a Strata tool call — it runs locally in the office backend) converts
each document to `extracted/<name>.md`:

| Input | Method (all installed today) |
|---|---|
| PDF | `pymupdf` page text (+ per-page headings) |
| DOCX | `python-docx`: paragraphs + tables |
| PPTX | `python-pptx`: slide titles, body text, notes |
| XLSX | stdlib `zipfile` + XML (sharedStrings + sheets) → markdown tables; **flag in the output header that cell formatting/ formulas were not preserved** (no openpyxl) |
| TXT/MD | copied through as-is |
| Images | no extraction — native vision (§2.3); optional Windows OCR transcription appended as `<name>.ocr.txt` when exact error text matters |

Rules:

- Extraction is **lossy on purpose**: it produces readable text, the original
  stays in `original/` for the human.
- Every extracted file starts with a provenance header: source filename,
  size, extraction method, extraction time, and `customer-derived: true`
  when it came from an upload (§2.5).
- Extraction failure (encrypted file, corrupt zip) is reported to the user as
  a UI error and an `error` office event — never silently skipped.

### 2.3 How the attachments reach the team

Two transports, matching what was proven in §1:

- **Images** → sent in the existing `POST /api/chat/stream` body as
  `images: [{url: "data:image/png;base64,…"}]` (≤4 per message, ≤6 MB each —
  the office enforces the same limits client- and server-side). The
  **architect sees them natively**; no `read_image` round-trip needed.
- **Documents** → extracted text is placed in the inbox and the question sent
  to Strata carries a short directive block naming the files, e.g.

  ```
  [attachments]
  - inbox/run_s_abc/original/spec.pdf → read extracted/spec.md
  - inbox/run_s_abc/original/data.xlsx → read extracted/data.md (values only)
  [/attachments]
  <the user's actual question, with the [lang:] tag as today>
  ```

  The architect (whose workspace *is* `STRATA_WORKSPACE_ROOT`) reads the extracted
  markdown with its normal `read` tool. Inline pasting of full extracted text
  into the message is the fallback for very short documents, but the path
  route keeps the question small and lets the architect skip what it does not
  need.

**Excerpts to specialists:** specialists are text subagents and must not
inherit file paths or images. The workspace AGENTS.md already requires the
architect to write delegation briefs; the design adds one rule: *when an
attachment is relevant, the brief contains only the relevant excerpt (≤ ~2 KB)
plus the source file name.* The architect — the only agent that sees the
images and full extracts — is the single point where attachments become text.
This also keeps token cost and the ground rule ("animate only what happened")
clean: specialists never touch the inbox.

### 2.4 Size limits (enforced in the office, before Strata ever sees a byte)

| Limit | Value | Reason |
|---|---|---|
| Per image | 6 MB, PNG/JPEG/WebP only | Strata's hard limit (`validateChatImages`) |
| Images per question | 4 | Strata's hard limit (`MAX_IMAGES`) |
| Per document | 25 MB | office-side sanity; Strata's upload route caps at 12 MB but documents never go through it |
| Documents per question | 10 | mirrors Strata's per-request cap |
| Extracted text per file | truncate to 200 K chars with a `[truncated]` marker | context hygiene; the architect can re-read the original path if it truly needs more |
| Total inbox per run | 100 MB | sweep guard |

Over-limit attachments are rejected in the UI with a clear message **before**
upload (file chips show the error state), never silently dropped.

### 2.5 Customer data handling

- Uploads are consultant material by definition. The inbox lives in the
  consultant workspace, which is already the customer-data home (its `kb/`,
  `extracted/`, `guides/` hold real customer material); the **dev repo stays
  customer-free** (rule 7) — no fixture, test or doc may embed an uploaded
  file's content.
- KB notes **derived from an uploaded file** are marked and segregated:
  - stored under `kb/_customer/<domain>/…` (a new sibling of the generic
    domain shelves), never in the generic `kb/<domain>/` shelves;
  - front-matter carries `customer-derived: true`, `source: <inbox path>`,
    and the extraction date;
  - the workspace AGENTS.md gains the rule: notes that cite an attachment must
    use the `_customer` shelf; the library visualization already renders shelf
    domains from events, so the `_customer` shelf gets its own (visually
    distinct) shelf block — decision needed on whether to show it at all in
    demo mode (recommendation: hide `_customer` from the synthetic replay /
    public demos, show it in live runs).
- The office UI shows a small "customer material" badge on attachment chips
  so the user always sees which question carries customer content.

### 2.6 Approval policy for inbox reads

Current policy (PROGRESS.md): Strata's approval policy is **"never"** (set by
the user), and the office gate auto-approves web search, MS Learn and reads/
writes inside `kb/` + `agents/`. Reading `inbox/` is **not** auto-approved
today (`approvals.ts` only knows kb/ and agents/) — every attachment read
would surface an approval card under a stricter policy.

Proposal:

- **Reads of `inbox/<run>/extracted/**` (and `read_image` on
  `inbox/<run>/original/**`) are auto-approved**, exactly like kb reads: the
  user explicitly attached the file in this run, the paths are read-only, and
  path resolution stays hardened through `resolveToolPath` (realpath, no
  `../` escapes). Writes into `inbox/` stay **not** auto-approved (agents must
  not modify what the user uploaded; KB notes go to `kb/_customer/` instead,
  which the existing kb-write rule already covers).
- Implementation is a one-line extension of the auto-approve predicate in
  `approvals.ts` (`isInsideKb(rp) || isInsideAgents(rp) || isInsideInbox(rp)`
  for reads) + tests. Until the policy is set to something stricter, Strata
  itself holds nothing ("never"), so this is about the office UI staying
  honest, not about unblocking runs.

### 2.7 Office visual: the inbox tray (event-driven only)

Ground rule stays: **never animate anything not in the event stream.**

- New prop: an **inbox tray** (a small desk-side tray/box sprite — the desk
  pack has suitable items; if none fits, a crate from the same pack at 64 px
  bucket) placed near Kubi's spot by the door.
- New event types (additive, backward compatible):
  - `attachment` — `{ runId, files: [{name, kind: "image"|"document", size, customerDerived}] }`,
    emitted by the backend when the question is created (the user's attach
    action happened — it is a real event, same status as `question`).
  - The existing `tool_call` events (kind `read`, path inside `inbox/…`) and
    the new `images`-carrying question beat already exist in the stream.
- Choreography (all keyed to those events, each carrying `eventAt`):
  1. `attachment` event → **Jade (Kubi) walks to the tray and drops the
     document** (a short "drop" beat; the tray gets a "has mail" glow while
     the run is pending).
  2. When the stream shows the architect's first `read` of an `inbox/…` path
     (or the answer beat for an image-only question) → **the architect walks
     to the tray, picks the document up, carries it to the desk** and reads
     (existing read-glow animation at the desk).
  3. Run finished → tray glow clears; documents stay in the inbox folder
     (files outlive the animation).
- No polling, no predicted movement: if the architect never reads (answers
  from its own knowledge), the tray simply never gets picked up — truthful.

### 2.8 UI: attach button, drag & drop, chips & thumbnails

- **Attach button** (📎) next to the question input + **drag & drop** anywhere
  on the chat pane (and paste-from-clipboard for screenshots — the panel
  already owns the ask form, so the hooks are local).
- Selected files become **chips in the input area** (name, size, type icon,
  ✕ to remove; red state with the reason when over a limit).
- After send, the **question bubble** shows the attachments: document chips
  (📄 name — size) and **image thumbnails** (≤ 96 px, click → lightbox). The
  bubble is rendered from the thread's `attachment` event, so replay/demo
  threads show the same UI deterministically.
- Language: chip labels and limit errors go through `i18n.ts` (TR default,
  like everything else).
- The customer-material badge (§2.5) renders on chips when
  `customerDerived` is true.

### 2.9 Build order (when implementation is approved)

1. `STRATA_WORKSPACE_ROOT\.gitignore` += `inbox/` (prerequisite, one line).
2. Backend: upload endpoint (`POST /api/attachments` — multipart into the
   inbox), Python extraction helper + limits, `attachment` event, `images`
   field wired into `strata-adapter.ask()`, inbox auto-approve in
   `approvals.ts` (+ tests).
3. Frontend: attach button, drag & drop, chips, thumbnails in the bubble.
4. Office: tray prop + Jade/architect choreography driven by the new events
   (+ replay fixture with a synthetic attachment, no customer data).
5. Workspace AGENTS.md: excerpt rule + `_customer` KB shelf rule; library
   view decides on `_customer` visibility in demos.

---

## 3. Open questions for Kubi

1. **`_customer` shelf visibility**: show the customer-derived shelf in the
   library during live runs only, or always? (Recommendation: hide in replay/
   demo, show live.)
2. **XLSX fidelity**: values-only extraction is verified; is that enough for
   the intended spreadsheets, or should we ask for openpyxl at the next
   network opportunity (formulas/merged cells/formatting)?
3. **OCR for error screenshots**: ship the optional Windows-OCR transcription
   (`.ocr.txt` beside the image) in v1, or only if vision proves unreliable on
   small D365 error text?
4. **Image retention**: 7-day inbox sweep — acceptable, or should images live
   as long as the KB notes derived from them?