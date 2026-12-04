# Asset Pipeline

How 3D assets get from Meshy (or another source) into the game, and how their
licences are tracked. Quality rules: `docs/ASSET_QUALITY_STANDARD.md`.
Rendering details: `docs/RENDERING_PIPELINE.md`.

## 1. Smartphone-only workflow (Meshy → game library)

No Blender or desktop software is required.

1. **Generate in Meshy** (text/image to 3D). Describe a *display prop*:
   clean silhouette, PBR materials, no hands, no background.
2. **Reduce polygons in Meshy** (remesh / target polycount) to roughly
   **10k–25k triangles** for a primary inspection asset.
3. **Texture with PBR** (base colour, metallic, roughness, normal) at **1K or 2K**.
4. **Export GLB** (glTF 2.0 binary). It lands in your phone's Downloads / Files.
5. **Open the game** (GitHub Pages URL) → action bar **Import** (or the catalog's
   *Import local GLB*). The import wizard opens:
   1. **Select** — pick the `.glb` (on iPhone: Files app → Downloads).
   2. **Analyze** — real statistics (triangles, vertices, meshes, materials,
      textures and sizes, estimated texture memory, file size, bounds) and
      warnings (missing normals/UVs/textures, invalid material slots,
      unsupported extensions, over-budget values, single-material limits).
   3. **Preview** — try all lighting presets and Front/Side/Top/¾ views.
   4. **Presentation** — auto-orient, ±90° rotations, visual scale, centering,
      framing margin, *Use current view* as default angle, default lighting
      preset and presentation mode. Nothing modifies the file.
   5. **Details** — name, fictional collection/manufacturer, category,
      description, author, source URL, licence, attribution, status.
   6. **Save** — stores the GLB + metadata + thumbnail in IndexedDB on this
      device. It appears under **My library** in the catalog.
6. **Check materials** in the *Materials* tab (roughness/metalness, normal
   intensity, presets) and *Surface* tab (condition preview). Restore at any time.
7. **Edit or remove** later from the *Info* tab (*Edit presentation & details*,
   *Remove from library* with confirmation).

Library data lives only in this browser on this device. Browsers or the OS
may clear it; keep your original GLB files. Settings → *Request persistent
storage* asks the browser not to evict it (it may refuse).

## 2. File organisation (deployed assets)

```
public/assets/
  manifest.json          bundled asset manifest (see §3)
  models/knives/<id>.glb one file per catalog entry, kebab-case id
  models/workshop/, models/props/   later phases
  textures/  hdri/  audio/  thumbnails/<id>.webp
```

* File name = catalog `id`. Never overwrite a released asset with different
  content — add `-v2` so caches and saved data stay consistent.
* Keep originals and licence proof outside `public/`.

## 3. Adding a model to the deployed catalog

**Recommended (Phase 03):** use the developer catalog manager and export a
catalog manifest — see `docs/CATALOG_MANAGEMENT.md`. The simpler Phase 02
asset manifest below still works for quick additions.

### Asset manifest (Phase 02 format)

Edit `public/assets/manifest.json` (from the GitHub app/website) — no code
changes. A documented example: `docs/examples/asset-manifest.example.json`.

```json
{
  "schema": "tactical-blades.asset-manifest",
  "version": 1,
  "assets": [
    {
      "id": "slot-tracker",
      "displayName": "Tracker T-01",
      "manufacturer": "Fictional Forge Co.",
      "category": "tracker",
      "description": "In-game description.",
      "modelPath": "assets/models/knives/tracker-t01.glb",
      "assetAuthor": "Your name (generated with Meshy)",
      "license": "Exact terms you obtained it under",
      "sourceURL": null,
      "assetStatus": "in-review",
      "presentation": { "autoOrient": true, "rotationDeg": [0, 90, 0], "lightingPreset": "industrial" }
    }
  ]
}
```

* An entry whose `id` matches a built-in placeholder slot replaces it.
* Invalid entries are skipped (with a console warning), never half-loaded.
  `npm test` validates the documented example; CI builds every PR.
* Copy the presentation values you chose in the wizard (rotation, scale,
  default view…) into `presentation` so the deployed asset looks identical.
* Upload the GLB to `public/assets/models/knives/` in the same commit.

## 4. Cosmetic material requirements

Variants override material parameters (colour, metalness, roughness) on
materials whose **name contains** `materialMatch` (`*` = all).

* Single-material Meshy exports: only whole-object variants (`*`).
* Per-part finishes need separate, named materials (`blade_steel`,
  `handle_g10`, …) in the source file.
* Colour overrides multiply the base-colour texture; keep it fairly neutral if
  strong colour variants are planned.

## 5. Texture optimisation

* 1K–2K, power of two; Meshy's 4K textures cost ~85 MB of GPU memory each set.
* The game decodes DRACO, Meshopt and KTX2. Optional (computer or CI):
  `gltf-transform optimize in.glb out.glb --compress meshopt --texture-compress ktx2`.

## 6. Licence & attribution tracking

* `assetAuthor`, `license`, `sourceURL` (real https page or `null`),
  `attribution` (text the licence requires). **Never guess**.
* Status lifecycle: `user-imported` (personal, unverified) → `in-review`
  (model present, checks pending) → `licensed` (licence + author confirmed —
  enforced by validation).
* Check Meshy's current terms for your plan and record the date checked.
* No ripped game assets, no recreations of trademarked designs without
  permission; manufacturer names are configurable data only.

## 7. Bundled third-party assets

Every file below comes from [Poly Haven](https://polyhaven.com). Its licence
page (https://polyhaven.com/license, checked 2026-12-04) says that all of its
assets are CC0 1.0: public domain, free for commercial use, redistributable,
with no attribution required. We credit the authors anyway. The source files
were downloaded from Poly Haven's own API (`api.polyhaven.com`,
`dl.polyhaven.org`), at 1K, in glTF or HDR form.

Processing (gltf-transform CLI, computer side):
`optimize --compress meshopt --texture-compress webp`, with textures at 1024
for the knives and 512 for the props. The props were also simplified
(`--simplify-ratio 0.35 --simplify-error 0.002`); the knives were not. The
output uses `EXT_meshopt_compression`, `EXT_texture_webp` and
`KHR_mesh_quantization`, which `AssetManager` and `MissionProps` decode. The
HDRI is the unmodified 1K `.hdr`.

| File | Source | Author | Size | Triangles |
|---|---|---|---|---|
| `models/knives/fish-knife.glb` | https://polyhaven.com/a/fish_knife | Mateusz Sadek | 493 KB | 2.7k |
| `models/knives/machete.glb` | https://polyhaven.com/a/machete | Ulan Cabanilla | 495 KB | 3.0k |
| `models/knives/ornate-medieval-dagger.glb` (with scabbard) | https://polyhaven.com/a/ornate_medieval_dagger | Sofia Pahaoja | 378 KB | 6.3k |
| `models/props/old-tyre.glb` | https://polyhaven.com/a/old_tyre | MP | 113 KB | 2.0k |
| `models/props/ocean-buoy.glb` | https://polyhaven.com/a/ocean_buoy | Mateusz Sadek | 185 KB | 4.3k |
| `models/props/lifebuoy.glb` | https://polyhaven.com/a/lifebuoy | Hank Kaamura | 147 KB | 3.8k |
| `models/props/metal-jerrycan-green.glb` | https://polyhaven.com/a/metal_jerrycan_green | Ulan Cabanilla | 154 KB | 3.4k |
| `models/props/propane-tank.glb` | https://polyhaven.com/a/propane_tank | Slinc | 105 KB | 3.1k |
| `models/props/plastic-crate-02.glb` | https://polyhaven.com/a/plastic_crate_02 | Fabi_G | 109 KB | 2.5k |
| `models/props/industrial-wall-lamp.glb` | https://polyhaven.com/a/industrial_wall_lamp | Kuutti Siitonen | 166 KB | 3.5k |
| `hdri/blue-lagoon-night.hdr` (1024×512) | https://polyhaven.com/a/blue_lagoon_night | Greg Zaal | 1.6 MB | — |

Where each one is recorded in code:

- **Knives:** `public/assets/manifest.json`. Each entry is `licensed`, with
  its author, source URL, licence text and attribution.
- **Props:** `src/data/missionProps.ts` (`PROP_MODELS`).
- **HDRIs:** `src/data/hdris.ts`.

`tests/missionProps.test.ts` checks that every file listed in those records
is bundled, is CC0 and has an https source.

The knives are display pieces in the workshop. They are not mission
viewmodels: the first-person blades stay procedural, because each one has its
own moveset and grip data.
