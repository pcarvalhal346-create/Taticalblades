import { describe, expect, it } from 'vitest';
import { blipTone, pinned, project, radarSolidKind, rectCorners, rectNear, screenHeading, type RadarFrame } from '../src/ui/radarModel';
import type { RadarSource } from '../src/ui/MissionRadar';
import { MissionSimulation } from '../src/game/mission/MissionSimulation';
import { MISSIONS } from '../src/data/missions';
import { KNIVES } from '../src/data/knives';
import { forwardX, forwardZ } from '../src/game/mission/geometry';

const frame = (yaw: number): RadarFrame => ({ cx: 5, cz: -3, yaw, range: 20, radius: 60 });
const P = () => ({ x: 0, y: 0 });

describe('radar projection', () => {
  it('puts what is ahead of the player at the top and their right on the right', () => {
    for (const yaw of [0, 0.7, Math.PI / 2, -2.4, Math.PI]) {
      const f = frame(yaw);
      // 10 m ahead (the simulation's forward vector).
      const a = project(f, f.cx + forwardX(yaw) * 10, f.cz + forwardZ(yaw) * 10, P());
      expect(a.x).toBeCloseTo(0, 9);
      expect(a.y).toBeCloseTo(-30, 9);
      // 10 m to the right: right of a yaw is (cos, −sin).
      const r = project(f, f.cx + Math.cos(yaw) * 10, f.cz - Math.sin(yaw) * 10, P());
      expect(r.x).toBeCloseTo(30, 9);
      expect(r.y).toBeCloseTo(0, 9);
    }
  });

  it('draws a figure pointing along its own heading', () => {
    const f = frame(0.9);
    for (const yaw of [0, 0.9, 2, -1.3]) {
      const from = project(f, 8, 2, P());
      const to = project(f, 8 + forwardX(yaw), 2 + forwardZ(yaw), P());
      const a = Math.atan2(to.y - from.y, to.x - from.x);
      const d = Math.atan2(Math.sin(a - screenHeading(f, yaw)), Math.cos(a - screenHeading(f, yaw)));
      expect(Math.abs(d)).toBeLessThan(1e-9);
    }
    // Same facing as the player: straight up.
    expect(screenHeading(f, 0.9)).toBeCloseTo(-Math.PI / 2, 9);
  });

  it('pins far points to the rim in their direction', () => {
    const f = frame(0);
    const pin = { x: 0, y: 0, inside: true };
    pinned(f, f.cx + 100, f.cz, 5, pin);
    expect(pin.inside).toBe(false);
    expect(pin.x).toBeCloseTo(55, 9);
    expect(pin.y).toBeCloseTo(0, 9);
    pinned(f, f.cx, f.cz - 5, 5, pin);
    expect(pin.inside).toBe(true);
    expect(pin.y).toBeCloseTo(-15, 9);
  });

  it('keeps rectangles square and culls distant ones', () => {
    const f = frame(0.6);
    const c = rectCorners(f, { minX: 4, minZ: -2, maxX: 8, maxZ: 0 }, new Float32Array(8));
    const side = (i: number, j: number) => Math.hypot(c[i * 2] - c[j * 2], c[i * 2 + 1] - c[j * 2 + 1]);
    expect(side(0, 1)).toBeCloseTo(12, 4); // 4 m × 3 px/m
    expect(side(1, 2)).toBeCloseTo(6, 4);
    expect(side(0, 2)).toBeCloseTo(Math.hypot(12, 6), 4);
    expect(rectNear(f, { minX: 4, minZ: -2, maxX: 8, maxZ: 0 })).toBe(true);
    expect(rectNear(f, { minX: 40, minZ: 40, maxX: 41, maxZ: 41 })).toBe(false);
    // A long wall that passes close counts even though its corners are far.
    expect(rectNear(f, { minX: -100, minZ: -4, maxX: 100, maxZ: -3.5 })).toBe(true);
  });
});

describe('radar content', () => {
  it('shows guards calm, wary or alert by state', () => {
    expect(blipTone('patrol')).toBe('calm');
    expect(blipTone('return')).toBe('calm');
    for (const s of ['suspicious', 'investigate', 'search'] as const) expect(blipTone(s)).toBe('wary');
    for (const s of ['alerted', 'spotting', 'stunned'] as const) expect(blipTone(s)).toBe('alert');
  });

  it('draws water apart, low or see-through obstacles light, and leaves backdrop ships out', () => {
    const r = { minX: 0, minZ: 0, maxX: 1, maxZ: 1, height: 1 };
    expect(radarSolidKind({ ...r, kind: 'water' })).toBe('water');
    expect(radarSolidKind({ ...r, kind: 'ship' })).toBeNull();
    expect(radarSolidKind({ ...r, kind: 'fence', seeThrough: true })).toBe('low');
    expect(radarSolidKind({ ...r, kind: 'pipe', base: 1.2 })).toBe('low');
    expect(radarSolidKind({ ...r, kind: 'container' })).toBe('wall');
    expect(radarSolidKind(r)).toBe('wall'); // doors carry no kind
  });

  it('reads straight from the mission simulation', () => {
    const sim = new MissionSimulation(MISSIONS[0], KNIVES[0]);
    const src: RadarSource = sim;
    expect(src.npcs.length).toBeGreaterThan(0);
    expect(src.solids.length).toBeGreaterThan(0);
  });
});
