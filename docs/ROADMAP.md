# Roadmap

Phases are delivered one at a time; a phase starts only after the previous one
is reviewed. "Done" always means: typecheck, tests and build pass, browser
checks performed, and an honest report of what still needs real-device testing.

## Phase 01 — Core engine ✅ (this build)
Reusable renderer and loop (render-on-demand, context-loss recovery), quality
presets, inspection bench scene, asset manager (GLB, DRACO, Meshopt, KTX2,
progress, cache, cancellation), auto framing, touch/mouse inspection camera,
local GLB import, typed catalog schema, responsive game UI, error states, docs.

## Phase 02 — Visual rendering & asset pipeline
- First licensed knife assets (Meshy or purchased) through the documented pipeline.
- Real HDRI environment option (licensed, e.g. CC0) with KTX2/`.hdr` loading.
- Asset optimisation script (gltf-transform: Meshopt, KTX2, texture resize).
- Thumbnail generation, material validation report, optional subtle post-processing (SMAA/AO) on HIGH.

## Phase 03 — Catalog & collection
- Catalog driven from JSON, filters/search, manufacturer collections (configurable names).
- Player collection persisted in IndexedDB; COLLECTION tab unlocked.

## Phase 04 — Advanced inspection
- Hotspots/annotations, measurement tool, lighting presets, macro mode,
  visual exploded views for models authored with separate components.

## Phase 05 — Cosmetic customisation
- Finish/coating/handle-colour variants per material slot, KHR_materials_variants support,
  saved loadouts.

## Phase 06 — Virtual workshop
- Navigable workshop scene reusing the engine; workbench stations; WORKSHOP tab unlocked.

## Phase 07 — Abstract crafting & restoration minigames
- Fictional, game-abstracted minigames (rust removal, polishing, assembly order).
  No real-world manufacturing instructions.

## Phase 08 — Economy & career
- Customer orders, currency, reputation, progression, unlocks.

## Phase 09 — Mobile optimisation
- Device-lab testing, adaptive quality (auto-downgrade on low FPS), texture streaming,
  memory budgets, battery profiling.

## Phase 10 — Release preparation
- PWA (manifest, service worker, offline cache), audio pass (Web Audio API),
  accessibility audit, localisation, store/legal pages, licence/attribution screen.
