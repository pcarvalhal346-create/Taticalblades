# Asset Quality Standard

Applies to every model that can appear in the catalog or library. The import
wizard and `assets/AssetAnalyzer.ts` check most of this automatically; the
rest is a visual checklist.

## 1. Budgets (configurable in `ASSET_BUDGETS`)

| | Primary inspection asset | Secondary workshop asset |
| --- | --- | --- |
| Triangles | 10k–25k target, warn > 60k | 0.5k–8k, warn > 15k |
| Textures | 1024–2048 px | ≤ 1024 px, shared |
| GLB size | < 5 MB preferred | < 2 MB |
| Materials | ≤ 4 (≤ 3 ideal) | ≤ 2 |
| Draw calls | ≤ 8 | ≤ 3 |
| Texture memory (est.) | < 64 MB | < 16 MB |

Budgets are guidance, not rejection limits: higher-quality models are allowed
when target devices render them comfortably (check with the performance
overlay on a real phone).

## 2. Visual quality criteria

* Clean silhouette, no floating fragments, no baked background or hands.
* Steel reads as metal: metalness ≈ 1, roughness varied (0.1–0.5), not a flat
  grey plastic. Coatings and polymers are dielectric (metalness ≈ 0–0.3).
* No strong baked highlights/shadows in the base colour (they look
  “double-lit” under real lights). Check with *Technical Inspection* and by
  rotating the environment.
* Normals correct (no black or inverted faces under HIGH quality).
* Real-world scale in metres (the analyzer shows bounds in mm).
* No real trademarks, logos or engravings unless permission exists.

## 3. Texture requirements

* Base colour sRGB; normal (OpenGL / glTF convention), metallic-roughness
  (G = roughness, B = metalness), optional AO linear.
* Power-of-two sizes recommended; 2048 max for primary assets.
* Prefer KTX2/Basis for large sets (decoder is built in).

## 4. Meshy compatibility

| Typical Meshy issue | What the game does | What you can do |
| --- | --- | --- |
| Upright / rotated export | Auto-orient (long axis → X, thin axis → camera) | Rotate ±90° in wizard step 4 |
| Arbitrary scale | Normalised display scale, bounds reported | Visual scale slider |
| Very high polycount | Warning in analysis | Remesh/reduce in Meshy before export |
| One combined mesh / one material | Works; inspector explains customisation limits | Request separate parts in Meshy if variants are needed |
| Missing material names | Auto-labelled “Material N” | — |
| Large embedded textures | Size/memory warnings | Choose 1K/2K textures on export |
| Baked highlights | Emissive check; visual review under presets | Regenerate textures / adjust in inspector |
| Extra empty nodes | Reported, harmless | — |

## 5. Licensing requirements

* Every available asset needs author, licence and (if any) a real source URL.
  Unknown = left empty, never guessed.
* Status `licensed` requires licence + author (validated). Use `in-review`
  until checked, `user-imported` for personal/unverified models.
* AI-generated models are visual representations, not accurate replicas of
  real products. Do not use manufacturer names or designs without permission.

## 6. Validation workflow

1. Import in the wizard → read *Analyze* (errors, warnings, notes).
2. *Preview* under all four lighting presets, both presentation modes.
3. Fix orientation/scale/framing in *Presentation*; save a default view.
4. Fill *Details* (provenance + licence) → save to the library.
5. On a real phone: rotate/zoom smoothly on LOW and MEDIUM, check the
   performance overlay.
6. For the deployed catalog, follow `docs/ASSET_PIPELINE.md` §3.

## 7. Static vs multi-mesh assets

* **Static single-mesh** (typical Meshy): full inspection, lighting, wear and
  whole-object material presets. No per-part finishes, no exploded views.
* **Multi-mesh with named materials**: per-material edits and catalog variants
  matched by material name (e.g. `blade_*`, `handle_*`).
* Exploded views and part-level interaction (Phase 04+) require authored,
  separated components; the game never invents parts that are not in the file.
