# Agent Office

A hobby demo: a team of AI consultants for Microsoft Dynamics 365
Finance & Operations questions, visualized as 2D characters walking around
an office.

Ask a question in a browser, and a team of AI agents answers it — an
architect that delegates to domain specialists, specialists that research on
the web — while you watch the whole thing happen live in a pixel-art office:
characters walk to each other's desks, speech bubbles show what was asked,
icons show who is researching, waiting or done.

Demo video: see below.

## How it works

1. You type a question (or press **Replay demo**) in the web UI.
2. The question is sent to **Strata**, which runs a **Solution Architect**
   agent.
3. The architect delegates to domain **specialists** (finance, procurement,
   sales, inventory-warehouse, production) as subagents.
4. Specialists research via the **Microsoft Learn MCP** server and web
   search, then report back.
5. The architect synthesizes one answer, and saves durable findings to a
   knowledge base (`kb/`) that the team reads first next time.

Every animation you see is a **real event** from the agent stream: nothing
is animated that did not happen, and every character movement traces back to
a timestamped event. The backend observes Strata's event stream, converts it
to a small event schema, and pushes it to the browser over WebSocket. The
frontend (Phaser 3) only knows that schema.

**Replay demo** works without Strata: a synthetic, neutral demo session is
replayed through the exact same pipeline.

## Demo

https://github.com/user-attachments/assets/028d65a3-2c81-4c97-8b2d-1fc2a8a1edf7



## Stack

- **Strata** — the local agent runtime (architect +
  specialist subagents, knowledge base, approvals)
- Model: Qwen4-35B-A3B UD-Q6_K_XL (local inference)
- Backend: Node.js (>= 23.6) TypeScript, no framework; WebSocket + REST
- Frontend: Vite + Phaser 3 + TypeScript
- Hardware this was built and run on: AMD Ryzen 9 3900X, 64 GB RAM,
  NVIDIA RTX 2080 Ti 11 GB

## Quick start

Requirements: Node.js >= 23.6 (TypeScript runs natively via type stripping —
no build step for the backend).

```bash
# from the repo root — install once
cd backend
npm install
cd ../frontend
npm install
cd ..

# configure: copy the template, then edit values (all optional — see below)
cp .env.example .env

# terminal 1 — backend (port 8787; serves the built frontend from frontend/dist)
cd backend
node src/server.ts

# terminal 2 — frontend dev server
# (or skip this and open http://localhost:8787 after `npm run build` in frontend/)
cd frontend
npm run dev
```

- **Without any Strata setup** the office still works: press **Replay demo**
  (or `POST /api/replay`) and the synthetic demo session plays through the
  full pipeline. The knowledge-base panel serves a synthetic fixture by
  default.
- For live runs, set `STRATA_HOST` and `STRATA_WORKSPACE` in `.env` and
  point `STRATA_WORKSPACE_ROOT` at your agent workspace folder (the
  `workspace-template/` folder in this repo shows the expected layout:
  `AGENTS.md`, `agents/`, `kb/`).

## Asset packs (not included)

The office sprites come from two pixel-art asset packs that are **not**
redistributed with this repository — their licenses forbid redistributing
the asset files. Download them yourself from itch.io:

- **36 Office Desk - 3D Pixel Art Kit** (Antahonist, free):
  <https://antahonist.itch.io/free-office-desk-3d-pixel-art-kit>
- **Office Characters** (Meru Stack):
  <https://merustack.itch.io/office-characters>

Then extract both packs and sync the whitelisted assets into the repo:

```bash
# point OFFICE_DESK_PACK / OFFICE_CHAR_PACK at the extracted folders
# (see .env.example), then:
node scripts/sync-vendor-assets.mjs
```

The script copies assets into `frontend/public/assets/vendor/`, which is
gitignored, and refuses to run into a path that is not gitignored.

## Disclaimer

- This project uses **Strata's internal, undocumented API** to observe the
  agent event stream. That API may change or disappear at any time, and the
  project may stop working without warning.
- **Not affiliated with or endorsed by Microsoft or Strata.** "Microsoft
  Learn", "Dynamics 365" and product names are trademarks of their
  respective owners.
- This is a **hobby project**, not production software.

## License

MIT — see [LICENSE](LICENSE). Note: the third-party asset packs keep their
own licenses and are not included in this repository.
