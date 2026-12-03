import { describe, expect, it } from 'vitest';
import { angleDiff, castRay, circleOverlapsRect, forwardX, forwardZ, hasLineOfSight, moveCircle, wrapAngle, yawTowards, type Solid } from '../src/game/mission/geometry';
import { box, pipeRack, span, validateLevel, type LevelDefinition } from '../src/game/mission/level';
import { NavGrid } from '../src/game/mission/navigation';
import { lightAt, noiseRadius, visibility, GUARD_PERCEPTION, LIGHT_TUNING } from '../src/game/mission/perception';
import { approachContext, movesFor, takedownAnchor } from '../src/game/mission/takedowns';
import { resolveKnife, resolveMove, sampleViewmodel, validateKnife, IDLE_POSE, type KnifeDefinition } from '../src/game/mission/knives';
import { ALERT_TUNING, CARRY_TUNING, FOCUS_TUNING, MissionSimulation, type PlayerControl } from '../src/game/mission/MissionSimulation';
import { NPC_TUNING } from '../src/game/mission/Npc';
import { DEFAULT_KNIFE_ID, KNIVES, knifeById } from '../src/data/knives';
import { rateMission, formatMissionTime } from '../src/game/mission/rating';
import { MISSIONS } from '../src/data/missions';
import { TEST_COMPOUND } from '../src/data/missions/testCompound';
import { LOW_TIDE } from '../src/data/missions/lowTide';

const wall: Solid = { minX: -1, maxX: 1, minZ: -5, maxZ: -4, height: 3 };
const crate: Solid = { minX: -1, maxX: 1, minZ: -5, maxZ: -4, height: 1 };

describe('mission geometry', () => {
  it('uses the three.js yaw convention', () => {
    expect(forwardX(0)).toBeCloseTo(0);
    expect(forwardZ(0)).toBeCloseTo(-1);
    expect(yawTowards(1, 0)).toBeCloseTo(-Math.PI / 2);
    expect(forwardX(yawTowards(1, 0))).toBeCloseTo(1);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2);
  });

  it('stops a moving circle at a wall and lets it slide', () => {
    const p = { x: 0, z: 0 };
    moveCircle(p, 0, -10, 0.35, [wall]);
    expect(p.z).toBeGreaterThanOrEqual(-4 + 0.35 - 1e-6);
    const q = { x: 0.5, z: -3.6 };
    moveCircle(q, 3, -1, 0.35, [wall]);
    expect(q.x).toBeGreaterThan(3);
  });

  it('does not tunnel through thin walls at high speed', () => {
    const thin: Solid = { minX: -5, maxX: 5, minZ: -0.05, maxZ: 0.05, height: 3 };
    const p = { x: 0, z: 2 };
    moveCircle(p, 0, -6, 0.35, [thin]);
    expect(p.z).toBeGreaterThan(0);
  });

  it('casts rays and respects cover height for line of sight', () => {
    expect(castRay(0, 0, 0, -10, [wall])).toBeCloseTo(0.4);
    expect(castRay(0, 0, 0, -10, [crate], 1.2)).toBe(1);
    // Guard eye 1.6 m at z = −10; target crouched (0.75 m) right behind the crate.
    expect(hasLineOfSight(0, -10, 1.6, 0, -3.5, 0.75, [crate])).toBe(false);
    // Standing (1.3 m) over the same crate is visible.
    expect(hasLineOfSight(0, -10, 1.6, 0, -3.5, 1.3, [crate])).toBe(true);
    expect(hasLineOfSight(0, -10, 1.6, 0, -3.5, 1.3, [wall])).toBe(false);
  });
});

describe('perception', () => {
  const guard = { x: 0, z: 0, yaw: 0 }; // facing −Z
  it('sees in front, not behind, and less when crouched at range', () => {
    const front = visibility(guard, { x: 0, z: -6, stance: 'stand', gait: 'walk' }, [], GUARD_PERCEPTION);
    const behind = visibility(guard, { x: 0, z: 6, stance: 'stand', gait: 'walk' }, [], GUARD_PERCEPTION);
    const crouched = visibility(guard, { x: 0, z: -6, stance: 'crouch', gait: 'walk' }, [], GUARD_PERCEPTION);
    const far = visibility(guard, { x: 0, z: -20, stance: 'stand', gait: 'walk' }, [], GUARD_PERCEPTION);
    expect(front).toBeGreaterThan(0.3);
    expect(behind).toBe(0);
    expect(crouched).toBeLessThan(front);
    expect(far).toBe(0);
  });

  it('has short-range peripheral vision only', () => {
    const side = { stance: 'stand' as const, gait: 'walk' as const };
    expect(visibility(guard, { x: 3, z: -1, ...side }, [], GUARD_PERCEPTION)).toBeGreaterThan(0);
    expect(visibility(guard, { x: 8, z: -1, ...side }, [], GUARD_PERCEPTION)).toBe(0);
  });

  it('makes crouched movement silent and running loud', () => {
    expect(noiseRadius('crouch', 'walk')).toBe(0);
    expect(noiseRadius('stand', 'run')).toBeGreaterThan(noiseRadius('stand', 'walk'));
    expect(noiseRadius('stand', 'idle')).toBe(0);
  });
});

describe('navigation', () => {
  const bounds = { minX: -10, minZ: -10, maxX: 10, maxZ: 10 };
  it('paths around a wall and ends at the goal', () => {
    const grid = new NavGrid(bounds, [{ minX: -6, maxX: 6, minZ: -0.5, maxZ: 0.5, height: 3 }]);
    const path = grid.findPath(0, 5, 0, -5)!;
    expect(path).not.toBeNull();
    expect(path.length).toBeGreaterThan(1);
    expect(path.at(-1)!.x).toBeCloseTo(0);
    expect(path.at(-1)!.z).toBeCloseTo(-5);
    let prev = { x: 0, z: 5 };
    for (const p of path) {
      expect(grid.clearLine(prev.x, prev.z, p.x, p.z)).toBe(true);
      prev = p;
    }
  });

  it('returns a direct path when the line is clear and null when sealed off', () => {
    const open = new NavGrid(bounds, []);
    expect(open.findPath(-5, -5, 5, 5)).toEqual([{ x: 5, z: 5 }]);
    const sealed = new NavGrid(bounds, [{ minX: -10, maxX: 10, minZ: -0.5, maxZ: 0.5, height: 3 }]);
    expect(sealed.findPath(0, 5, 0, -5)).toBeNull();
  });

  it('ignores low decals but treats crates as blocking', () => {
    const grid = new NavGrid(bounds, [{ minX: -1, maxX: 1, minZ: -1, maxZ: 1, height: 0.2 }, { minX: 4, maxX: 5, minZ: 4, maxZ: 5, height: 1 }]);
    expect(grid.isWalkable(0, 0)).toBe(true);
    expect(grid.isWalkable(4.5, 4.5)).toBe(false);
  });
});

const karambit = knifeById('karambit');
const tanto = knifeById('tanto');
const tracker = knifeById('tracker');

describe('knives', () => {
  it('built-in knives are valid, unique and include the default', () => {
    expect(KNIVES.length).toBeGreaterThanOrEqual(4);
    expect(new Set(KNIVES.map((k) => k.id)).size).toBe(KNIVES.length);
    for (const k of KNIVES) expect(validateKnife(k), k.id).toEqual([]);
    expect(knifeById('nope').id).toBe(DEFAULT_KNIFE_ID);
    expect(knifeById(null).id).toBe(DEFAULT_KNIFE_ID);
    // Each knife plays differently: not every knife can disarm.
    expect(KNIVES.some((k) => !k.moves.some((m) => m.outcome === 'disarm'))).toBe(true);
    expect(KNIVES.some((k) => k.moves.some((m) => m.outcome === 'disarm'))).toBe(true);
  });

  it('reports broken knife data', () => {
    const broken: KnifeDefinition = {
      ...karambit,
      id: 'Bad Id',
      tempo: 3,
      moves: [{ id: 'x', name: 'X', zone: 'high', outcome: 'disarm', context: 'rear', motion: 'arc', reaction: 'collapse', noise: 1 }],
    };
    const problems = validateKnife(broken);
    expect(problems.some((p) => p.includes('id must match'))).toBe(true);
    expect(problems.some((p) => p.includes('tempo'))).toBe(true);
    expect(problems.some((p) => p.includes('front moves are disarms'))).toBe(true);
    expect(problems.some((p) => p.includes('rear eliminate'))).toBe(true);
  });

  it('resolves timings from the template and the knife tempo', () => {
    for (const k of KNIVES) {
      for (const m of resolveKnife(k)) {
        expect(m.approach).toBeLessThan(m.impact);
        expect(m.impact).toBeLessThan(m.duration);
        expect(m.keys[0].t).toBe(0);
        expect(m.keys.at(-1)!.t).toBeCloseTo(m.duration);
        for (let i = 1; i < m.keys.length; i++) expect(m.keys[i].t).toBeGreaterThan(m.keys[i - 1].t);
        const out = { pos: [0, 0, 0], rot: [0, 0, 0] };
        sampleViewmodel(m.keys, m.duration + 1, out);
        expect(out.pos).toEqual(IDLE_POSE[k.shape.grip].pos);
      }
    }
    const arcFast = resolveMove(karambit, { ...karambit.moves[0], motion: 'arc' });
    const arcSlow = resolveMove(tracker, { ...karambit.moves[0], motion: 'arc' });
    expect(arcFast.duration).toBeLessThan(arcSlow.duration);
  });
});

describe('takedown rules', () => {
  const npc = { x: 0, z: 0, yaw: 0, role: 'guard' as const, armed: true, stunned: false }; // facing −Z
  const at = (x: number, z: number, yaw: number) => ({ x, z, yaw });
  it('gives rear moves from behind and front moves only on armed guards', () => {
    expect(approachContext({ player: at(0, 1.2, 0), npc, reach: 1.6 }, [])).toBe('rear');
    expect(approachContext({ player: at(0, -1.2, Math.PI), npc, reach: 1.6 }, [])).toBe('front');
    expect(approachContext({ player: at(0, -1.2, Math.PI), npc: { ...npc, armed: false }, reach: 1.6 }, [])).toBeNull();
    expect(approachContext({ player: at(0, -1.2, Math.PI), npc: { ...npc, role: 'target', armed: false }, reach: 1.6 }, [])).toBeNull();
    // Behind but looking away; out of reach; blocked.
    expect(approachContext({ player: at(0, 1.2, Math.PI), npc, reach: 1.6 }, [])).toBeNull();
    expect(approachContext({ player: at(0, 3, 0), npc, reach: 1.6 }, [])).toBeNull();
    const wallBetween: Solid = { minX: -2, maxX: 2, minZ: 0.4, maxZ: 0.6, height: 3 };
    expect(approachContext({ player: at(0, 1.2, 0), npc, reach: 1.6 }, [wallBetween])).toBeNull();
  });

  it('uses the knife reach and treats a stunned NPC as open from any side', () => {
    expect(approachContext({ player: at(0, 1.9, 0), npc, reach: karambit.reach }, [])).toBeNull();
    expect(approachContext({ player: at(0, 1.9, 0), npc, reach: tracker.reach }, [])).toBe('rear');
    expect(approachContext({ player: at(0, -1.2, Math.PI), npc: { ...npc, armed: false, stunned: true }, reach: 1.6 }, [])).toBe('rear');
  });

  it('filters moves by context and role', () => {
    const moves = resolveKnife(karambit);
    expect(movesFor(moves, 'rear', 'guard').map((m) => m.id)).toEqual(['reverse-arc', 'hook-sweep']);
    expect(movesFor(moves, 'rear', 'target').map((m) => m.outcome)).toEqual(['eliminate']);
    expect(movesFor(moves, 'front', 'guard').map((m) => m.id)).toEqual(['ring-disarm']);
    expect(movesFor(resolveKnife(tanto), 'front', 'guard')).toEqual([]);
  });

  it('anchors on the player side, facing the NPC', () => {
    const rear = takedownAnchor({ x: 0, z: 0, yaw: 0 }, { x: 0, z: 1.5 });
    expect(rear.z).toBeCloseTo(0.75);
    expect(rear.yaw).toBeCloseTo(0);
    const front = takedownAnchor({ x: 0, z: 0, yaw: 0 }, { x: 0, z: -1.5 });
    expect(front.z).toBeCloseTo(-0.75);
    expect(Math.abs(front.yaw)).toBeCloseTo(Math.PI);
  });
});

describe('level data', () => {
  it('built-in missions are valid and every patrol leg is reachable', () => {
    for (const level of MISSIONS) {
      expect(validateLevel(level)).toEqual([]);
      const sim = new MissionSimulation(level, karambit);
      for (const npc of level.npcs) {
        for (let i = 0; i < npc.patrol.length; i++) {
          const a = npc.patrol[i];
          const b = npc.patrol[(i + 1) % npc.patrol.length];
          expect(sim.nav.findPath(a.x, a.z, b.x, b.z), `${npc.id} leg ${i}`).not.toBeNull();
        }
      }
      const e = level.extraction;
      expect(sim.nav.findPath(level.playerSpawn.x, level.playerSpawn.z, (e.minX + e.maxX) / 2, (e.minZ + e.maxZ) / 2)).not.toBeNull();
    }
  });

  it('reports broken level data', () => {
    const broken: LevelDefinition = {
      ...TEST_COMPOUND,
      playerSpawn: { x: 0, z: 0, yaw: 0 },
      obstacles: [box('building', 0, 0, 4, 4, 3)],
      npcs: [{ id: 'a', role: 'guard', name: 'G', patrol: [{ x: 1, z: 1, wait: 1 }] }],
    };
    const problems = validateLevel(broken);
    expect(problems.some((p) => p.includes('spawn'))).toBe(true);
    expect(problems.some((p) => p.includes('overlaps'))).toBe(true);
    expect(problems.some((p) => p.includes('no target'))).toBe(true);
  });
});

// ---- Simulation scenarios on a small open level
const idle = (yaw: number): PlayerControl => ({ moveX: 0, moveY: 0, run: false, crouch: false, yaw });

function arena(overrides: Partial<LevelDefinition> = {}): LevelDefinition {
  return {
    id: 'arena',
    name: 'Arena',
    briefing: '',
    bounds: { minX: -20, minZ: -20, maxX: 20, maxZ: 20 },
    playerSpawn: { x: 0, z: 10, yaw: 0 },
    obstacles: [],
    npcs: [{ id: 't', role: 'target', name: 'T', patrol: [{ x: 0, z: 0, wait: 0, look: 0 }] }],
    extraction: { minX: -2, minZ: 15, maxX: 2, maxZ: 19 },
    lamps: [],
    ...overrides,
  };
}

function run(sim: MissionSimulation, seconds: number, control: PlayerControl | ((s: MissionSimulation) => PlayerControl), dt = 1 / 30): void {
  for (let t = 0; t < seconds && !sim.finished; t += dt) sim.step(dt, typeof control === 'function' ? control(sim) : control);
}

describe('mission simulation', () => {
  it('completes: sneak up, eliminate the target, extract', () => {
    const sim = new MissionSimulation(arena(), karambit);
    // Crouch-walk toward the target's back (it faces −Z, we approach from +Z).
    run(sim, 8, (s) => (s.takedownCandidate() ? idle(0) : { moveX: 0, moveY: 1, run: false, crouch: true, yaw: 0 }));
    const c = sim.takedownCandidate();
    expect(c?.npc.id).toBe('t');
    expect(c?.context).toBe('rear');
    expect(c?.moves.map((m) => m.id)).toEqual(['reverse-arc']);
    // Focus slows time; the target cannot be neutralised.
    expect(sim.openFocus()).toBe(true);
    expect(sim.status).toBe('focus');
    expect(sim.timeScale).toBe(FOCUS_TUNING.timeScale);
    expect(sim.chooseMove('hook-sweep')).toBe(false);
    expect(sim.chooseMove('reverse-arc')).toBe(true);
    expect(sim.focus).toBeNull();
    run(sim, sim.takedown!.move.duration + 0.1, idle(0));
    expect(sim.status).toBe('playing');
    expect(sim.targetDown).toBe(true);
    expect(sim.stats.eliminated).toBe(1);
    const events = sim.drainEvents().map((e) => e.type);
    expect(events).toEqual(expect.arrayContaining(['focus-open', 'focus-close', 'takedown-start', 'takedown-impact', 'objective', 'takedown-end']));
    expect(sim.npc('t')!.downReaction).toBe('collapse');
    expect(sim.npc('t')!.hitFromBehind).toBe(true);
    // Walk back to extraction (turn around).
    run(sim, 15, { moveX: 0, moveY: 1, run: true, crouch: false, yaw: Math.PI });
    expect(sim.status).toBe('complete');
    const rating = rateMission(sim.stats, true, 1);
    expect(rating.rank).toBe('ghost');
  });

  it('fails when a guard sees the player long enough', () => {
    const sim = new MissionSimulation(
      arena({ npcs: [...arena().npcs, { id: 'g', role: 'guard', name: 'G', patrol: [{ x: 0, z: 16, wait: 0, look: Math.PI }] }] }),
      karambit,
    );
    // The guard at z = 16 faces +Z (yaw π); stand right in front of it.
    sim.player.z = 19;
    run(sim, 6, idle(0));
    expect(sim.status).toBe('failed');
    expect(sim.stats.spotted).toBeGreaterThan(0);
    expect(rateMission(sim.stats, false, 1).rank).toBe('compromised');
  });

  it('guards hear running, become suspicious and investigate', () => {
    const sim = new MissionSimulation(arena({ npcs: [{ id: 't', role: 'target', name: 'T', patrol: [{ x: 0, z: 0, wait: 0, look: 0 }] }] }), karambit);
    sim.player.z = 5; // behind the target (it faces −Z)
    run(sim, 0.5, { moveX: 1, moveY: 0, run: true, crouch: false, yaw: 0 });
    const t = sim.npc('t')!;
    expect(sim.stats.heard).toBeGreaterThan(0);
    expect(t.state).toBe('suspicious');
  });

  it('a guard that finds a body becomes alarmed and investigates', () => {
    const level = arena({
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: 0, z: 0, wait: 0, look: 0 }] },
        { id: 'g', role: 'guard', name: 'G', patrol: [{ x: 0, z: -8, wait: 0, look: Math.PI }] },
      ],
    });
    const sim = new MissionSimulation(level, karambit);
    sim.npc('t')!.takeDown('neutralize', 0);
    sim.player.x = 15; // out of sight
    sim.player.z = -15;
    run(sim, 0.2, idle(0));
    const g = sim.npc('g')!;
    expect(sim.stats.bodiesFound).toBe(1);
    expect(g.alarmed).toBe(true);
    run(sim, 3, idle(0));
    expect(['investigate', 'search']).toContain(g.state);
  });

  it('patrolling NPCs move along their route', () => {
    const level = arena({
      npcs: [{ id: 't', role: 'target', name: 'T', patrol: [{ x: -10, z: -10, wait: 0 }, { x: 10, z: -10, wait: 0 }] }],
    });
    const sim = new MissionSimulation(level, karambit);
    sim.player.z = 19;
    run(sim, 3, idle(Math.PI));
    expect(sim.npc('t')!.x).toBeGreaterThan(-10);
    expect(sim.npc('t')!.speed).toBeGreaterThan(0);
  });

  it('the player collides with NPCs', () => {
    const sim = new MissionSimulation(arena(), karambit);
    sim.player.z = 1.5;
    run(sim, 1, { moveX: 0, moveY: 1, run: false, crouch: true, yaw: 0 });
    expect(Math.hypot(sim.player.x, sim.player.z)).toBeGreaterThan(0.6);
  });
});

describe('knife system in the simulation', () => {
  // A guard at (10, 0) facing +Z (toward the player); the target is far away.
  const duel = () =>
    arena({
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: -15, z: -15, wait: 0, look: Math.PI }] },
        { id: 'g', role: 'guard', name: 'G', patrol: [{ x: 10, z: 0, wait: 0, look: Math.PI }] },
      ],
    });
  const facing = (sim: MissionSimulation, x: number, z: number) => {
    sim.player.x = x;
    sim.player.z = z;
    sim.player.yaw = yawTowards(sim.npc('g')!.x - x, sim.npc('g')!.z - z);
  };

  it('disarms an armed guard face to face; the stunned guard can then be taken down', () => {
    const sim = new MissionSimulation(duel(), karambit);
    facing(sim, 10, 1.4);
    const c = sim.takedownCandidate();
    expect(c?.context).toBe('front');
    expect(c?.moves.map((m) => m.id)).toEqual(['ring-disarm']);
    expect(sim.chooseMove('ring-disarm')).toBe(true);
    run(sim, sim.takedown!.move.duration + 0.05, idle(sim.player.yaw));
    const g = sim.npc('g')!;
    expect(g.state).toBe('stunned');
    expect(g.armed).toBe(false);
    expect(sim.stats.disarms).toBe(1);
    // Facing a stunned guard: rear moves from the front.
    const c2 = sim.takedownCandidate();
    expect(c2?.context).toBe('rear');
    expect(sim.chooseMove('hook-sweep')).toBe(true);
    run(sim, sim.takedown!.move.duration + 0.05, idle(sim.player.yaw));
    expect(g.isDown).toBe(true);
    expect(g.downReaction).toBe('sweep');
    expect(g.hitFromBehind).toBe(false);
    expect(sim.status).toBe('playing');
    expect(sim.stats.neutralized).toBe(1);
  });

  it('a disarmed guard left alone recovers and raises the alarm (alert phase)', () => {
    const sim = new MissionSimulation(duel(), karambit);
    facing(sim, 10, 1.4);
    sim.chooseMove('ring-disarm');
    run(sim, sim.takedown!.move.duration + 0.05, idle(sim.player.yaw));
    const g = sim.npc('g')!;
    const before = g.detection;
    run(sim, 1, idle(sim.player.yaw));
    expect(g.detection).toBeGreaterThan(before); // the meter counts the stun down
    // Step away out of sight first: the recovered guard raises the alarm but has not caught the player.
    sim.player.x = -15;
    sim.player.z = 15;
    run(sim, NPC_TUNING.stunTime, idle(0));
    expect(sim.status).toBe('playing');
    expect(sim.phase).toBe('alert');
    expect(sim.stats.alarms).toBe(1);
    expect(g.state).toBe('investigate');
  });

  it('a knife without a disarm has no front option', () => {
    const sim = new MissionSimulation(duel(), tanto);
    facing(sim, 10, 1.4);
    expect(sim.takedownCandidate()).toBeNull();
    expect(sim.openFocus()).toBe(false);
  });

  it('focus slows the world, freezes the player and closes after its window', () => {
    const level = arena({
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: 0, z: 0, wait: 0, look: 0 }] },
        { id: 'p', role: 'guard', name: 'P', patrol: [{ x: -15, z: -15, wait: 0 }, { x: 15, z: -15, wait: 0 }] },
      ],
    });
    const sim = new MissionSimulation(level, karambit);
    sim.player.z = 1.2;
    run(sim, 0.5, idle(0));
    const p = sim.npc('p')!;
    const x0 = p.x;
    expect(sim.openFocus()).toBe(true);
    const t0 = sim.stats.time;
    run(sim, 1, { moveX: 0, moveY: 1, run: true, crouch: false, yaw: 1 });
    expect(sim.status).toBe('focus');
    expect(sim.player.z).toBeCloseTo(1.2);
    expect(sim.player.yaw).toBeCloseTo(0);
    expect(sim.stats.time - t0).toBeCloseTo(FOCUS_TUNING.timeScale, 1);
    expect(p.x - x0).toBeLessThan(NPC_TUNING.walkSpeed * 0.3);
    run(sim, FOCUS_TUNING.window, idle(0));
    expect(sim.status).toBe('playing');
    expect(sim.drainEvents().some((e) => e.type === 'focus-close')).toBe(true);
  });

  it('loud knives are heard by nearby guards at impact', () => {
    const level = (): LevelDefinition =>
      arena({
        npcs: [
          { id: 't', role: 'target', name: 'T', patrol: [{ x: 0, z: 0, wait: 0, look: 0 }] },
          { id: 'g', role: 'guard', name: 'G', patrol: [{ x: 3, z: -1, wait: 0, look: 0 }] },
        ],
      });
    const quiet = new MissionSimulation(level(), karambit);
    const loud = new MissionSimulation(level(), tracker);
    for (const sim of [quiet, loud]) {
      sim.player.z = 1.3;
      const move = sim.takedownCandidate()!.moves[0];
      expect(sim.chooseMove(move.id)).toBe(true);
      run(sim, move.impact + 0.05, idle(0));
      expect(sim.npc('t')!.isDown).toBe(true);
    }
    expect(quiet.npc('g')!.state).toBe('patrol');
    expect(loud.npc('g')!.state).toBe('suspicious');
    expect(loud.stats.heard).toBeGreaterThan(quiet.stats.heard);
  });
});

describe('stealth AI (Phase M3)', () => {
  it('lamps light their pool; shadows hide at range but not up close', () => {
    const lamps = [{ x: 0, z: 0 }];
    const under = lightAt(0, LIGHT_TUNING.lampOffsetZ, lamps);
    expect(under).toBe(1);
    expect(lightAt(0, 20, lamps)).toBeCloseTo(LIGHT_TUNING.ambient);
    const guard = { x: 0, z: 0, yaw: 0 };
    const far = (light: number) => visibility(guard, { x: 0, z: -8, stance: 'stand', gait: 'walk', light }, [], GUARD_PERCEPTION);
    const near = (light: number) => visibility(guard, { x: 0, z: -2, stance: 'stand', gait: 'walk', light }, [], GUARD_PERCEPTION);
    expect(far(0.25)).toBeLessThan(far(1) * 0.7);
    expect(near(0.25)).toBeCloseTo(near(1));
  });

  // A guard posted at (0, −8) looking north, away from the player.
  const post = () =>
    arena({
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: -15, z: -15, wait: 0, look: Math.PI }] },
        { id: 'g', role: 'guard', name: 'G', patrol: [{ x: 0, z: -8, wait: 0, look: 0 }] },
      ],
    });

  it('a thrown distraction draws a guard to where it lands', () => {
    const sim = new MissionSimulation(post(), karambit);
    sim.player.x = 6;
    sim.player.z = -2;
    // Throw toward a point next to the guard, far from the player.
    const target = { x: 3, z: -10 };
    expect(sim.throwDistraction()).toBe(true); // first throw: along the current yaw
    sim.player.yaw = yawTowards(target.x - sim.player.x, target.z - sim.player.z);
    run(sim, 1.5, idle(sim.player.yaw));
    sim.throwables = 1;
    sim.player.yaw = yawTowards(target.x - sim.player.x, target.z - sim.player.z);
    expect(sim.throwDistraction()).toBe(true);
    expect(sim.throwables).toBe(0);
    expect(sim.throwDistraction()).toBe(false);
    run(sim, 1, idle(sim.player.yaw));
    const g = sim.npc('g')!;
    expect(['suspicious', 'investigate']).toContain(g.state);
    expect(g.stimulus).not.toBeNull();
    expect(Math.hypot(g.stimulus!.x - sim.player.x, g.stimulus!.z - sim.player.z)).toBeGreaterThan(3);
    expect(sim.stats.heard).toBe(0); // the guard heard the bolt, not the player
    expect(sim.stats.distractions).toBe(2);
  });

  it('throws land short of walls', () => {
    const sim = new MissionSimulation(arena({ obstacles: [box('wall', 0, 5, 10, 0.5, 3)] }), karambit);
    sim.player.yaw = 0; // facing the wall at z = 5 from z = 10
    sim.throwDistraction();
    expect(sim.projectiles[0].toZ).toBeGreaterThan(5.25);
  });

  it('a hidden body is never found, but the radio check-in notices the missing guard', () => {
    const level = arena({
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: -15, z: -15, wait: 0, look: Math.PI }] },
        { id: 'g', role: 'guard', name: 'G', patrol: [{ x: 0, z: -8, wait: 0, look: 0 }] },
        // Next to the hide spot, facing away while the body is carried in.
        { id: 'w', role: 'guard', name: 'W', patrol: [{ x: 10, z: 0, wait: 0, look: -Math.PI / 2 }] },
      ],
      hideSpots: [{ x: 5, z: 0, radius: 1.4 }],
    });
    const sim = new MissionSimulation(level, karambit);
    const g = sim.npc('g')!;
    g.takeDown('neutralize', 0);
    sim.player.x = 0;
    sim.player.z = -7;
    expect(sim.carryCandidate()?.id).toBe('g');
    expect(sim.toggleCarry()).toBe(true);
    expect(sim.carrying).toBe('g');
    expect(sim.throwDistraction()).toBe(false);
    expect(sim.takedownCandidate()).toBeNull();
    // Carry it to the spot: slow, the body trails behind.
    sim.player.x = 4.6;
    sim.player.z = 0;
    run(sim, 0.2, { moveX: 0, moveY: 0.5, run: true, crouch: false, yaw: Math.PI / 2 });
    expect(sim.player.speed).toBeLessThanOrEqual(CARRY_TUNING.speed + 1e-6);
    expect(sim.hideSpotHere()).not.toBeNull();
    sim.toggleCarry();
    expect(g.hidden).toBe(true);
    expect(sim.stats.bodiesHidden).toBe(1);
    sim.player.x = -15;
    sim.player.z = 15;
    // The watcher turns toward the spot (and back): nothing to see.
    sim.npc('w')!.yaw = Math.PI / 2;
    run(sim, 2, idle(0));
    expect(sim.stats.bodiesFound).toBe(0);
    expect(sim.phase).toBe('normal');
    expect(sim.radioPending).toBe(true);
    run(sim, ALERT_TUNING.radioInterval, idle(0));
    expect(sim.stats.radioMissed).toBe(1);
    expect(sim.phase).toBe('caution');
    expect(sim.radioPending).toBe(false);
    // Reported once only.
    run(sim, ALERT_TUNING.radioInterval, idle(0));
    expect(sim.stats.radioMissed).toBe(1);
  });

  it('a body left in sight is found and puts the compound on caution, which wears off', () => {
    const level = arena({
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: -15, z: -15, wait: 0, look: Math.PI }] },
        { id: 'g', role: 'guard', name: 'G', patrol: [{ x: 0, z: -8, wait: 0, look: 0 }] },
        { id: 'w', role: 'guard', name: 'W', patrol: [{ x: 10, z: 0, wait: 0, look: Math.PI / 2 }] },
      ],
    });
    const sim = new MissionSimulation(level, karambit);
    const g = sim.npc('g')!;
    g.takeDown('neutralize', 0);
    g.x = 5;
    g.z = 0;
    sim.player.x = -15;
    sim.player.z = 15;
    run(sim, 0.5, idle(0));
    expect(sim.stats.bodiesFound).toBe(1);
    expect(sim.phase).toBe('caution');
    // The downed guard also misses a check-in, which extends the caution once.
    run(sim, ALERT_TUNING.radioInterval + ALERT_TUNING.cautionTime + 2, idle(0));
    expect(sim.stats.radioMissed).toBe(1);
    expect(sim.phase).toBe('normal');
  });

  it('detection up close opens a counter window; a takedown in it prevents the alarm', () => {
    const sim = new MissionSimulation(post(), karambit);
    const g = sim.npc('g')!;
    g.yaw = Math.PI; // facing the player
    sim.player.x = 0;
    sim.player.z = -6.8;
    sim.player.yaw = 0;
    run(sim, 2, (s) => (s.status === 'focus' ? idle(s.player.yaw) : idle(0)));
    expect(sim.status).toBe('focus');
    expect(sim.focus?.counter).toBe(true);
    expect(g.state).toBe('spotting');
    expect(sim.timeScale).toBe(ALERT_TUNING.counterTimeScale);
    const move = sim.takedownCandidate()!.moves[0];
    expect(sim.chooseMove(move.id)).toBe(true);
    run(sim, move.duration + 0.1, idle(sim.player.yaw));
    expect(g.isDown).toBe(true);
    expect(sim.stats.counters).toBe(1);
    expect(sim.stats.alarms).toBe(0);
    expect(sim.phase).toBe('normal');
  });

  it('a missed counter window raises the alarm; everyone hunts; the alert ends unseen; caught again = fail', () => {
    const sim = new MissionSimulation(post(), karambit);
    const g = sim.npc('g')!;
    g.yaw = Math.PI;
    sim.player.z = -6.8;
    sim.player.x = 0;
    run(sim, 2, idle(0));
    expect(sim.focus?.counter).toBe(true);
    run(sim, ALERT_TUNING.counterWindow + 0.1, (s) => {
      // As soon as the alarm is up, slip away out of sight.
      if (s.phase === 'alert' && s.player.x === 0) {
        s.player.x = 18;
        s.player.z = 18;
      }
      return idle(0);
    });
    expect(sim.status).toBe('playing');
    expect(sim.phase).toBe('alert');
    expect(sim.stats.alarms).toBe(1);
    expect(sim.npc('t')!.state).toBe('investigate');
    // Unseen, the alert runs out into caution.
    run(sim, ALERT_TUNING.alertTime + 1, idle(0));
    expect(sim.phase).toBe('caution');
    expect(sim.status).toBe('playing');
    // Caught again during an alert ends the mission.
    const level = post();
    const sim2 = new MissionSimulation(level, tanto);
    const g2 = sim2.npc('g')!;
    g2.yaw = Math.PI;
    sim2.player.z = -3; // 5 m: out of reach, no counter
    run(sim2, 8, idle(0));
    expect(sim2.status).toBe('failed');
    expect(sim2.stats.alarms).toBe(1);
    expect(sim2.failReason).toMatch(/caught during the alert/);
  });
});

describe('authored missions (Phase M4)', () => {
  const S = Math.PI;
  /** Walk forward along `yaw`, standing or crouched. */
  const walk = (yaw: number, crouch = false, run = false): PlayerControl => ({ moveX: 0, moveY: 1, run, crouch, yaw });

  it('raised and see-through solids in line of sight and rays', () => {
    const pipe: Solid = { minX: -1, maxX: 1, minZ: -0.5, maxZ: 0.5, base: 1.25, height: 2.2 };
    const lintel: Solid = { minX: -1, maxX: 1, minZ: -0.5, maxZ: 0.5, base: 3, height: 6 };
    const fence: Solid = { minX: -5, maxX: 5, minZ: -0.1, maxZ: 0.1, height: 2.6, seeThrough: true };
    // Eye 1.6 → standing target 1.3 crosses the pipe band; crouched target under it is seen.
    expect(hasLineOfSight(0, -5, 1.6, 0, 5, 1.3, [pipe])).toBe(false);
    expect(hasLineOfSight(0, -2, 0.75, 0, 2, 0.75, [pipe])).toBe(true);
    expect(hasLineOfSight(0, -5, 1.6, 0, 5, 1.3, [lintel])).toBe(true);
    expect(hasLineOfSight(0, -5, 1.6, 0, 5, 1.3, [fence])).toBe(true);
    // Vision cones see through fences; thrown objects stop at them.
    expect(castRay(0, -5, 0, 5, [fence], 1.3, true)).toBe(1);
    expect(castRay(0, -5, 0, 5, [fence], 1.3)).toBeLessThan(1);
    expect(castRay(0, -5, 0, 5, [lintel], 1.4)).toBe(1);
    expect(circleOverlapsRect(0, 0.7, 0.35, pipe)).toBe(true);
    expect(circleOverlapsRect(0, 0.9, 0.35, pipe)).toBe(false);
  });

  it('a pipe rack can only be passed crouched, and keeps the player down', () => {
    const level = arena({
      playerSpawn: { x: 0, z: -4, yaw: S },
      obstacles: [span('wall', -20, -0.6, -1, 0.6, 3), span('wall', 1, -0.6, 20, 0.6, 3), pipeRack(-1, -0.6, 1, 0.6, 1.25, 2.2)],
      npcs: [{ id: 't', role: 'target', name: 'T', patrol: [{ x: 15, z: -15, wait: 0, look: 0 }] }],
    });
    const standing = new MissionSimulation(level, karambit);
    run(standing, 3, walk(S));
    expect(standing.player.z).toBeLessThan(-0.9);
    const crouched = new MissionSimulation(level, karambit);
    run(crouched, 2, walk(S, true));
    // Under the pipes: forced crouch even when trying to stand and run.
    for (let i = 0; i < 300 && crouched.player.z < -0.2; i++) crouched.step(1 / 30, walk(S, true));
    crouched.step(1 / 30, walk(S, false, true));
    expect(crouched.player.lowClearance).toBe(true);
    expect(crouched.player.stance).toBe('crouch');
    expect(crouched.player.gait).not.toBe('run');
    run(crouched, 2, walk(S));
    expect(crouched.player.z).toBeGreaterThan(1);
    // NPCs cannot path under it.
    expect(crouched.nav.clearLine(0, -3, 0, 3)).toBe(false);
  });

  it('guards see through a fence the player cannot cross', () => {
    const level = arena({
      playerSpawn: { x: 0, z: 3, yaw: S },
      obstacles: [span('fence', -20, -0.1, 20, 0.1, 2.6)],
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: 15, z: -15, wait: 0, look: 0 }] },
        { id: 'g', role: 'guard', name: 'G', patrol: [{ x: 0, z: -6, wait: 0, look: S }] },
      ],
    });
    const sim = new MissionSimulation(level, karambit);
    run(sim, 1, idle(S));
    expect(sim.npc('g')!.seeing).toBeGreaterThan(0);
    const fresh = new MissionSimulation({ ...level, npcs: [level.npcs[0]] }, karambit);
    run(fresh, 3, walk(0));
    expect(fresh.player.z).toBeGreaterThan(0.3);
  });

  it('intel unlocks a door and reveals the target routine', () => {
    const level = arena({
      playerSpawn: { x: 0, z: 4, yaw: 0 },
      obstacles: [span('wall', -20, -0.2, -1, 0.2, 3), span('wall', 1, -0.2, 20, 0.2, 3)],
      doors: [{ id: 'd', name: 'Door', minX: -1, minZ: -0.2, maxX: 1, maxZ: 0.2, height: 3 }],
      intel: [
        { id: 'code', x: 6, z: 4, title: 'Code', text: '…', unlocksDoor: 'd' },
        { id: 'roster', x: -6, z: 4, title: 'Roster', text: '…', revealsRoutine: 't' },
      ],
      npcs: [{ id: 't', role: 'target', name: 'T', patrol: [{ x: 15, z: -15, wait: 30, look: 0, label: 'Reads' }, { x: -15, z: -15, wait: 5, label: 'Walks' }] }],
    });
    expect(validateLevel(level)).toEqual([]);
    const sim = new MissionSimulation(level, karambit);
    run(sim, 3, walk(0));
    expect(sim.player.z).toBeGreaterThan(0.4);
    // NPC navigation never uses the door.
    expect(sim.nav.clearLine(0, 3, 0, -3)).toBe(false);
    sim.player.x = 6;
    sim.player.z = 4;
    sim.step(1 / 30, idle(0));
    const events = sim.drainEvents();
    expect(events).toContainEqual({ type: 'intel', id: 'code', title: 'Code' });
    expect(events).toContainEqual({ type: 'door', id: 'd', name: 'Door' });
    sim.player.x = 0;
    run(sim, 4, walk(0));
    expect(sim.player.z).toBeLessThan(-1);
    expect(sim.revealedRoutines.has('t')).toBe(false);
    sim.player.x = -6;
    sim.player.z = 4;
    sim.step(1 / 30, idle(0));
    expect(sim.revealedRoutines.has('t')).toBe(true);
    expect(sim.stats.intel).toBe(2);
    expect(sim.npc('t')!.routineStop).toEqual({ index: 0, label: 'Reads', arrived: true });
    expect(sim.collectedIntel().map((i) => i.id)).toEqual(['code', 'roster']);
  });

  it('broken M4 data is reported', () => {
    const broken = arena({
      doors: [{ id: 'd', name: 'Door', minX: -1, minZ: -0.2, maxX: 1, maxZ: 0.2, height: 3 }],
      intel: [{ id: 'x', x: 3, z: 3, title: 'X', text: '', revealsRoutine: 'nobody' }],
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: 5, z: 5, wait: 0 }] },
        { id: 'e', role: 'guard', name: 'E', patrol: [{ x: 6, z: 6, wait: 0 }], follow: { id: 'ghost', distance: 2 } },
      ],
    });
    const problems = validateLevel(broken);
    expect(problems.some((p) => p.includes('never be unlocked'))).toBe(true);
    expect(problems.some((p) => p.includes('unknown NPC'))).toBe(true);
    expect(problems.some((p) => p.includes('follows an unknown'))).toBe(true);
  });

  it('an escort keeps up with its leader, leaves to check a noise and comes back', () => {
    const level = arena({
      playerSpawn: { x: -15, z: 15, yaw: 0 },
      npcs: [
        { id: 't', role: 'target', name: 'T', patrol: [{ x: -10, z: -10, wait: 2, look: 0 }, { x: 10, z: -10, wait: 2, look: 0 }] },
        { id: 'e', role: 'guard', name: 'E', patrol: [{ x: -9, z: -8, wait: 0 }], follow: { id: 't', distance: 2 } },
      ],
    });
    const sim = new MissionSimulation(level, karambit);
    const t = sim.npc('t')!;
    const e = sim.npc('e')!;
    for (let i = 0; i < 30 * 12; i++) {
      sim.step(1 / 30, idle(0));
      if (i > 60) expect(Math.hypot(e.x - t.x, e.z - t.z)).toBeLessThan(4.5);
    }
    // A thrown bolt draws the escort away, then it returns to the leader.
    e.hear(e.x + 4, e.z + 4, 7, sim.solids);
    expect(e.state).toBe('suspicious');
    run(sim, 25, idle(0));
    expect(e.state).toBe('patrol');
    expect(Math.hypot(e.x - t.x, e.z - t.z)).toBeLessThan(4.5);
  });

  it('a second exit completes the mission', () => {
    const level = arena({ exits: [{ name: 'Boat', minX: -2, minZ: -19, maxX: 2, maxZ: -16 }] });
    const sim = new MissionSimulation(level, karambit);
    sim.targetDown = true;
    sim.player.x = 0;
    sim.player.z = -17.5;
    sim.step(1 / 30, idle(0));
    expect(sim.status).toBe('complete');
  });

  it('Low Tide: routes, intel and exits are where they should be', () => {
    expect(validateLevel(LOW_TIDE)).toEqual([]);
    const heron = LOW_TIDE.npcs.find((n) => n.id === 'heron')!;
    const quiet = { ...LOW_TIDE, npcs: [{ ...heron, patrol: [{ x: 30, z: -1.2, wait: 999 }] }] };
    const sim = new MissionSimulation(quiet, karambit);
    // Both exits are reachable from the spawn.
    for (const e of [LOW_TIDE.extraction, ...(LOW_TIDE.exits ?? [])]) expect(sim.nav.findPath(LOW_TIDE.playerSpawn.x, LOW_TIDE.playerSpawn.z, (e.minX + e.maxX) / 2, (e.minZ + e.maxZ) / 2)).not.toBeNull();
    // Every routine stop is labelled, so the roster can describe it.
    expect(heron.patrol.every((p) => p.label)).toBe(true);
    // The service door is shut until the code is found…
    const p = sim.player;
    p.x = -18.75;
    p.z = -16;
    run(sim, 2, walk(S));
    expect(p.z).toBeLessThan(-14.5);
    p.x = -28.3;
    p.z = -25.6;
    sim.step(1 / 30, idle(0));
    expect(sim.unlockedDoors.has('service-door')).toBe(true);
    p.x = -18.75;
    p.z = -16;
    run(sim, 2.5, walk(S));
    expect(p.z).toBeGreaterThan(-13.5);
    // …and the west passage is passable only crouched, under the pipe rack.
    const west = new MissionSimulation(quiet, karambit);
    west.player.x = -37.5;
    west.player.z = -2;
    run(west, 3, walk(S));
    expect(west.player.z).toBeLessThan(-0.9);
    run(west, 3, walk(S, true));
    expect(west.player.z).toBeGreaterThan(1);
    // The fence beside it is closed.
    const fence = new MissionSimulation(quiet, karambit);
    fence.player.x = -30;
    fence.player.z = -2;
    run(fence, 3, walk(S, true));
    expect(fence.player.z).toBeLessThan(-0.3);
  });
});

describe('rating', () => {
  const base = { time: 100, eliminated: 1, neutralized: 0, disarms: 0, spotted: 0, bodiesFound: 0, heard: 0, alarms: 0, bodiesHidden: 0, radioMissed: 0, distractions: 0, counters: 0, intel: 0 };
  it('ranks by stealth', () => {
    expect(rateMission(base, true, 1).rank).toBe('ghost');
    expect(rateMission({ ...base, eliminated: 2 }, true, 1).rank).toBe('shadow');
    expect(rateMission({ ...base, neutralized: 3 }, true, 1).rank).toBe('ghost');
    expect(rateMission({ ...base, spotted: 1 }, true, 1).rank).toBe('professional');
    expect(rateMission({ ...base, spotted: 1 }, true, 1).score).toBeLessThan(rateMission(base, true, 1).score);
    expect(rateMission({ ...base, alarms: 1 }, true, 1).rank).toBe('professional');
    expect(rateMission({ ...base, radioMissed: 1 }, true, 1).score).toBeLessThan(rateMission(base, true, 1).score);
    expect(rateMission({ ...base, intel: 2 }, true, 1).score).toBeGreaterThan(rateMission(base, true, 1).score);
    expect(rateMission({ ...base, intel: 2 }, true, 1, 3).notes).toContain('Intel 2/3');
    expect(formatMissionTime(125.7)).toBe('02:05');
  });
});

describe('mission settings', () => {
  it('older saved settings get mission defaults; values are clamped', async () => {
    const { createDefaultSettings, sanitizeSettings } = await import('../src/state/SettingsStore');
    const defaults = createDefaultSettings('low');
    const legacy = { version: 1, quality: 'high', autoRotate: true };
    const s = sanitizeSettings(legacy, defaults);
    expect(s.bloodEffects).toBe(true);
    expect(s.visionCones).toBe(true);
    expect(s.lookSensitivity).toBe(1);
    expect(sanitizeSettings({ ...legacy, lookSensitivity: 99, bloodEffects: false }, defaults)).toMatchObject({ lookSensitivity: 2.5, bloodEffects: false });
    expect(sanitizeSettings({ lookSensitivity: Number.NaN }, defaults).lookSensitivity).toBe(1);
    expect(s.missionKnife).toBe('karambit');
    expect(sanitizeSettings({ missionKnife: 'tracker' }, defaults).missionKnife).toBe('tracker');
    expect(sanitizeSettings({ missionKnife: '<b>x</b>' }, defaults).missionKnife).toBe('karambit');
    expect(sanitizeSettings({ missionKnife: 42 }, defaults).missionKnife).toBe('karambit');
  });
});
