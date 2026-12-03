# Mission system (Operations, Phases M1–M4)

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
ui/MissionHud         HUD, briefing, pause, results
systems/MissionRunner Lifecycle: start, pause, restart, exit, bus events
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

To add a knife: append a `KnifeDefinition` to `KNIVES` and run `npm test`
(the knife test validates every entry). The loadout picker and the briefing
list it automatically.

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

## Adding a level

1. Create `src/data/missions/<id>.ts` with a `LevelDefinition`. Use `box()`
   for obstacles and keep patrol points ≥ 0.4 m from them.
2. Add it to `MISSIONS`.
3. `npm test`: the level-data test validates every mission (doors need an
   intel that unlocks them, escorts need a leader, intel and hide spots in
   bounds…) and checks that each patrol leg and the extraction are reachable.

## Controls

Touch: drag on the left side to move (push to the edge to run), drag on the
right side to look, CROUCH, TAKEDOWN / DISARM to open focus, then tap a
move card, CARRY / DROP / HIDE BODY and THROW. Desktop: WASD, Shift to run,
mouse to look (pointer lock), C to crouch, E for focus, 1–4 to choose a
move, F to carry or drop a body, G to throw a bolt, Esc to close focus
(or pause), P to pause.

## Known limits (M4)

Procedural art (no licensed or Meshy models yet) with placeholder figures
and knife models. No audio, so radio check-ins, alarms and thrown bolts are
shown, not heard. Interiors are lit only by the shared light model (no
interior lamps). Escorts do not react to a downed leader beyond normal body
discovery. Light is a fixed
model of the level's lamps (no dynamic lights, no shadows from figures).
There is no open combat: after a missed counter the only answer is to hide
until the alert ends. Guards do not carry bodies or call reinforcements.
The loadout is a setting, not tied to the inventory, and mission results are
not saved (M5). Performance has not been measured on real phones.
