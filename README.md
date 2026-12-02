# TACTICAL BLADES — Workshop Simulator

Browser-based 3D knife inspection and collection simulator (single-player,
non-combat). Built with Three.js, TypeScript and Vite; runs on any static host
and targets mid-range smartphones first.

**Current state: Phase 01 — core engine & inspection system.** No licensed
knife models ship yet; the bench shows a clearly labelled demonstration object
and you can import your own `.glb` files. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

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

## Importing a GLB model

- Tap **Import GLB** (action bar or catalog) and pick a `.glb` file, or on
  desktop drag the file onto the viewport.
- The model is validated, centred, scaled and framed automatically. Upright
  models are rotated so the longest axis is horizontal (blade in profile).
- Imports live **only for the current session** and their licence is shown as
  *unverified*. Nothing is uploaded anywhere — parsing happens in the browser.
- Supported: glTF 2.0 binary (`.glb`), self-contained `.gltf` (embedded data),
  DRACO / Meshopt geometry compression, KTX2 textures.
- Not supported for local import: `.gltf` files that reference separate
  `.bin` / image files — export a single `.glb` instead. Limit: 150 MB
  (a warning appears above 25 MB).
- On iPhone, `.glb` files are picked from the Files app (Meshy downloads land
  in *Downloads*).

To add a model **permanently to the catalog**, follow
[`docs/ASSET_PIPELINE.md`](docs/ASSET_PIPELINE.md).

## Controls

| Action | Touch | Mouse |
| --- | --- | --- |
| Rotate | one-finger drag | left/right drag |
| Zoom | pinch | wheel / middle drag |
| Reset view | double-tap or *Reset view* | double-click or *Reset view* |
| Turntable | *Turntable* button | *Turntable* button |

## Project docs

- [`CLAUDE.md`](CLAUDE.md) — architecture, conventions, rules for every phase
- [`docs/ASSET_PIPELINE.md`](docs/ASSET_PIPELINE.md) — Meshy → game workflow, licensing
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — phases 01–10
