# Mission system (Operations, Phases M1–M5)

The stealth game runs on the same `Engine`/renderer as the inspection bench.
Gameplay rules are pure TypeScript; the 3D scene only presents them.

```
data/missions/        Level data (LevelDefinition): obstacles, NPCs, patrols,
                      spawn, extraction, lamps, hide spots, throwables, doors,
                      intel, exits, roofs. index.ts lists the playable missions
                      (Low Tide, Test Compound).
data/knives.ts        Knife data (KnifeDefinition): shape, tempo, reach, moves
game/mission/
  geometry.ts         XZ maths: yaw convention, circle-vs-box collision,
                      ray casts, height-aware line of sight
  level.ts            Level types, authoring helper box(), validateLevel()
  navigation.ts       NavGrid: occupancy grid + A* + path smoothing
  perception.ts       View cones, visibility 0..1, light level, noise radius
  Npc.ts              NPC awareness state machine (+ stun after a disarm,
                      spotting during a counter window, hunting in alert)
  knives.ts           Knife/move types, motion templates, resolveKnife(),
                      validateKnife(), viewmodel key sampling
  takedowns.ts        Takedown rules: approach context, moves, anchor
  MissionSimulation   Player, NPCs, focus, takedowns, alert phases, radio,
                      bodies, distractions, objectives, events, stats
  rating.ts           Ranks and score
scenes/mission/       MissionScene (GameScene), MissionWorld (grey-box),
                      NpcFigure, VisionCone, Viewmodel, ImpactEffects,
                      ThrowEffects (water, doors, intel markers in MissionWorld)
input/MissionInput    Touch joystick/look, keyboard, pointer lock
ui/MissionHud         HUD, briefing, pause, results (+ rewards, record)
systems/MissionRunner Lifecycle: start, pause, restart, exit, bus events;
                      reads the loadout and saves results via GameSession
game/Armoury.ts       Phase M5: knife/finish ownership, workshop links,
                      loadout resolution, mission rewards, record folding
ui/screens/MissionsScreen  Armoury (knives, finishes, credits) + mission
                      cards with saved records and rewards
```

## Rules

- `MissionSimulation.step(dt, control)` is deterministic and render-free.
  Tests drive whole missions with it (`tests/mission.test.ts`). The scene reads
  its state and never changes gameplay values itself.
- One renderer: `engine.setScene(mission, { disposePrevious: false })` keeps
  the bench alive; leaving a mission hosts the bench again and disposes the
  mission scene. `GameScene.activate()` restores global renderer state
  (exposure, shadow refresh); `renderFrame()` draws the world, then the
  viewmodel after clearing depth, so the blade never clips into walls.
- The moon's shadow map is static (rendered once per level and on quality
  change). Moving figures use blob shadows instead of casting into it.
- All values (speeds, view distances, detection rates, knife tempo, reach and
  noise) are game balance. Takedowns are short, stylised sequences picked
  from a menu; zones are abstract (high / low / weapon). They are not real
  technique, and they must stay that way.

## Yaw convention

`forward(yaw) = (−sin yaw, −cos yaw)`, as for a three.js camera and for
figures built facing −Z. North = −Z (yaw 0), east = +X (yaw −π/2).

## Awareness

| State | Behaviour |
|---|---|
| patrol | Walks patrol points (paths from the nav grid), waits and turns to `look`. |
| suspicious | Stops and turns to the stimulus. Detection rises while it sees the player. |
| investigate | Walks to the last stimulus (peak detection ≥ 0.4, noise or a body). |
| search | Looks around for 4 s, then returns. |
| return | Walks back to its patrol point. |
| spotting | Detection reached 1: it stares at the player during the counter window (see below). |
| alerted | The alarm is raised: the compound goes on alert and every guard hunts the player's last position. |
| subdued / down | Being taken down / out of the mission. |
| stunned | Disarmed: reels for 3.2 s (its detection fills from 0.6 to 1), then raises the alarm unless taken down. |

- Visibility comes from distance, the main cone (45°, 15 m) or peripheral
  vision (80°, 4.5 m, ×0.6), crouching (×0.5 beyond 3 m) and running (×1.35).
  Line of sight runs from eye height 1.6 m to 1.3 m (standing) or 0.75 m
  (crouched), so 1 m crates hide a crouching player.
- Noise: walking 2.2 m, running 7 m, crouching silent. Walls halve the radius.
- An NPC that sees a downed (and not hidden) NPC becomes alarmed (wider
  range, faster detection) and investigates, and the compound goes on caution.
- Outside the normal phase every guard is wary: view range ×1.2 and faster
  detection. In alert, searches last twice as long.

## Stealth AI (Phase M3)

**Light.** `lightAt(x, z, lamps)` gives 0.25 (moonlight) up to 1 under a
lamp (pool radius 5.5 m, matching the glow decals on the ground). Beyond
2.5 m an NPC's visibility of the player is multiplied by
`0.45 + 0.55 × light`, so shadows roughly halve the distance at which you are
noticed. The HUD shows IN SHADOW / LIT.

**Distractions.** The player carries a few bolts (`throwables` in the level,
3 in the test compound). THROW (G) sends one up to 10 m ahead; it stops short
of walls and lands with a 7 m noise that guards hear and investigate.

**Bodies.** CARRY (F) picks up a downed NPC within 1.6 m; carrying limits the
player to 1.3 m/s, prevents running and takedowns, and the body trails
behind. Inside a hide spot (dashed circle by a bin) the button becomes
HIDE BODY: the body is placed there and can no longer be discovered.
Being detected while carrying drops the body.

**Radio check-ins.** Every 45 s each guard that is down and not yet
reported misses its check-in: the compound goes on caution. Hiding a body
prevents discovery but not the missed call.

**Alert phases.**

| Phase | Starts | Ends |
|---|---|---|
| normal | — | — |
| caution | a body found or a missed check-in | 60 s (restarted by new events) |
| alert | the alarm (missed counter, recovered stunned guard) | 30 s after the last sighting, then caution |

**Counter window.** When an NPC's detection fills, it freezes in a
"spotting" state and the world slows to ×0.25 for 1.5 real seconds. If the
player can reach it (any move the knife has for that context, usually a
disarm face to face), the focus menu opens marked COUNTER: a move silences
the spotter and no alarm is raised. Otherwise, or if the window runs out,
the alarm sounds. **Being caught again while the compound is on alert fails
the mission.**

## Knives and moves (Phase M2)

A knife (`data/knives.ts`) is data: a placeholder shape for the first-person
view (blade outline, grip, ring, knuckle guard, colours), a **tempo**
(multiplies every sequence's length), a **reach** (takedown range) and up to
four **moves**. A move has:

| Field | Values |
|---|---|
| zone | `high`, `low`, `weapon` (abstract game zones) |
| outcome | `eliminate`, `neutralize`, `disarm` |
| context | `rear` (from behind, or any side of a stunned NPC), `front` (face to face with an armed guard) |
| motion | template: `arc`, `thrust`, `pommel`, `hook`, `trap`, `chop` |
| reaction | figure reaction: `collapse`, `slump`, `sweep`, `stagger` |
| noise | radius (m) in which other NPCs hear the impact |

`resolveKnife()` turns templates into timings and viewmodel keys
(`duration = template × tempo`). `validateKnife()` enforces the rules: disarms
are exactly the front moves and target the weapon zone; every knife has a
rear eliminate (the target must be eliminated); ranges are bounded.

| Knife | Grip | Tempo | Reach | Moves |
|---|---|---|---|---|
| Karambit | reverse, ring | 0.8 | 1.6 m | Reverse arc (eliminate), Hook sweep (neutralise, low), Ring disarm |
| Tanto | forward | 1.0 | 1.8 m | Straight thrust (eliminate), Pommel strike (neutralise) — no disarm |
| Tracker | forward | 1.15 | 2.0 m | Heavy chop (eliminate), Flat-side strike (neutralise), Blade bind — loud impacts (3–4 m) |
| Trench knife | forward, knuckle guard | 0.95 | 1.7 m | Guard strike, Low sweep (neutralise), Guard trap (disarm), Thrust (eliminate) |

To add a knife: append a `KnifeDefinition` to `KNIVES` (with its `price` in
credits and the `workshopCategories` that issue it) and run `npm test` (the
knife test validates every entry). The armoury and the briefing list it
automatically.

## Takedowns and focus

The candidate is the nearest active NPC within the knife's reach (+0.4 m for
a stunned NPC) that the player looks at (±55°) with line of sight:

- **behind** it (outside its ±100° front arc) → rear moves;
- **stunned** → rear moves from any side;
- **in front of an armed guard** → front moves (disarms), if the knife has one;
- the target only offers eliminate moves.

**Focus** (TAKEDOWN/DISARM button or E) slows the world to ×0.2 for 2.5 real
seconds and freezes the player; the candidate is re-checked every step and
focus closes if it is lost or time runs out. A move can also be chosen
directly with keys 1–4. The sequence moves the player to an anchor 0.75 m
from the NPC on the player's side, plays the move's viewmodel keys and
applies the outcome at `impact`, where its noise radius alerts nearby NPCs.

A **disarm** knocks the guard's baton away and stuns it: finish it (any rear
move) before the stun runs out, or it raises the alarm. Face to face, a guard
detects the player in well under a second, so disarms are for ambushes
(a guard walking around a corner or coming to investigate).

Blood particles, the floor pool and the red vignette play only for
eliminations and only with the **Blood effects** setting on (Settings →
Operations, or the pause menu).

## Authored missions (Phase M4)

**Low Tide** (`data/missions/lowTide.ts`) is the first authored mission: a
fictional freight depot at night. The target, HERON, walks a four-stop
routine (site office → container yard → a call at the end of the pier →
a smoke break behind the warehouse, ~3 min a loop) with an escort.

| Feature | Data | Rules |
|---|---|---|
| Routine | `PatrolPoint.label` on the target's patrol | Once intel reveals it, the stops are marked on the ground and the HUD shows "Now / Next: …". |
| Escort | `NpcSpawn.follow { id, distance }` | Stays behind-right of its leader, scans the flank while it stands still, catches up when left behind; investigates noise and returns to the leader; holds its ground once the leader is down. |
| Intel | `intel[]` (`revealsRoutine`, `unlocksDoor`) | Picked up within 1.3 m. +150 score each; listed in the pause menu. Emits `MISSION_INTEL_FOUND`. |
| Locked door | `doors[]` (a solid) | Blocks the player, sight and sound until its intel is found, then rolls up. NPCs never path through doors. |
| Raised solid | `Solid.base` (`pipeRack()`) | Base ≥ 1.2 m: pass crouched only, and the player is held crouched (no running) while under it — "Low clearance". Base ≥ 1.9 m (lintels) is walked under. NPCs cannot pass under pipe racks. |
| See-through solid | `Solid.seeThrough` (`span('fence', …)`) | Chain-link: blocks movement and thrown bolts, not sight or sound. |
| Water | `kind: 'water'` | Blocks movement, not sight. Drawn as a lowered surface with quay edges; a bounds side mostly lined with water opens onto the sea. |
| Extra exits | `exits[]` | Any exit completes the mission once the target is down. |
| Roofs | `roofs[]` | Visual only (walk-in buildings are `shell` walls). |

Three routes reach the target: the lit north yard; the warehouse, through the
north service door (code in the gate booth) and its dark aisles; and the
dark west passage, crawling under the pipe rack in the fence.

## Armoury and saved results (Phase M5)

Player state still has one owner, `GameSession`; the pure rules live in
`game/Armoury.ts`. Everything is saved in the profile (save v3, see
`docs/SAVE_SYSTEM.md`).

**Knives.** The karambit is issued to everyone (`price: 0`). The others are
requisitioned with credits (tanto 250, tracker 350, trench knife 450) — or
issued by the workshop: owning an inventory item whose catalog category is
in the knife's `workshopCategories` makes that knife available and lets the
player *carry* the item (its custom name and cosmetic finish go into the
mission). Links: karambit ← Karambit; tanto ← Tactical Fixed Blade / Modern
Tactical; tracker ← Tracker-style / Survival; trench knife ← Military
Historical. The mission still uses the placeholder knife model; only the
name and finish come with the item. The inventory item detail has an
*Operations* section with **Carry into missions**.

**Finishes.** Whole-object workshop cosmetic variants (`*` overrides, any
asset, available) become mission finishes (`missionFinishes()`), priced by
rarity (100 / 200 / 350 / 600). A finish is unlocked by buying it (then it
works on every knife) or by owning any inventory item in that finish. The
finish tints the viewmodel blade and accents (colour, metalness, roughness —
visual only). A carried item's finish wins over the knife's armoury finish.

**Credits** are a fictional in-game currency, earned only by playing; there
are no real-money purchases. Purchases never go below zero
(`ArmouryError`). Developer tools add a labelled *+500 credits* button.

**Rewards** (all through `grantReward(profile, key, xp, credits)` and the
reward ledger, so each key pays once):

| Reward | XP | Credits | Ledger key |
| --- | --- | --- | --- |
| First completion | level `reward` (Low Tide 200, Test Compound 100; default 100) | Low Tide 300, Test Compound 150 (default 100) | `mission:<id>:complete` |
| First Shadow rank or better | 75 | 100 | `mission:<id>:rank:shadow` |
| First Ghost rank | 125 | 150 | `mission:<id>:rank:ghost` |
| Each intel item extracted (first time) | 25 | 50 | `mission:<id>:intel:<intelId>` |
| Field pay, every completed run | 0 | 50 / 75 / 100 (Professional / Shadow / Ghost) | `mission:<id>:run:<runId>` |

Failed runs pay nothing. Intel only counts when the player extracts. Ranks
are cumulative (a first Ghost also pays the Shadow reward). `runId` is
generated per deployment, so a repeated result event cannot pay twice.

**Records** (`MissionRecord`, one per mission): attempts (Deploy pressed),
completions, failures, best rank, best score, fastest time, intel ever
extracted and the last result. They appear on the mission card, in the
briefing, on the results panel (first completion / new bests, rewards paid)
and on the Profile screen. New achievements: First Operation, Unseen (Ghost),
Full Dossier (all intel of a mission extracted, over any runs),
Quartermaster (every knife requisitioned).

Events: `MISSION_RECORDED`, `CREDITS_CHANGED`, `ARMOURY_PURCHASED`,
`LOADOUT_CHANGED`. The old `missionKnife` setting is gone (the loadout is now
game data in the save).

## Graphics pass (after M5)

All procedural (no new asset files), tuned for the LOW preset (Low Tide on
LOW: ~107 draw calls, ~24k triangles in the opening view, SwiftShader):

- **Sky** (`scenes/mission/atmosphere.ts`): one shader on the sky dome — a
  horizon-to-zenith gradient, a faint glow of distant lights on the horizon,
  sparse stars, a moon disc with a halo in the moonlight's direction (so
  shadows and the visible moon agree) and a thin, slowly drifting cloud layer
  (frozen with *Reduce motion*). Below the horizon it becomes the fog colour.
- **Lamps**: an additive light cone under each lamp head (fades with the
  scene fog and near the camera) and a small halo sprite. No bloom pass.
- **Figures** (`NpcFigure`): jointed mannequins with knees and elbows (knees
  bend in the walk cycle and when falling), tapered limbs, boots, hands;
  guards with a vest, pouches, radio and helmet; the target in an open coat.
  Each body segment is one merged, vertex-coloured mesh, so the draw-call
  count is unchanged. Heads stay grey: these are placeholders, not people.
- **First-person hand** (`Viewmodel`): a gloved hand with four fingers
  wrapped around the handle, thumb, knuckles, wrist and cuff, for both grips.
- **Vignette**: CSS only, over the 3D view.

## Realism pass, stage 1 (lighting and materials)

Still no asset files; everything is generated at load time or in shaders.

- **Baked ground lighting** (`groundBake.ts`, pure and unit-tested;
  `groundShading.ts` reads it): a 3 texels/m RGBA texture per level, built
  once at load (~75 ms for Low Tide in Node):
  - R: warm lamp light, occluded by the level's solids (soft lamp shadows);
  - G: contact occlusion at the foot of walls and props;
  - B: moon shadows, used only when shadow maps are off (LOW);
  - A: a smooth wetness field that the shader turns into puddles (dark, flat,
    glossy) inside damp halos.

  The ground skips the real point lights (they still light walls and
  figures), so lamp pools look the same, with shadows, on every quality
  level. Lamp highlights on wet ground are analytic GGX, gated by the bake so
  they do not leak through walls. The lamp-post's own shadow wedge is left
  out to match the light meter (`perception.lightAt`). The old additive glow
  decals are gone.
- **Night image-based light**: the environment map is a PMREM of the
  mission's own sky (moon, clouds, horizon glow) instead of the studio
  room, so metal and puddles mirror the night. The viewmodel uses the same
  map, brighter, to keep the blade readable.
- **Post-processing on MEDIUM/HIGH** (`MissionPost.ts`), in linear HDR:
  world → viewmodel (depth cleared) → bloom with a high threshold (lamp
  heads, lit windows, the moon) → grade (cool shadows, warm highlights, fine
  grain; grain frozen with *Reduce motion*) → OutputPass (tone mapping and
  sRGB once). MSAA ×4 on the HDR buffer. LOW renders straight to the screen
  as before. The chain is rebuilt after a context loss.
- **Weathering** (`weathering.ts`): world-space shader noise adds rust
  streaks and blotches (containers, cladding, roofs, bins, pipes, vehicles),
  damp stains on concrete and grime near the ground. Stains are rough and
  non-metallic.

## Realism pass, stage 2 (atmosphere and presets)

- **ULTRA preset** (desktop GPUs): 4096 moon shadow map in missions,
  screen-space ambient occlusion (`GTAOPass`, after the world and before the
  viewmodel; beams, cones, decals, sprites, points and the sky are hidden
  from its normal/depth pass), larger PMREM and procedural textures. Adaptive
  quality steps ULTRA → HIGH first. ~154 draw calls in Low Tide's opening
  view (GTAO draws the world twice) against ~104 on LOW.
- **Height fog** (`heightFog.ts`): the `FogExp2` chunks (used only by
  missions) add exponential ground haze integrated along the view ray, so
  the quay and low ground sit in mist while walls and sky stay clear. The
  base fog is thinner to compensate.
- **Dust motes** (`createDustMotes`): ~45 points per lamp drifting in the
  beams, lit only inside each cone, one draw call, motion in the vertex
  shader (frozen with *Reduce motion*).
- The baked moon shadows switch with a shader define (recompiled only on a
  quality change).

## Adding a level

1. Create `src/data/missions/<id>.ts` with a `LevelDefinition`. Use `box()`
   for obstacles and keep patrol points ≥ 0.4 m from them.
2. Add it to `MISSIONS`.
3. `npm test`: the level-data test validates every mission (doors need an
   intel that unlocks them, escorts need a leader, intel and hide spots in
   bounds…) and checks that each patrol leg and the extraction are reachable.

## Realism pass, stage 3 (skinned procedural characters)

NPCs are no longer rigid boxes and capsules on pivots. Each one is a single
`SkinnedMesh` on a 12-bone skeleton (`characters/CharacterGenerator.ts`
`SKELETON`: body, hips, chest, head, thigh/shin ×2, upper arm/forearm ×2),
generated in code by `characters/BodyBuilder.ts`:

- limbs, torso and clothing shells are lofted through cross-section rings;
  rings near a joint blend their bone weights, so knees, hips, shoulders
  and elbows bend as one surface instead of separating into parts,
- head and hands are shaped ellipsoids; boots, pouches, buckles, radio,
  helmet rails and goggles are small rigid parts merged into the same mesh,
- variants: three guards (helmet + goggles, cap with a heavier build, tan
  helmet with a lighter build) and the target (beanie, scarf, open coat).
  Faces are covered (balaclava / scarf), as allowed by the art brief,
- one material (`characters/characterMaterial.ts`) for all of them: a
  per-vertex material id selects roughness/metalness and procedural micro
  detail (fabric wrinkles and weave, leather grain, scuffs, dust low down,
  worn edges on hard gear), computed in bind-pose space so it sticks to the
  body. One draw call per figure; geometry is shared per variant.

Animation (`NpcFigure`) still only reads the simulation:

- walk: stride length grows with speed and the cycle rate is derived from
  it (`π·speed/stride`), so the planted foot keeps pace with the body; knee
  flex in the swing phase; pelvis bob, sway and rotation; chest
  counter-rotation and a slight forward lean; idle ↔ walk is eased,
- idle: slow weight shift between legs and breathing (off with *Reduce
  motion*),
- turning is smoothed visually (perception still uses the simulation yaw),
- head tracking: toward the stimulus being checked (clamped, split between
  chest and head), scanning while searching, small glances when idle,
- falls, stun and disarm reactions are the existing choreographies.

Figures keep blob shadows (static shadow maps) and remain labelled as
placeholder models in the HUD: they are procedural stand-ins, not final art.
Headless check (Pixel 7 emulation, LOW): 79 draw calls (was 104 with the
segment figures), ~39k triangles in view. Not measured on a real device.

## Realism pass, stage 4 (first-person hand and blade)

- **Hand:** built with the character `BodyBuilder` instead of capsules and
  tori. Each finger is swept along a curve (`BodyBuilder.sweep`, parallel
  transport frames) through knuckle, middle and end joints with radii that
  bulge at the joints and a rounded tip; the index finger reaches furthest,
  the little finger is shorter. The back of the hand, the base of the thumb
  (thenar), the heel of the palm (forward grip) and the thumb (closing over
  the index finger) are shaped ellipsoids/sweeps. The sleeve bunches and
  ends in a turned hem; the glove gauntlet has a strap and a rounded end.
  They share the character material (leather grain, fabric weave) with the
  ground-height dust switched off (`groundDetail: false`).
  The grip is a fixed pose per grip type: fingers do not animate
  individually.
- **Blade:** `bladeGeometry.ts` (pure, tested) turns the knife's outline
  into a ground blade: full thickness at the spine, a grind band that
  tapers to a thin edge next to every edge-side outline segment (downward
  or point-facing), distal taper toward the point, and hard-normal walls.
  UVs run along the blade for a brushed roughness map generated in code;
  the vertex colour lifts the grind band slightly. The steel is a
  `MeshPhysicalMaterial` with anisotropy along the brushing.
  Visual only: no real dimensions or geometry are implied.
- **Handle:** slightly oval, shallow finger grooves, flared pommel.
- **Motion:** slow breathing (rise and tilt) while standing, and inertia:
  the hand lags behind fast turns and settles back (look velocity, smoothed
  and clamped; reduced during takedown choreography). Both are off with
  *Reduce motion*.

## Realism pass, stage 5 (prop detail)

`greebles.ts` adds secondary detail to the procedural props, merged into the
existing per-material meshes (two new material groups: dark steel and
cable):

- containers: corner castings, top/bottom rails, and on one end the doors
  with a centre seam, four locking bars with brackets and cam handles, and
  hinge blocks,
- buildings: door frame and canopy, gutter and downpipes, a conduit run with
  junction boxes, louvred vents on the short faces, a rooftop plant unit;
  windows get frames, mullions and a sill,
- perimeter walls: pilasters; trucks: bumper, headlamps, mirrors, fuel tank,
- street lamps: plinth, junction box with a cable up the post, brace and a
  tapered housing; overhead cables sag between neighbouring posts unless a
  taller solid is in the way,
- metal parts get the procedural rust/grime weathering.

Detail is visual only: collision footprints are unchanged and the detail
stays on or next to them (`tests/greebles.test.ts` checks every obstacle in
every level). Headless check (Pixel 7 emulation, LOW): 75 draw calls, ~58k
triangles in the opening view (was 79 / ~39k). Not measured on a device.

## Realism pass, stage 6 (camera and hand states)

- **Camera** (`CameraRig.ts`, pure and unit-tested, frame-rate independent):
  eye height eases between stand and crouch with a critically damped spring
  (no overshoot); head bob is driven by distance walked, so it follows the
  footsteps (dip at each footfall, sway foot to foot, slight roll); idle
  breathing; a small roll into strafes; +4.5 % field of view while running.
  Strength is the new **Camera motion** setting (Settings → Operations and
  the pause menu; 0 = off, default 60 %). *Reduce motion* turns it off.
- **Hand states**: the knife is drawn when the mission starts, drops and
  tilts while running, and can be **inspected** (key I, or a double tap on
  the look side of a touch screen): it comes up toward the light, turns
  over and returns. Acting, focusing or running cancels the inspection.
  Visual only.

## Realism pass, stage 7 (interiors and ambient effects)

The stealth light model (`lightAt`, lamp posts only) is the truth for
visibility, so new light sources are visual only and never make a dark
area look lit:

- **Warehouse interior**: rows of fluorescent fixtures hung from the roof,
  switched off for the night; one failing tube flickers (emissive only:
  strike bursts, a lit stretch with mains hum, then nearly dark;
  `flickerLevel` is deterministic). Green emergency exit signs (pictogram
  drawn in code) over the openings, inside.
- **Steam** (`ambientFx.ts`): soft particles from the rooftop plant, one
  wall vent and a leaking pipe joint; warm near lamps, moon-grey elsewhere;
  pushed by a light wind. Motion is in the vertex shader.
- **Sparks**: a faulty junction box on every other building throws a short
  burst of sparks every ~12 s (ballistic, cooling from white to orange).
- **Rooftop fans** turn; **overhead cables** sway a few centimetres
  (vertex displacement toward mid-span).
- **Ground stains** (`groundDecals.ts`): oil under trucks and on open
  ground, rust run-off at container doors and bins, tyre scuffs at doors.
  One procedural atlas, multiply-blended so they darken the existing
  lighting (baked pools, moon, puddles) instead of being lit separately.
  One draw call.

Everything except the static stains freezes with *Reduce motion* (no
sparks; the tube stays steady). Headless check (Pixel 7 emulation, LOW):
81 draw calls, ~60k triangles in the opening view. Not measured on a device.

### Realism pass, stage 8 — procedural edge wear and cracks

- `worldBox` geometry carries an `aFace` attribute: each vertex's position on
  its face and the face size in metres. Primitives merged into the same
  batches (`withColor`) get `NO_FACE`, a face far from any edge, so they never
  show edge wear.
- `weathering.ts` options `edge { width, color, metal }` and `cracks`:
  - edge wear: from the distance to the nearest face edge, broken up by noise
    into chips, plus a few isolated chips near the edges. On painted metal
    (containers, shell, bins, vehicles) the chip shows bare metal: higher
    metalness, lower roughness. On concrete and buildings it shows lighter,
    rougher aggregate.
  - cracks: thin Voronoi cell borders (F2 − F1) in a random subset of cells,
    faded in and out by noise, on concrete walls and buildings only.
- Everything is computed in the existing weathered materials: no new
  textures, draw calls or uniforms per frame. Pixel 7 LOW emulation stays at
  81 calls / 60k triangles.
- The wear is broken into long gaps along each edge (a low-frequency mask) and is only partly lighter on concrete, so it never reads as an outline.
- Limits: it is hard to see under the night lighting except near lamps
  (stage 11 extends it to cylinders and small parts).

### Realism pass, stage 9 — procedural sound

All sound is synthesised with the Web Audio API at run time: there are no
audio files. `src/audio/`:

- `AudioEngine`: the app's single `AudioContext`, created on the first
  gesture that needs it (the **Deploy** tap) and suspended while a mission is
  paused, hidden or closed. Buses: world sounds and ambience pass through a
  low-pass that closes during focus; UI cues do not. A short slap-back echo
  serves indoor footsteps. A limiter protects the output. `attachOffline()`
  renders into an `OfflineAudioContext` with a scripted clock (checks and
  previews).
- `MissionAudio`, which only reads the game, like the HUD:
  - ambience loops placed in stereo around the player:
    - wind with gusts, quieter under roofs, and a faint whistle;
    - a low harbour bed and lapping at the nearest water;
    - hum at each lamp head;
    - steam at the vents, roof fans with a blade-pass beat;
    - a buzz that follows the failing tube's flicker (`flickerLevel`).
  - Footsteps for the player and every walking guard, so guards are heard
    before they are seen:
    - triggered by distance walked (`StepTracker`), so the rhythm matches the
      speed at any frame rate;
    - louder when running, softer crouched;
    - a splash in puddles (`wetnessAt`, the same field the ground shader
      draws) and an echo indoors.
  - Spark crackle on the same clock as the visual bursts (`sparkBurstIndex`,
    shared with the shader).
  - Event cues:
    - takedown whoosh, then a muted thud (or the baton clanging away on a
      disarm) and the fall;
    - throw, and the bolt landing where it lands;
    - spotted, heard and body-found stings;
    - siren on alarm, radio squelch on a missed check-in;
    - door keypad and shutter, intel chirp, carry and hide;
    - knife draw and inspect;
    - mission complete and failed.
  - Cues are stylised: whooshes, thuds, metal and electronics, with no injury
    sounds.
  - A low tension swell that follows the strongest guard's detection.
- Placement is equal-power stereo with distance fade-out (`soundMath.place`).
  It is cheaper on phones than an HRTF panner per source. Ambience is
  re-placed at 20 Hz, and far sources fade to silence.
- Settings: **Sound volume** and **Ambience** (Settings → Sound, and the
  mission pause menu).
- Tests (`tests/sound.test.ts`): noise, distance, stereo side for any yaw,
  frame-rate independent steps, spark sync, settings migration.
- Browser checks:
  - the context runs after Deploy, suspends on pause and exit, and is rebuilt
    on restart;
  - an offline render of a scripted walk was checked by spectrogram (steps,
    sparks, bolt, takedown, siren). It peaks at −3.3 dBFS with no clipping.
- Not tested: real phone speakers and headphones, iOS Safari, and how the mix
  sounds to a person.

### Realism pass, stage 10 — articulated hand and per-knife grips

- `viewmodelHand.ts` builds the first-person glove as a `SkinnedMesh` with
  eleven bones:
  - two joints per finger (the knuckle, then the middle joints together) and
    two for the thumb;
  - `BodyBuilder.sweep` accepts weights that vary along the path, so each
    finger blends from the hand to the knuckle to the middle joints.
- Grips come from knife data:
  - **forward** grip: the index finger sits by the guard;
  - **reverse** grip: the same hand is turned end for end around the handle,
    so the index finger and thumb are at the pommel;
  - a **finger ring** on a reverse grip (karambit) takes the index finger
    through it. The ring is sized for a gloved finger, and a test checks that
    the finger passes through it without touching it;
  - new optional `KnifeShape.thumb`: `'wrap'` (default) or `'spine'`, where
    the thumb rests along the back of the blade. It is used by the tanto and
    validated to need a forward grip.
  - Poses are visual only.
- Finger animation (`Viewmodel.poseFingers`):
  - open while the knife is drawn, closing around the handle as it comes up;
  - a loose, slowly shifting grip at rest;
  - tight while acting, running or in focus;
  - a loosening wave, index first, while the knife is turned over in inspect.
  - Joints only open away from the handle, never closing past the modelled
    grip, so fingers cannot sink into the handle.
- Fixes found while checking:
  - raising the hand showed the inside of the sleeve and the glove's open end.
    The sleeve now runs out of frame and is closed, the glove end is capped,
    and a dark forearm layer fills the gap at the hem.
- Not done: per-move finger choreography in takedowns (the grip only
  tightens), and fingers that react to contact.

### Realism pass, stage 11 — wear on cylinders and small parts

- `cylinderFace()` (worldGeometry) gives cylinders edge coordinates in their
  own frame: distance to each end on the side, distance to the rim on a cap.
  The coordinate around the circumference keeps the wear noise varying
  without the seam reading as an edge.
  - It is used by rods, braces, pipes, bollards, the truck's fuel tank and the
    roof fans.
  - `withColor()` keeps those coordinates instead of replacing them with
    `NO_FACE`. Cables and other tubes still have none.
- Edge wear is now on for the `metal`, `steelDark` and `pipe` materials
  (brackets, frames, locking bars, rods, the pipe rack).
- The wear width and the scattered chips are capped to a fraction of the
  face size, so a 6 cm bracket gets worn corners instead of turning bare all
  over.
- Pixel 7 LOW emulation stays at 81 calls and about 60k triangles: no new
  draw calls or textures.

### Realism pass, stage 12 — finger choreography in takedowns

- `handChoreography.ts` holds finger keys per motion template, in
  normalised time: `open` per finger (index → little) and the thumb lift.
  `sampleFingers()` eases between them with the same smoothstep as the
  viewmodel keys. It is pure data and maths, tested in Node.
- Every template re-grips during the approach and is fully closed when the
  move lands and just after it. Then the knife settles in the hand (lower
  fingers loosen in the arc, the index side gives in the hook, a short give
  after the thrust and the chop). It closes again and ends on the loose idle
  grip.
- `trap` reaches out with the index and middle fingers and the thumb while
  the last two fingers keep the knife. It snaps shut as it lands, then lets go
  briefly.
- `Viewmodel.update()` now takes the resolved move instead of its keys, so
  the fingers know the template. Smoothing is faster than at rest so the
  beats land, and Reduce motion applies the keys directly.
- A finger through a ring still opens at 0.3 of the value, and nothing closes
  past the modelled grip (`poseHand`).
- Presentation only: the simulation and its timings are unchanged.

### Realism pass, stage 13 — faces in the eye band

- The skeleton has four more bones under the head: `eyeL`, `eyeR`, `lidL`
  and `lidR`, all pivoting at the eye centres (`EYE` in CharacterGenerator).
- **Head:** denser (28 × 44) with socket recesses the eyes sit in, a brow
  ridge, and skin shaded toward the sockets.
- **Eyeballs:** lathes whose pole faces forward, so the pupil and the iris
  are exact rings with few vertices. Each variant has an iris colour, and the
  `eye` material id is glossy with no fabric detail.
- **Lids:** the upper lids are sphere caps around the eye with a dark margin,
  and rotating one closes it onto the still lower lid. Arched brows sit above.
- Helmet, cap and beanie edges rise at the brow in front, so the band shows.
  Before this, they covered the eye line.
- `faceMotion.ts` (pure, tested):
  - blinks at a random moment in each 4.2 s window, shut for under 0.15 s;
  - saccades: holds a fixation, then jumps in about 45 ms;
  - `lidAngle()`: the lid follows the gaze's pitch and opens wider in alarm.
  - Seeds come from other bits of the id hash than the idle sway, so two
    guards never blink in step. Two ids already shared the idle seed.
- NpcFigure:
  - the eyes lead the head toward a stimulus while the head turns;
  - eyes wander at rest, widen when suspicious or alerted, and close as a
    figure goes down;
  - Reduce motion stops the saccades but keeps the blinks.
- Pixel 7 LOW emulation: still 81 draw calls, triangles 60k → 67k in the
  same view (+12%).

### Realism pass, stage 14 — falls that keep clear of walls, planted feet

There is no physics engine (project rule), so both pieces are pure, tested
maths over the simulation's solids and the figure's own bones.

- **Falls** (`fallPlan.ts`):
  - When a figure goes down, three parallel body-wide rays are cast across
    the sim's live solids, for the natural fall direction and then for
    directions turned progressively to either side.
  - The first clear direction wins. The body turns toward it while it falls
    (body bone yaw first, Euler order `YXZ`), and the pool follows it.
  - Boxed in, it takes the freest direction and stops at the angle where its
    head meets the obstacle. It leans with bent knees and lowered arms
    instead of sinking into the wall.
  - Solids below 0.25 m (kerbs) are fallen over, and raised racks are fallen
    under. A carried body is replanned where it is put down.
- **Feet** (`legIk.ts`):
  - `solveLeg` is an analytic two-bone solver (thigh Euler order `ZXY`,
    knee forward), checked against three.js forward kinematics.
  - Standing or turning on the spot, `FootPlanter` keeps each foot where it
    was put down while the hips sway and turn. A foot that falls more than
    11 cm behind its home steps (0.3 s, 5 cm lift), one foot at a time.
  - The IK fades out as the walk cycle takes over.
  - Measured in the browser over 12 s:
    - standing feet slide 0 mm per frame, against 0.9 to 1.3 before;
    - the escort, who turns on the spot constantly, now steps (2.1 against
      5.4 mm per frame).
- Not done: IK on slopes and steps (the levels' walkable ground is flat).
  The scripted falls described above were replaced by the ragdoll in stage 15.

### Physics pass, stage 15 — ragdoll falls

Physics here are written in the project, not a library (CLAUDE.md: no physics
engines), and stay presentation: the simulation still decides who is down
and where the body is.

- `ragdoll.ts` (pure, no three.js):
  - position-based dynamics: 13 Verlet particles at the joints (hips,
    shoulders, head, knees, ankles, elbows, wrists);
  - constraints:
    - bones keep their lengths, and the torso is rigid (all six distances);
    - the head has a little give;
    - range constraints set how far a leg or an arm can fold;
    - limbs keep apart from each other;
    - hinges keep the knees in front of the hip–ankle line and the elbows
      behind the shoulder–wrist line, relative to the torso's facing;
  - collisions:
    - with the ground (water rectangles are lower ground: the surface);
    - with the sim's solids, as boxes from base to height: pushed out the
      shortest way, so a body drapes over a crate, slides down a wall or
      passes under a raised rack;
  - friction: sliding friction, plus static friction that stops slow slides
    dead;
  - a fixed 120 Hz step (the same at any frame rate), 10 iterations;
  - it sleeps once the mean speed stays under 6 cm/s for 0.4 s, with a 6 s
    cap.
- `ragdollPose.ts` reads the joints from the current pose to start a fall.
  It turns the particles back into bone rotations: each bone aims along its
  limb, with its hinge axis from the torso. Bind pose → particles → bones is
  an exact round trip (tested).
- The takedown reaction sets the first push:
  - collapse: knees give, the top goes over;
  - sweep: feet go out the other way;
  - slump: the knees soften and the weight goes to the side.
  The stage 14 fall plan turns that push toward open ground.
- A carried body moves its ragdoll with it, which settles again where it is
  put down. The pool forms under the chest.
- Tests (`tests/ragdoll.test.ts`):
  - comes to rest and sleeps, bone lengths kept, no backward knees;
  - stops at a wall, drapes over a crate;
  - deterministic, and the same at 30 and 120 fps;
  - carried bodies, water ignored as a box, the mapping round trip.
- Cost: one ragdoll per falling body for a few seconds (13 particles, about
  40 constraints, the solids within 3 m); nothing once asleep.

### Physics pass, stage 16 — rigid props

- `stickBody.ts` (pure, no three.js): a thin rigid rod made of two Verlet
  particles held at a fixed length.
  - It tumbles as it flies.
  - Collisions with the ground and the sim's solids give one response per
    end and step: a bounce along the contact normal (restitution 0.32, none
    for slow contacts, so no endless micro-hops) and friction along the
    surface.
  - It rolls about its own axis while it skids.
  - Under harbour water it drags and sinks below the surface.
  - Fixed 120 Hz step; it sleeps at rest (5 s cap).
- **Thrown bolt** (`ThrowEffects`):
  - it flies the simulation's arc unchanged, because the sim decides where
    the noise lands;
  - when the sim lands it, the bolt carries on from its last drawn pose with
    the arc's end velocity, bounces, skids about a metre and stays lying
    there;
  - six bolts are pooled; a new throw reuses a free bolt, otherwise the one
    that has lain longest;
  - a bolt that lands in the water sinks out of sight.
- **Dropped baton** (`NpcFigure`): when a guard is disarmed, the baton leaves
  the hand from its real world pose, knocked forward and to the right while
  spinning end over end. It bounces off the ground or a nearby crate and
  lies there in world space, so it stays put when the guard moves.
- `ragdoll.ts#missionGround` is the ground rule shared by bodies, batons
  and bolts.
- Tests:
  - `tests/stickBody.test.ts`: bounce then lying flat and asleep with its
    length kept, a wall, landing on a crate, determinism and frame rate;
  - `tests/throwEffects.test.ts`: landing near the noise point, sinking in
    water, bolt reuse.
- Cost: one body per bolt in motion for a second or two; nothing once
  asleep.

### Realism pass, stage 17 — harbour water

`waterShading.ts` patches the water's MeshStandardMaterial. It uses no
textures beyond the existing ripple map and no reflection pass, so it adds
no draw calls.

- **Swell:** four directional waves move at deep-water speed (ω² = g·k).
  Their analytic slopes are added to the ripple normal map, and they fade
  with distance so they do not alias.
- **Reflection:** the mission's night-sky environment, with the material's
  Fresnel. The water is glossy close by (roughness 0.13) and blurs to 0.3 far
  away, where small waves smear the mirror.
- **Lamp glints:**
  - the water skips the scene's point lights;
  - each quay lamp within 60 m adds a GGX highlight on the wave normal;
  - seen at a low angle, the highlight stretches into the long, broken,
    moving streak that lit water shows at night;
  - the murky water scatters a little of that light back.
- **Tide line:** quay walls are soaked and darker, with a green-brown stain
  for about 16 cm above the water (`applyWaterline`). The mark wanders a
  few centimetres along the wall.
- `reduceMotion` holds the swell still.
- Tests (`tests/waterShading.test.ts`):
  - the swell slopes stay small (calm harbour);
  - the dispersion relation holds;
  - both patches build their shaders.
- Checked in the browser (SwiftShader), desktop and phone LOW:
  - no shader errors;
  - the same draw calls as before;
  - phone LOW yard view: 81 calls, about 67k triangles.
- Not done:
  - no planar or screen-space reflections, so buildings and boats are not
    mirrored, only lamps and the sky;
  - no foam where the water meets hulls.

### Licensed assets — set dressing and reflections

The first assets that were not generated by the game itself. They are all
CC0, from Poly Haven; the provenance table is in `docs/ASSET_PIPELINE.md` §7.

- **Set dressing.** `LevelDefinition.props` places GLB models (`PropPlacement`:
  model, x, z, base height, yaw, mount). The models and their provenance are
  in `src/data/missionProps.ts`.
  - Props are decor only: they never collide, block sight or make sound, so
    gameplay and the simulation are unchanged.
  - `validatePropPlacements` keeps them out of walkable space; a test runs it
    on every level:
    - `top`: the footprint sits on a solid, at its height (±5 cm);
    - `wall`: hung on a solid face, within 35 cm. Below 2.1 m a prop must
      be flat (≤ 20 cm deep), so nothing sticks out at head height;
    - `water`: the centre is over water and not inside a solid other than a
      boat.
  - Low Tide has 26 props: fenders on the quay face and the pier, two buoys
    that ride the swell, two lifebuoys, five wall lamps, and jerrycans,
    crates and gas bottles on crate tops.
- **Rendering cost.**
  - Each placement is its own mesh, sharing geometry and materials, so that
    frustum culling works per prop (an InstancedMesh is culled as one box).
  - Props beyond 38 m are hidden.
  - They receive shadows but do not cast them: the shadow map stays static.
  - Glass with `transmission` gets a clone with it switched off; three.js
    would otherwise render the whole scene again for transmission.
  - The lamp glass glows warm (emissive `#ffb877`) on the same clone.
  - Phone LOW opening view: 81 draw calls and about 67k triangles before,
    84 calls and about 71k after.
- **Knife reflections.** `LevelDefinition.reflectionHdri` names an HDRI from
  `src/data/hdris.ts`. Low Tide uses *Blue Lagoon Night* (1K).
  - It is turned into a PMREM map for the first-person knife only. The world
    keeps its own night-sky environment, which matches its geometry.
  - Intensity 0.35: enough for warm street-lamp highlights along the blade,
    while the gloves stay as dark as the scene.
  - Until the file loads, or if it fails, the knife reflects the procedural
    sky as before, with a console warning.
  - The CPU copy is kept, so the PMREM map is rebuilt after a WebGL context
    loss. Both the copy and the map are disposed with the scene.
- **Loading.** Props and the HDRI stream in after the level is up. A missing
  file is logged and skipped; the mission still runs.
- **Workshop.** The same HDRI drives a fifth lighting preset, *Night
  Harbour* (`hdriPath`). If the HDRI can't be loaded, it falls back to its own
  dim procedural studio.

### Animation pass — heel-to-toe walk and reactions

The guards' walk used to be sine waves on the hips and knees. Now it comes
from where each foot has to be, and leg IK finds the joint angles
(`scenes/mission/gait.ts`, pure, tested in `tests/gait.test.ts`).

- **Ankles.** The skeleton has two new bones, `footL` and `footR`, giving
  18 bones in all. They sit 8.5 cm above the ground under each knee. Boot
  soles are skinned to the foot, the shaft to the shin, with a blend at the
  ankle. The new bones are appended to the skeleton, so the existing bone
  indices, the ragdoll and the faces are unchanged.
- **Foot cycle.** Each foot goes through four phases:
  - it lands on the heel with the toes up;
  - it rolls flat, then peels the heel and rolls over the toe tip;
  - it swings forward on a minimum-jerk path, lifted early, toes clear of
    the ground;
  - it sets the heel for the next landing.

  While a foot is on the ground, its contact point (heel, then sole, then
  toe) stays fixed in the world. The cycle rate is speed ÷ stride, so the
  feet do not slide. Steps get longer and quicker with speed (1.3 m/s
  patrol, 2.1 m/s investigating), and the right leg runs half a cycle
  behind the left.
- **Pelvis.** Its height comes from the legs' reach. Each loaded leg keeps
  a knee bend like a person's: about 16° after landing, about 5° at
  mid-stance, folding toward push-off. A soft minimum blends the two legs,
  so the pelvis rises over the standing leg and dips while both feet are
  down, by 4–6 cm, with no drop at heel strike. It also shifts over the
  standing leg, drops on the swing side and turns forward with the
  swinging leg. The chest turns the other way and the arms swing against
  the legs.
- **Measured** (in the tests, through the real leg solver):
  - swing knee peak 55–75°;
  - stance knee under 16° in mid-stance;
  - hip flexion 20–45° at heel strike, and the hip extends past neutral;
  - toes and heel never go into the ground;
  - over 3 cm of swing clearance;
  - no jumps at the cycle wrap.
- **Standing.** When a guard stops, the feet stay planted (FootPlanter) and
  flat, whatever angle the shin is at. The knees are nearly straight
  whichever phase the walk stopped at.
- **Reactions** (presentation only):
  - a guard on their round who notices something flinches for under a
    second: shoulders and arms up, a dip, the chest pulling back, the head
    snapping round;
  - while checking something or alerted, they take a ready stance: lower,
    leaning in, baton up in front;
  - calling the player in, the off hand goes to the radio on the vest.

  Reduce motion turns the flinch off.
- **Cost.** One extra matrix update per figure per frame for the ankles. No
  extra draw calls.

### Figure realism — gear, cloth and baked occlusion

The guards are still procedural (no external model, no paid asset), built by
`CharacterGenerator` on the same 18-bone skeleton, so every animation keeps
working. What changed:

- **Gear.** A plate carrier with front and back plate bags (shoulder cuts),
  a cummerbund, padded shoulder straps, webbing rows, three flap pouches, side
  pouches, a radio in a chest pouch with its antenna and lead, a blank
  hook-and-loop panel, a hydration panel and drag handle. A padded duty belt
  with a torch pouch and cuff case. Sleeve pockets and elbow patches. Moulded
  knee pads on elastic straps. Storage is generic: nothing weapon-specific.
- **Head.** The balaclava now covers the neck (bare skin only on the target,
  under the scarf); a stand-up shirt collar; a chin strap that follows the jaw;
  a two-ear radio headset with a boom microphone (on the helmet rails or with
  a band over the cap); a fabric helmet cover with blank patches on one variant.
- **Legs and boots.** Trousers shaped by the thigh, knee and calf, bloused
  over the boot tops. Boots have a laced shaft with hooks, a tongue and lace
  bars, a toe cap and a moulded sole (heel block, narrow waist, broad ball, toe
  spring) instead of a flat slab.
- **Cloth shading** (`characterMaterial`): seams with stitch rows down the
  sides of sleeves, legs and torso; compression folds at the knees, elbows and
  where the trousers stack on the boots; rubbed, lighter cloth on knees and
  shoulders. New material ids: `nylon` (cordura weave) and `molle` (stitched
  webbing rows tacked every 3.8 cm).
- **Baked occlusion** (`bakeCavity`, pure, tested): once per variant at
  build time, every vertex looks at an even sample of the surface within
  6.5 cm in front of it; creases (under pouches, armpits, between the legs,
  under the chin) darken the indirect light and a little of the albedo. About
  60–130 ms per variant on a desktop CPU; untested on phones.

Budget: about 15–16k triangles per guard (was about 13k); tiny parts are plain
boxes and other boxes have a single bevel. Tests: skin weights, occlusion in
range and darker in a crease, triangle cap (18k), neck covered on masked
figures.

**Suits and bare heads** (data options, not yet used by a shipped level):
`CharacterSpec.outfit: 'suit'` swaps the tactical kit for a jacket and tie,
straight trouser hems and low shoes (no webbing, laces or hooks);
`headGear: 'bare'` paints short hair over the crown and the back of the head
and leaves face, ears and neck in skin, with lips and, on suits, a coiled
earpiece. A test checks a suited, bare-headed guard has no webbing, has hair
on the crown and skin at the neck, and stays within the triangle cap.

### Radar

A heading-up plan of the ground around the player, in the top-right corner
of the mission HUD. It is drawn on a 2D canvas: no WebGL and no extra draw
calls in the 3D scene.

- **What it shows:**
  - walls, filled;
  - fences and raised pipe racks, dashed;
  - harbour water, tinted;
  - guards as triangles pointing where they face, with their view cone
    fading to their sight range. Calm guards are off-white, guards checking
    something are amber, alerted guards are red;
  - downed bodies as crosses (hidden ones are left out);
  - the target as an amber diamond, pinned to the rim when out of range;
  - exits as green squares, brighter once the target is down;
  - the player as an amber chevron;
  - a north tick, and a rim tinted by the alert phase.
- **Scale.** About 26 m from centre to rim (22 m on phones). The radar is
  148 px on desktop and 104 px on phones, placed below the pause button,
  and moves lower on narrow portrait screens so it clears the status tag.
- **Cost.** It redraws at most 15 times a second, only while shown. The
  device pixel ratio is capped at 2.
- **Rules.** It only reads the simulation (`RadarSource`, which
  `MissionSimulation` satisfies) and changes nothing. It does not decide who
  can be seen. The maths is in `ui/radarModel.ts`, pure and tested in
  `tests/radar.test.ts`.
- **Setting.** Settings → *Radar*, and in the mission pause menu (on by
  default). It is a new optional field in the saved settings, and older
  saved settings get the default.
- **Look.** It is a genre convention (a top-down radar with view cones),
  drawn in the project's own style (graphite, off-white, restrained amber).
  It does not copy any particular game's radar design, name or behaviour.

## Controls

Touch: drag on the left side to move (push to the edge to run), drag on the
right side to look, CROUCH, TAKEDOWN / DISARM to open focus, then tap a
move card, CARRY / DROP / HIDE BODY and THROW, double tap on the look side to inspect the knife. Desktop: WASD, Shift to run,
mouse to look (pointer lock), C to crouch, E for focus, 1–4 to choose a
move, F to carry or drop a body, G to throw a bolt, I to inspect the knife, Esc to close focus
(or pause), P to pause.

## Known limits (M5)

Procedural art (no licensed or Meshy models yet) with placeholder figures
and knife models. Sound is synthesised (no recorded audio) and has not been
balanced on real devices. Interiors are lit only by the shared light model (no
interior lamps). Escorts do not react to a downed leader beyond normal body
discovery. Light is a fixed
model of the level's lamps (no dynamic lights, no shadows from figures).
There is no open combat: after a missed counter the only answer is to hide
until the alert ends. Guards do not carry bodies or call reinforcements.
Carried inventory items keep the placeholder knife model (imported GLBs are not
used as first-person models). The economy (prices, payouts) is a first pass
and has not been balanced through real play. Performance has not been
measured on real phones.
