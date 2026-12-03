# TACTICAL BLADES

Browser-based, single-player first-person stealth game built around knives,
with a workshop/collection hub for inspecting and customising them. Built
with Three.js, TypeScript and Vite; runs on any static host and targets
mid-range smartphones first.

**Current state: Operations Phase M5 — link to the workshop.**
The *Operations* tab now has an **armoury**: earn fictional credits and XP
from missions (first completion, Shadow/Ghost ranks, extracted intel, field
pay — each reward paid once), requisition knives and finishes, or carry an
owned inventory item of a linked category into a mission with its name and
finish. Mission results (best rank, score, fastest time, intel) are saved.

*Operations* tab: **Low Tide**, a night mission at a harbour depot — learn the
target's routine from intel, get past its escort, and choose a route (the lit
yard, a locked warehouse, or crawling under a pipe rack). Also the grey-box
test compound. Pick a knife (karambit, tanto, tracker, trench knife; each
with its own moves, tempo, reach and noise): patrolling guards, view cones,
detection, noise, body discovery and a target; touch joystick and look
controls (keyboard/mouse on desktop).
Close in and open **Focus** (time slows) to choose a move by zone and outcome:
eliminate, neutralise or — face to face with an armed guard — disarm.
Stay in the shadows, throw bolts to draw guards away, carry and hide bodies
(downed guards still miss their radio check-ins) and manage the caution and
alert phases; when spotted, a slowed counter window lets you silence the
guard before the alarm. Ranks and results. Figures and knife models are
placeholders. See
[`docs/MISSION_SYSTEM.md`](docs/MISSION_SYSTEM.md).

Workshop track — Phase 03: catalog, inventory & collection system.
Home, searchable catalog with encyclopedia, persistent inventory of individual
items, collections, XP/levels and achievements, local profile with backups,
and a developer catalog manager — on top of the Phase 02 studio renderer,
material inspector and GLB import wizard. No licensed knife models or HDRIs
ship yet: knife entries are clearly marked *awaiting asset* and the bench
shows a labelled demonstration object. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Requirements

- Node.js ≥ 20.19 (22 LTS recommended) and npm
- A browser with WebGL 2 (current Chrome, Edge, Firefox, Safari 15+)

## Install & develop

```bash
npm install          # installs exact pinned versions from package-lock.json
npm run dev          # http://localhost:5173 (also reachable from your phone on the same Wi-Fi)
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with hot reload, exposed on the LAN |
| `npm run typecheck` | TypeScript strict check |
| `npm test` | Unit tests (Vitest) |
| `npm run build` | Typecheck + production build into `dist/` |
| `npm run preview` | Serve the production build locally |

## Deploy

`dist/` is a fully static site with relative paths, so it works at a domain
root or a sub-path.

**GitHub Pages (recommended, no computer needed):**
1. On GitHub: *Settings → Pages → Build and deployment → Source: GitHub Actions*.
2. Push to `main`. The workflow in `.github/workflows/deploy.yml` typechecks,
   tests, builds and publishes. The URL appears in the workflow run summary
   (usually `https://<user>.github.io/<repo>/`).

Any other static host (Netlify, Cloudflare Pages, Vercel static, S3…) works
with build command `npm run build` and output directory `dist`.

## Smartphone-only workflow

Everything can be done from a phone:

1. **Edit** files in the GitHub app/website (or ask Claude Code on the web to
   make changes on a branch).
2. **Open a pull request**. The CI workflow (`ci.yml`) typechecks, tests and
   builds it — a red ✗ means something broke.
3. **Merge to `main`** → GitHub Pages redeploys in ~1–2 minutes.
4. **Open the Pages URL** on the phone. Use *Add to Home Screen* for a
   fullscreen-like experience on iPhone (Safari has no Fullscreen API).
5. **Import models** generated in Meshy directly from the phone (below).

## Importing a GLB model (e.g. from Meshy)

- Tap **Import** in the action bar (or *Import local GLB* in the catalog; on
  desktop you can also drop a file on the viewport). The **import wizard**
  guides you through *Select → Analyze → Preview → Presentation → Details →
  Save*.
- The model is analysed (triangles, textures, memory, warnings), centred,
  oriented and framed automatically; you can correct orientation, scale,
  framing, default camera angle and lighting without modifying the file.
- **Save** stores the GLB and its details in the browser's IndexedDB on this
  device (“My library”). Browser storage can be cleared by the browser/OS —
  keep your originals. Nothing is uploaded anywhere.
- Supported: glTF 2.0 binary (`.glb`), self-contained `.gltf`, DRACO /
  Meshopt geometry, KTX2 textures. `.gltf` files with separate `.bin`/image
  files cannot be opened from a phone — export a single `.glb`. Limit 150 MB.

Full smartphone workflow: [`docs/ASSET_PIPELINE.md`](docs/ASSET_PIPELINE.md).
To add a model **permanently** to the deployed catalog use the developer
catalog manager and export a manifest: [`docs/CATALOG_MANAGEMENT.md`](docs/CATALOG_MANAGEMENT.md).

## Controls

| Action | Touch | Mouse |
| --- | --- | --- |
| Rotate | one-finger drag | left/right drag |
| Zoom | pinch | wheel / middle drag |
| Reset view | double-tap or *Reset view* | double-click or *Reset view* |
| Turntable | *Rotate* button | *Turntable* button |
| Front / Side / Top / ¾ views | *Views* | *Views* |
| Bench ↔ floating presentation | *Bench/Float* | *Bench mode* |
| Photography mode (hide UI, capture PNG) | *Photo* | *Photo mode* |
| Lighting, materials, surface, asset info | *Panel* → tabs | right panel tabs |

## Game sections

| Section | What it does |
| --- | --- |
| OPERATIONS | Armoury, saved results and stealth missions (Phases M1–M5) |
| HOME | Level/XP, continue inspection, featured model, recent items, collection progress, achievements |
| CATALOG | Search (name/maker/`#tag`), filters, sorting, grid/list, entry detail & encyclopedia, add to inventory |
| INSPECT | 3D bench: lighting, materials, surface, photo mode, import |
| INVENTORY | Owned items: rename, favourite, shelf, finish, condition, history |
| COLLECTIONS | Progress per collection, owned vs missing, completed, recent, favourites |
| PROFILE | Name, stats, achievements, save/export/import backup, reset |
| SETTINGS | Graphics, inspection options, developer tools toggle |
| DEV | Catalog manager, manifest export/import, synthetic test data (developer tools only) |
| WORKSHOP | Locked — Phase 06 |

Progress is stored in IndexedDB on this device and autosaves. Export a backup
from PROFILE regularly; backups contain player data only (not GLB files).

## Project docs

- [`CLAUDE.md`](CLAUDE.md) — architecture, conventions, rules for every phase
- [`docs/ASSET_PIPELINE.md`](docs/ASSET_PIPELINE.md) — Meshy → game workflow, manifest, licensing
- [`docs/ASSET_QUALITY_STANDARD.md`](docs/ASSET_QUALITY_STANDARD.md) — budgets, quality and validation
- [`docs/RENDERING_PIPELINE.md`](docs/RENDERING_PIPELINE.md) — lighting, environments, shadows, materials, presets
- [`docs/DATA_ARCHITECTURE.md`](docs/DATA_ARCHITECTURE.md) — blades, assets, items, variants, collections, registry
- [`docs/SAVE_SYSTEM.md`](docs/SAVE_SYSTEM.md) — persistence, migrations, backups, recovery
- [`docs/CATALOG_MANAGEMENT.md`](docs/CATALOG_MANAGEMENT.md) — smartphone workflow to add models permanently
- [`docs/PROGRESSION_SYSTEM.md`](docs/PROGRESSION_SYSTEM.md) — XP, levels, achievements, collection rules
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — phases 01–10
