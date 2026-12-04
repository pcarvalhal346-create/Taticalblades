# Roadmap

Phases are delivered one at a time; a phase starts only after the previous one
is reviewed. "Done" always means: typecheck, tests and build pass, browser
checks performed, and an honest report of what still needs real-device testing.

The project has two tracks. **Operations (M1–M6)** is the first-person stealth
game; the **Workshop (01–10)** track is the hub where knives are inspected,
collected and customised, and later becomes the armoury between missions.

# Operations track

## Phase M1 — Playable prototype ✅
Fullscreen mission mode on the shared engine (the bench stays alive), touch
joystick/look and keyboard/mouse controls, grey-box test compound from level
data, deterministic simulation (movement + collision, NPC patrols on a nav
grid, view cones with height-aware line of sight, detection meter, noise,
suspicion/investigate/search states, body discovery), contextual takedowns
from behind (eliminate / neutralise) with stylised choreography, optional
blood effects, results and ranks. See `docs/MISSION_SYSTEM.md`.
Not done: real character/knife assets, audio, combat after detection (fail).

## Phase M2 — Knife system ✅
Four knives as data (karambit, tanto, tracker, trench knife) with their own
tempo, reach, impact noise and 2–4 moves each; moves pick a game zone
(high / low / weapon), an outcome (eliminate / neutralise / disarm) and a
context (from behind / face to face) and play a motion template scaled by
the knife's tempo. Focus mode (time ×0.2 for 2.5 s) to choose a move; front
disarms of baton-armed guards, who reel for 3.2 s and then raise the alarm
unless taken down; per-knife placeholder viewmodels (reverse grip, ring,
knuckle guard); new figure reactions (sweep, stagger, fall direction, dropped
baton); knife loadout on the Operations screen and in the briefing.
Not done: real knife/character assets, audio, saving the loadout to the
profile/inventory (M5).

## Phase M3 — Stealth AI ✅
Light/shadow visibility from the level's lamps (IN SHADOW / LIT tag), thrown
bolts as distractions, carrying and hiding bodies in hide spots, radio
check-ins that downed guards miss, alert phases (normal / caution / alert)
with wary guards and hunting, and a slowed counter window when spotted —
detection no longer ends the mission; being caught during the alert does.
Not done: audio, open combat, guards reacting to each other's radio calls,
real assets.

## Phase M4 — First authored mission ✅
**Low Tide**: a fictional harbour depot (80 × 60 m) with a target routine
(four labelled stops) and an escort, three collectible intel items (routine,
a door code, a bonus ledger), a locked service door, three routes (lit yard,
dark warehouse, crawl under a pipe rack through a fence) and two exits (the
breach point, a launch at the pier). New level features as data: raised and
see-through solids, water, doors, intel, exits, roofs. Procedural art pass:
harbour water and quay edges, walk-in warehouse with racks, chain-link
fences, pipe rack, moored launch, freighter on the horizon.
Not done: licensed/Meshy art — no licensed mission assets exist yet (moved
to M6), audio.

## Phase M5 — Link to the workshop ✅ (this build)
Armoury in the Operations screen: the karambit is issued, the other knives
are requisitioned with fictional credits or issued by an owned inventory item
of a linked catalog category (carried with its name and finish). Workshop
finishes become mission finishes (bought, or carried over from owned items)
and tint the first-person knife. Mission rewards (XP + credits) through
idempotent ledger keys: first completion, first Shadow/Ghost, each extracted
intel, per-run field pay. Saved mission records (attempts, best rank, score,
fastest time, intel) on the cards, briefing, results and profile; four new
achievements; save v3 with migration.
Not done: imported GLBs as first-person models, economy tuning from real
play, audio.

## Phase M6 — Content & device optimisation
- More knives, enemy types and missions; licensed/Meshy art for missions;
  real-device performance work.

# Workshop track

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
