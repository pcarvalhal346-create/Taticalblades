# Data Architecture

Phase 03 separates every catalog and player concept into its own strictly
typed, versioned structure (`src/game/types.ts`). Ids are stable kebab-case
strings and are never reused for different content.

```
ManufacturerGroup ─┐
CollectionDefinition ─┐          (catalog data: built-in, manifests, local)
CosmeticVariantDefinition ─┐
                           ▼
BladeDefinition ──assetId──► AssetDefinition ──storage──► bundled GLB | IndexedDB GLB | procedural
      ▲                                                           (licence, stats, presentation)
      │ bladeId
ItemInstance ──────────────── (player data: inventory)
PlayerProfile ─────────────── (player data: progression)
SaveGame = { version, profile, inventory }
```

| Concept | Purpose | Key rules |
| --- | --- | --- |
| **BladeDefinition** | A digital collectible model (what is collected) | Real-world fields (`historicalPeriod`, `countryOfOrigin`, `history`, `designHeritage`) are `VerifiedText` with `verified / unverified / unknown`; *verified* needs an https source. Fictional fields (`gameDescription`, `rarity`, `collectionValue`) are clearly separate. `availability` + `collectible` decide what can be inspected/owned. |
| **AssetDefinition** | The visual file + licensing | `storage` = bundled path, IndexedDB library record or procedural builder. `licenseStatus` and developer `validation` are tracked separately. `revision` keys thumbnails. |
| **ItemInstance** | One owned collectible | Unique `instanceId`; many instances may share one blade and one GLB (never duplicated). Own finish, condition, name, shelf, favourite, inspection history. |
| **CosmeticVariantDefinition** | Visual-only finish | `compatibleAssetIds` (`*` = any). No functional effect. Unavailable variants are listed but cannot be selected. |
| **CollectionDefinition** | Group of collectibles | `rule: members` (blades whose `collectionIds` include it) or `all-collectible` (every collectible entry, placeholders included); optional required finishes; fictional XP reward. |
| **ManufacturerGroup** | Catalog grouping | `proposed-brand-group` entries (K25, TOPS Knives, KA-BAR, Gerber, Extrema Ratio, Cold Steel, Benchmade) are proposals: permission `not-requested`, no partnership implied, no product facts stated. |
| **PlayerProfile** | Identity & progression | XP, ledger of granted rewards, achievements with timestamps, favourites, recent inspections, preferences. No personal data beyond a display name. |
| **SaveGame** | Persistent state | `{ schema, version, savedAt, profile, inventory }`, migrated on load (see `docs/SAVE_SYSTEM.md`). |

## Registry

`src/game/Registry.ts` builds an indexed, read-only view from all sources, in
override order:

1. Built-in data (`src/data/builtinCatalog.ts`): groups, collections,
   variants, the demonstration object and one *catalog-only* slot per
   category.
2. Phase 02 asset manifest (`public/assets/manifest.json`, CatalogEntry format).
3. Bundled developer catalog (`public/assets/catalog.json`, catalog manifest format).
4. IndexedDB library records → `lib-<id>` asset + default `local-<id>` blade.
5. Browser-local developer entries (`catalogLocal` store).
6. Synthetic test entries (developer tool, memory only, labelled `[TEST]`).

`isAvailable(blade)` requires `availability: 'available'` **and** a resolvable
asset — a broken reference is shown as unavailable, never as playable.
`isCollectible` additionally excludes demonstration and synthetic entries.
`toCatalogEntry()` bridges to the Phase 01/02 inspection pipeline.

## Queries

`src/game/CatalogQuery.ts` is a pure function: text (name, maker, `#tag`),
categories, maker groups, collections, availability, rarity, favourites,
recent, owned, hide-unavailable, sort by name / rarity / acquisition / date
added, ascending or descending. Tested with 5,000 synthetic entries.

## Example data

* `docs/examples/catalog-manifest.example.json` — developer catalog manifest.
* `docs/examples/asset-manifest.example.json` — Phase 02 asset manifest.
* Test fixtures in `tests/` are clearly synthetic.
