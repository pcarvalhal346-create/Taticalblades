# Catalog Management (smartphone workflow)

Adding a Meshy model to the **permanent** catalog without a computer.

## 0. Enable developer tools

Settings → *Developer tools* (or open the game with `?dev=1`). A **DEV**
section appears in the navigation. Developer edits live only in this
browser until exported.

## 1. Import the GLB

*Import GLB* (inspection bench, Catalog or DEV). Follow the wizard
(`docs/ASSET_PIPELINE.md` §1): analyse, preview, set presentation, fill
author/licence, **Save to library**. This creates an available local entry
(`local-<id>`) you can already inspect and own on this device.

## 2. Create / edit the catalog entry (DEV → New entry)

| Field | Notes |
| --- | --- |
| ID | Stable kebab-case, e.g. `tracker-t01`. Never reuse ids. |
| Display name, category | Required. |
| Maker group + label | Use *Fictional Workshops* unless you have written permission for a brand. Proposed brand groups are flagged. |
| Asset | Pick the library asset (or a bundled asset). Without an asset the entry is *catalog-only*. |
| Availability | *Available* requires an existing asset (validated). |
| Rarity / value | Fictional gameplay attributes. |
| Collections, finishes | Assign membership and compatible cosmetic finishes. |
| Encyclopedia fields | Leave **Unknown** unless you have a real source. *Verified* requires an https source URL — otherwise it is saved as *Unverified*. |

*Validate & save* checks required fields and references. *Preview* opens the
player-facing detail. *Regenerate thumbnail* re-renders the catalog image.
*Reference validation* lists broken links across the whole catalog.

## 3. Export and publish

1. DEV → **Export manifest** → `tactical-blades-catalog.json`
   (schema `tactical-blades.catalog-manifest`). Library assets are rewritten
   to their future bundled path `assets/models/knives/<entry-id>.glb`.
2. In the GitHub app/website, on a branch:
   * upload the JSON as `public/assets/catalog.json`
     (merge with existing entries if the file already exists);
   * upload each GLB to the path listed under `assets[].storage.path`
     (e.g. `public/assets/models/knives/tracker-t01.glb`).
3. Open a pull request — CI typechecks, tests and builds.
4. Merge → GitHub Pages redeploys; every player sees the entries.

Browser-local edits ≠ repository content: until step 3 is merged, nothing is
published. *Import manifest* loads a manifest back into this browser (e.g. on
another device).

## 4. Before a commercial release

* Every asset: author, licence, `licenseStatus: verified`, developer
  `validation: approved`.
* Brand groups: written permission recorded; otherwise rename to a fictional maker.
* Encyclopedia: only verified facts with sources; no technical specifications,
  usage or effectiveness information.

## Example

`docs/examples/catalog-manifest.example.json` (clearly marked EXAMPLE data).

## Synthetic test data

DEV → *Load 500 / 2000* adds `[TEST]` catalog-only entries in memory to test
catalog performance. They are never saved, never collectible and never count
for collections or XP.
