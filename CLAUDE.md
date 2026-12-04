# CLAUDE.md — TACTICAL BLADES

Persistent instructions for anyone (human or AI) developing this repository.
Read this file fully before changing code.

## 1. Vision

A single-player, **first-person stealth game** in the browser (mobile first)
built around knives, plus a **workshop/collection hub** where knives are
inspected, collected and customised. The two tracks are in `docs/ROADMAP.md`:

- **Operations (M1–M6):** missions on stealth maps. The player approaches
  unseen and uses contextual takedowns. Each knife type will have its own
  moveset (eliminate, neutralise, disarm). See `docs/MISSION_SYSTEM.md`.
- **Workshop (01–10):** inspection, collections, exploded views, cosmetic
  customisation, abstract restoration minigames, economy. Later it becomes
  the armoury between missions.

Content rules (non-negotiable):
- Violence is **stylised**. Takedowns are short choreographed sequences with
  cuts and camera motion. Blood is limited to optional stylised effects behind
  the **Blood effects** setting, and the game must stay fully playable with it
  off.
- Takedowns, zones and knife "styles" are game abstractions. Never write
  content that works as real-world knife fighting technique, anatomy
  targeting, manufacturing, sharpening, heat-treat or weapon-modification
  instructions.
- Map style may follow the stealth genre but must not copy a specific
  existing game (names, characters, gadgets, levels, look). Target names are
  fictional code names.
- **All crafting/restoration mechanics are fictional game abstractions.**

The project owner develops **from a smartphone** (GitHub web/app + Meshy for
3D assets). Prefer workflows that need no local tooling: CI builds, GitHub
Pages previews, configuration through data files.

## 2. Stack (versions are pinned exactly in package.json)

- three.js 0.187.0 (WebGL 2 renderer, glTF 2.0 / GLB, PBR)
- TypeScript 5.9 (strict), Vite 8, Vitest 5, fake-indexeddb (tests only)
- No React / UI frameworks / physics engines / mandatory backend.
- Must stay deployable to any static host (relative `base: './'`) and
  PWA-ready (no server-only features).
- IndexedDB (via `state/db/Database.ts`, versioned migrations) for binary
  assets and game data; localStorage only for small preferences.
- Web Audio API for sound, synthesised at run time (`src/audio/`; no audio files).

Never bump a dependency without running `npm run typecheck && npm test && npm run build`.

## 3. Architecture

```
src/
  core/        Engine (hosts one GameScene, renderNow for captures), Renderer
               (WebGL, context loss, DPR, on-demand shadow maps), GameLoop,
               EventBus, GameEvents
  rendering/   QualityManager, LightingPresets, Lighting (key/fill/rim),
               EnvironmentManager (PMREM studios/HDRI), StudioStage (bench,
               floating catcher, backdrop), ContactShadows (baked)
  materials/   MaterialManager (non-destructive clones), MaterialPresets,
               SurfaceCondition (wear shader layer), TextureLibrary,
               proceduralTextures (pure JS generators)
  camera/      InspectionCameraController (orbit, views, insets), framing maths
  input/       ViewportInput (scroll/zoom prevention, double-tap, file drop),
               MissionInput (touch joystick/look, keyboard, pointer lock)
  assets/      AssetManager (GLTF+DRACO+Meshopt+KTX2, cache, progress),
               AssetAnalyzer, ModelPreparer, DemoSpecimen, dispose, validation
  scenes/      GameScene interface, InspectionScene, mission/ (MissionScene,
               MissionWorld grey-box, NpcFigure, VisionCone, Viewmodel, effects)
  systems/     InspectionController, MissionRunner, PerformanceMonitor, AdaptiveQuality,
               PhotoCapture, ThumbnailService, FullscreenService
  state/       SettingsStore (localStorage), db/Database (IndexedDB, migrations),
               AssetLibrary (imported GLBs), SaveGame (schema, migrations,
               backups), SaveSystem (autosave, local catalog, thumbnails)
  data/        missions/ (level data), knives (mission movesets), builtinCatalog (groups, collections, variants, slots), catalog
               manifests, presentation, legacy CatalogEntry types/validation
  game/        types (Blade/Asset/Item/Variant/Collection/Profile/SaveGame),
               Registry, CatalogQuery, Inventory, Collections, Progression,
               Achievements, Armoury (mission loadout/rewards/records, pure),
               GameSession (single owner of player state),
               mission/ (pure stealth simulation: geometry, navigation,
               perception, Npc, knives, takedowns, MissionSimulation, rating)
  ui/          Framework-free DOM: AppShell (nav + screen host + inspection
               layout), inspection panels, wizard, photo mode, onboarding,
               MissionHud, screens/ (home, missions, catalog, inventory,
               collections, profile, dev)
  audio/       AudioEngine (single AudioContext, buses, offline render),
               MissionAudio (ambience, footsteps, event cues), voices, soundMath
  styles/      main.css (design tokens + layout)
tests/         Vitest unit tests (pure logic + fake IndexedDB; no WebGL)
docs/          MISSION_SYSTEM, ASSET_PIPELINE, ASSET_QUALITY_STANDARD, RENDERING_PIPELINE,
               DATA_ARCHITECTURE, SAVE_SYSTEM, CATALOG_MANAGEMENT,
               PROGRESSION_SYSTEM, ROADMAP, examples/
public/assets/ Static assets + manifest.json
```

Rules:
- **One renderer, many scenes.** New scenes implement `GameScene` and are
  hosted with `engine.setScene()`. Never create a second `WebGLRenderer`.
- **Systems talk through the EventBus** (`GameEvents`). Add new events there.
- **Render on demand.** After mutating anything visible outside `update()`,
  call `engine.invalidate()`. `update()` returns `true` only while animating.
- **Every load ends** in `model:loaded`, `model:failed` or `model:cancelled`.
  Never introduce a path that can leave the loading overlay up.
- **Dispose what you create** (`disposeObject3D`, `.dispose()` on geometries,
  materials, textures, render targets). Cached glTFs are owned by AssetManager.
- GPU-only resources (PMREM targets) must be rebuilt in `onContextRestored()`.
- **Never mutate imported/cached materials.** All edits go through
  `MaterialManager` clones; originals are restored on detach.
- **Static scene = no per-frame shadow work.** After changing the object,
  its pose or lights call `InspectionScene.markStaticDirty()`.
- Analysis runs before display preparation (`AssetManager` returns
  `{ gltf, report }`); never "fix" the user's file silently.
- Presentation settings (`data/presentation.ts`) are display-only and must
  be sanitised when read from storage or manifests.
- **Player state has one owner: `GameSession`.** UI and systems call its
  methods; it emits typed events (`MODEL_INSPECTED`, `ITEM_ACQUIRED`, …,
  `SAVE_COMPLETED`) and autosaves. Never mutate profile/inventory elsewhere.
- **Rewards are idempotent** (`grantReward` + ledger key). Every new XP source
  needs a stable key; achievements must be driven by real state/events.
- **Catalog content is data, not code.** New models arrive through manifests
  or the developer manager; no per-model UI or code paths.
- Separate verified real-world information from fiction (`VerifiedText`);
  "verified" requires an https source. Never write specifications, usage or
  effectiveness content.
- One WebGL context: thumbnails render off-screen with the shared renderer.
- One `AudioContext` (`AudioEngine`), created on a user gesture and suspended
  when nothing plays. Sound is presentation: it reads game state and events,
  never decides gameplay. No recorded audio ships without a verified licence.
- **Missions:** gameplay lives in `MissionSimulation` (deterministic,
  render-free, unit-tested). Scenes, HUD and input read it and never decide
  gameplay. Levels, NPCs, knives and their moves (motion templates) are data;
  a new knife is a `KnifeDefinition` that passes `validateKnife`. A mission is
  hosted with `engine.setScene(scene, { disposePrevious: false })` so the
  bench survives. Optional `GameScene.activate()` / `renderFrame()` restore
  renderer state and draw the viewmodel pass.
- Mission shadow maps are static. Moving figures never cast into them
  (blob shadows instead).
- Non-inspection screens suspend the render loop.
- Version every persisted shape (IndexedDB `MIGRATIONS`, `SAVE_VERSION` +
  `SAVE_MIGRATIONS`, manifest/backup `version`) and add tests for migrations.
- Keep pure logic (maths, validation, parsing) free of DOM/WebGL so it can be
  unit-tested in Node.

## 4. Coding conventions

- TypeScript strict; no `any` (use `unknown` + narrowing).
- Classes for stateful systems, plain functions for pure logic.
- File names: `PascalCase.ts` for classes, `camelCase.ts` for function modules.
- No empty placeholder modules; create a module when it has real code.
- Avoid allocations inside per-frame code (reuse vectors, typed arrays).
- UI: build DOM with `ui/dom.ts#el`; never inject untrusted strings via `html`.
- CSS: use the tokens in `styles/main.css`; mobile breakpoint is
  `(max-width: 820px), (max-height: 500px) and (orientation: landscape)` and is
  duplicated in `ui/AppShell.ts` — keep them in sync.
- Commit messages: imperative, explain *why*.

## 5. Design principles

- The inspected object is always the visual focus.
- Graphite backgrounds, industrial greys, off-white type, restrained amber
  accent (`--amber`). Thin separators, uppercase tracked labels, mono numerics.
- No neon, cyberpunk glow, heavy bloom, cartoon styling, floating dashboard
  cards or decorative background geometry.
- Unavailable features are shown **locked and labelled** (e.g. "Phase 06"),
  never as fake working systems.
- Touch targets ≥ 44 px; respect safe-area insets; support portrait and
  landscape phones.

## 6. Mobile constraints (primary target: mid-range smartphones)

- Default quality is LOW on touch devices / ≤4 GB RAM / ≤4 cores.
- DPR is capped per preset (1 / 1.5 / 2). Never render at raw DPR 3.
- Primary inspection asset budget: ~10k–25k triangles, 1K–2K textures,
  GLB < 5 MB (prefer Meshopt/DRACO + KTX2 for larger assets).
- Loop suspends when the tab is hidden and sleeps when idle.
- Performance claims require real-device testing; never promise a frame rate.

## 7. Asset licensing (non-negotiable)

- **Never invent** asset URLs, authors or licences. Unknown = `null`.
- A catalog entry with `assetStatus: 'licensed'` must have `modelPath`,
  `license` and `assetAuthor` (enforced by `validateCatalogEntry` + tests).
- Never present a procedural or placeholder object as a realistic knife.
  The built-in demo object is explicitly labelled as a demonstration object,
  and the mission "training blade" and figures are labelled as placeholders.
- Real knife *types* (karambit, tanto, tracker…) are fine as categories.
  Branded models need licensed assets and must not imply endorsement.
- Manufacturer names are configurable data. Do not claim brand partnerships
  or verified reproduction accuracy.
- Track provenance per asset (see `docs/ASSET_PIPELINE.md`).
- No HDRI, texture or model ships unless its licence is verified; the
  procedural studio is the default environment.
- Material presets and surface conditions are *visual only* — never
  metallurgy, manufacturing recipes or functional performance values.

## 8. Rules for future phases

- Do not start a new phase without the owner's go-ahead; finish and document
  the current one first.
- Extend, don't rewrite, the core (`core/`, `rendering/`, `assets/`). If a core
  change is needed, keep `GameScene` and `GameEvents` backward compatible.
- Persistent game data goes into IndexedDB through `SaveSystem` /
  `state/` stores; settings stay in `SettingsStore`.
- Every phase ends with: `npm run typecheck`, `npm test`, `npm run build`,
  browser checks, an honest report separating tested vs. untested behaviour.

## 9. Commands

```
npm install        # install pinned dependencies
npm run dev        # dev server (LAN-accessible with --host)
npm run typecheck  # tsc --noEmit
npm test           # vitest unit tests
npm run build      # typecheck + production build to dist/
npm run preview    # serve dist/ locally
```
In dev builds (or with developer tools enabled) `window.__tb` exposes engine, scene,
controller, session and registry for debugging. Developer tools: Settings →
*Developer tools* or `?dev=1`.
