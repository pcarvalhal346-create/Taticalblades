# Roadmap

Phases are delivered one at a time; a phase starts only after the previous one
is reviewed. "Done" always means: typecheck, tests and build pass, browser
checks performed, and an honest report of what still needs real-device testing.

## Phase 01 — Core engine ✅ (this build)
Reusable renderer and loop (render-on-demand, context-loss recovery), quality
presets, inspection bench scene, asset manager (GLB, DRACO, Meshopt, KTX2,
progress, cache, cancellation), auto framing, touch/mouse inspection camera,
local GLB import, typed catalog schema, responsive game UI, error states, docs.

## Phase 02 — Photorealistic rendering & asset pipeline ✅
Four studio lighting presets driving real PMREM environments (procedural
studios, optional/local HDRI), bench & floating presentation, baked contact
shadows and on-demand shadow maps, non-destructive material manager with 11
visual presets and an inspector, visual surface conditions, asset analyzer,
6-step import wizard with IndexedDB library, camera view presets, photography
mode with PNG export, adaptive quality, asset manifest.
Not done (needs assets/permissions): licensed knife models and HDRI files.

## Phase 03 — Catalog, inventory & collection ✅
Separated data model (blades, assets, items, variants, collections, profile,
save game) with registry and migrations; searchable/filterable catalog with
encyclopedia; persistent inventory of individual items; collections with
explicit duplicate/placeholder rules; XP, levels, tiers, achievements;
off-screen thumbnail generator; save system with autosave, backups and
recovery; developer catalog manager with manifest export/import; onboarding.
Not done (needs content/permissions): licensed knife models, verified
historical texts, brand permissions; 3D exhibition room (later phase).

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
