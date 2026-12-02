# TACTICAL BLADES — Workshop Simulator

Browser-based 3D knife inspection and collection simulator (single-player,
non-combat). Built with Three.js, TypeScript and Vite; runs on any static host
and targets mid-range smartphones first.

**Current state: Phase 02 — photorealistic rendering & asset pipeline.**
Studio lighting presets, bench/floating presentation, material inspector,
surface conditions, a 6-step GLB import wizard with a local library, and a
photography mode. No licensed knife models or HDRIs ship yet; the bench shows
a clearly labelled demonstration object. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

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
To add a model **permanently** to the deployed catalog, upload the GLB and
edit `public/assets/manifest.json` (same document, §3).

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

## Project docs

- [`CLAUDE.md`](CLAUDE.md) — architecture, conventions, rules for every phase
- [`docs/ASSET_PIPELINE.md`](docs/ASSET_PIPELINE.md) — Meshy → game workflow, manifest, licensing
- [`docs/ASSET_QUALITY_STANDARD.md`](docs/ASSET_QUALITY_STANDARD.md) — budgets, quality and validation
- [`docs/RENDERING_PIPELINE.md`](docs/RENDERING_PIPELINE.md) — lighting, environments, shadows, materials, presets
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — phases 01–10
