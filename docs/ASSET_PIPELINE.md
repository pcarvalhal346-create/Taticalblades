# Asset Pipeline

How 3D assets get from Meshy (or another source) into the game, and how their
licences are tracked. Applies to every model in `public/assets/models/`.

## 1. Meshy → Three.js workflow

1. **Generate** in Meshy (text/image to 3D). For knives, prefer prompts that
   describe a *display prop*: clean silhouette, PBR materials, no hands, no
   background, no sheath unless wanted as a separate asset.
2. **Refine/remesh in Meshy** to a target of **10k–25k triangles** for a
   primary inspection asset (Meshy's remesh/"polycount" option).
3. **Texture** with PBR maps (base colour, metallic, roughness, normal).
   Choose **1K or 2K** texture resolution.
4. **Export as GLB** (glTF 2.0 binary). FBX/OBJ/USDZ are not used by the game.
5. **Quick check in the game**: open the deployed game on your phone →
   *Import GLB* → pick the file. Inspect it (rotate, zoom, quality HIGH/LOW).
   Read the *Technical data* panel: triangles, materials, textures, bounds.
6. **Validate** against the checklist in §5. Fix in Meshy and re-export if needed.
7. **Add to the catalog** (§3) and commit.

Optional (Phase 02, needs a computer or CI): compress with
[gltf-transform](https://gltf-transform.dev): `gltf-transform optimize in.glb out.glb --compress meshopt --texture-compress ktx2`.
The game already decodes DRACO, Meshopt and KTX2.

## 2. File organisation

```
public/assets/
  models/
    knives/      <id>.glb             one file per catalog entry, kebab-case id
    workshop/    workshop scene props (Phase 06)
    props/       display stands, cases, tools
  textures/      shared textures (rare: GLBs embed their own)
  hdri/          licensed environment maps (Phase 02)
  audio/         Web Audio assets (Phase 10)
  thumbnails/    <id>.webp, 512×512, catalog thumbnails
```

- File name = catalog `id` (e.g. `models/knives/tracker-t01.glb`).
- Never overwrite a released asset in place with different content — bump the
  id or add `-v2` so caches and saved collections stay consistent.
- Keep the original Meshy export (or source file) **outside** `public/` (or in
  a separate storage), together with its licence proof.

## 3. Adding a model to the catalog

Edit `src/data/catalog.ts` and replace a placeholder slot (or add an entry):

```ts
{
  id: 'tracker-t01',
  displayName: 'Tracker T-01',
  manufacturer: 'Fictional Forge Co.',   // configurable; no real-brand claims
  category: 'tracker',
  description: 'Short in-game description.',
  modelPath: 'assets/models/knives/tracker-t01.glb', // relative, no leading "/"
  thumbnailPath: 'assets/thumbnails/tracker-t01.webp', // or null
  cosmeticVariants: [],
  rarity: 'rare',
  assetAuthor: 'Your name (generated with Meshy)',
  sourceURL: null,                         // only a real, verified https URL
  license: 'Owned by project — Meshy output under the account plan terms',
  attribution: null,
  assetStatus: 'in-review',                // → 'licensed' once §6 is complete
  display: { autoOrient: true },           // or rotationDeg: [x, y, z]
}
```

`npm test` validates every entry (licence rules, paths, variants). CI runs it
on each pull request, so a broken entry is caught before deploy.

`display` options:
- `autoOrient: true` — longest axis horizontal, thinnest axis towards the camera.
- `rotationDeg: [x, y, z]` — explicit fix when auto-orientation is wrong.
- `displaySize` — rarely needed; the default normalises the largest dimension.

## 4. Cosmetic material requirements

Cosmetic variants override **material parameters** (colour, metalness,
roughness) on materials whose **name contains** `materialMatch`.

- Single-material Meshy exports: use `materialMatch: '*'` (affects the whole model).
- For per-part finishes (blade vs handle), the GLB must have **separate,
  meaningfully named materials** such as `blade_steel`, `handle_g10`,
  `hardware_screws`. Rename materials in Blender (or ask for separate parts in
  Meshy) before export.
- Colour overrides multiply the base-colour texture: keep base-colour textures
  fairly neutral if you plan strong colour variants.
- Swatch and colours are `#rrggbb`; metalness/roughness are 0–1.

## 5. Texture optimisation & visual validation checklist

| Check | Target |
| --- | --- |
| Triangles | 10k–25k for primary assets (Info panel) |
| GLB size | < 5 MB (hard ceiling 15 MB for primary assets) |
| Textures | 1K–2K, power of two, ≤ 4 maps per material |
| Materials | ≤ 3 per knife; named per part if variants are planned |
| Scale | Real-world metres (bounds in Info panel ≈ real knife size) |
| Orientation | Displays correctly with `autoOrient` or an explicit `rotationDeg` |
| Normals | No black/inverted faces when rotating under HIGH quality |
| Silhouette | Clean edge, no floating fragments, no baked background |
| Look | Metal reads as metal (metallic ≈ 1, varied roughness), grips read matte |
| Content | No hands, no environment geometry, no real trademarks/logos |
| Mobile | Smooth rotation on LOW on a real phone |

## 6. Licence & attribution tracking

Every model needs a provenance record **before** it can be `licensed`:

- `assetAuthor`: who made it (person/studio, or "generated with Meshy by <you>").
- `license`: the exact licence or terms (e.g. "CC-BY-4.0", "Purchased — <store>
  standard licence", "Meshy output — <plan> terms as of <date>").
- `sourceURL`: the real page where it was obtained, or `null`. **Never guess.**
- `attribution`: text that must be displayed in-game, if the licence requires it.

Rules:
- Check Meshy's current terms for your plan (commercial-use rights can depend
  on the subscription tier) and record the date you checked.
- Do not use models ripped from other games or recreations of trademarked
  designs. Fictional manufacturer names only, unless a real agreement exists.
- Keep licence proof (receipts, screenshots of licence pages) outside the repo.
- `assetStatus` lifecycle: `placeholder` → `in-review` (model added, checks
  pending) → `licensed` (all of §5 and §6 done).
