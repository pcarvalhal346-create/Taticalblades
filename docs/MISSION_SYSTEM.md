# Mission system (Operations, Phase M1)

The stealth game runs on the same `Engine`/renderer as the inspection bench.
Gameplay rules are pure TypeScript; the 3D scene only presents them.

```
data/missions/        Level data (LevelDefinition): obstacles, NPCs, patrols,
                      spawn, extraction, lamps
game/mission/
  geometry.ts         XZ maths: yaw convention, circle-vs-box collision,
                      ray casts, height-aware line of sight
  level.ts            Level types, authoring helper box(), validateLevel()
  navigation.ts       NavGrid: occupancy grid + A* + path smoothing
  perception.ts       View cones, visibility 0..1, noise radius
  Npc.ts              NPC awareness state machine
  takedowns.ts        Takedown rules + choreography data (viewmodel keys)
  MissionSimulation   Player, NPCs, takedowns, objectives, events, stats
  rating.ts           Ranks and score
scenes/mission/       MissionScene (GameScene), MissionWorld (grey-box),
                      NpcFigure, VisionCone, Viewmodel, ImpactEffects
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
- All values (speeds, view distances, detection rates) are game balance. The
  takedowns are short, stylised sequences picked with a button. They are not
  real technique, and they must stay that way.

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
| alerted | Detection reached 1. The alarm is raised, and in M1 the mission fails. |
| subdued / down | Being taken down / out of the mission. |

- Visibility comes from distance, the main cone (45°, 15 m) or peripheral
  vision (80°, 4.5 m, ×0.6), crouching (×0.5 beyond 3 m) and running (×1.35).
  Line of sight runs from eye height 1.6 m to 1.3 m (standing) or 0.75 m
  (crouched), so 1 m crates hide a crouching player.
- Noise: walking 2.2 m, running 7 m, crouching silent. Walls halve the radius.
- An NPC that sees a downed NPC becomes alarmed (wider range, faster
  detection) and investigates.

## Takedowns

Possible within 1.8 m when the player is outside the NPC's ±100° front arc,
looks at it, and has line of sight. Guards offer *Eliminate* and
*Neutralise*. The target offers *Eliminate* only. The sequence moves the
player to an anchor behind the NPC, plays the viewmodel keyframes and drops
the NPC at `impact`. Blood particles and the red vignette play only when the
**Blood effects** setting is on (Settings → Operations, or the pause menu).

Phase M2 adds per-knife choreographies as more `TakedownChoreography` data.

## Adding a level

1. Create `src/data/missions/<id>.ts` with a `LevelDefinition`. Use `box()`
   for obstacles and keep patrol points ≥ 0.4 m from them.
2. Add it to `MISSIONS`.
3. `npm test`: the level-data test validates every mission and checks that
   each patrol leg and the extraction are reachable.

## Controls

Touch: drag on the left side to move (push to the edge to run), drag on the
right side to look, and use the CROUCH, ELIMINATE and NEUTRALIZE buttons.
Desktop: WASD, Shift to run, mouse to look (pointer lock), C to crouch,
E to eliminate, Q to neutralise, Esc to pause.

## Known limits (M1)

Grey-box art with placeholder figures. No audio. Being detected ends the
mission because there is no combat or counter yet. Mission results are not
saved. Performance has not been measured on real phones.
