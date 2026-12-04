import { describe, expect, it } from 'vitest';
import type { Solid } from '../src/game/mission/geometry';
import { bakeGround, inDirectionalShadow, lampIrradiance, segmentHitsBox, wetnessAt } from '../src/scenes/mission/groundBake';
import { MISSIONS } from '../src/data/missions';

const UP = { x: 0, y: 1, z: 0 };
const wall: Solid = { minX: 2, minZ: -5, maxX: 2.4, maxZ: 5, height: 3 };

function texel(bake: ReturnType<typeof bakeGround>, area: { minX: number; minZ: number; maxX: number; maxZ: number }, x: number, z: number, c: number): number {
  const i = Math.floor(((x - area.minX) / (area.maxX - area.minX)) * bake.width);
  const j = Math.floor(((z - area.minZ) / (area.maxZ - area.minZ)) * bake.height);
  return bake.data[(j * bake.width + i) * 4 + c];
}

describe('ground bake', () => {
  it('lamp irradiance is 1 under a 4 m lamp head and fades to 0 at the range', () => {
    expect(lampIrradiance(0, 0, 4, 11)).toBeCloseTo(1, 5);
    expect(lampIrradiance(3, 0, 4, 11)).toBeLessThan(0.5);
    expect(lampIrradiance(11, 0, 4, 11)).toBe(0);
  });

  it('segment/box and directional shadow tests', () => {
    expect(segmentHitsBox(0, 0, 0, 5, 1, 0, wall)).toBe(true);
    expect(segmentHitsBox(0, 4, 0, 5, 4, 0, wall)).toBe(false); // above the wall
    expect(segmentHitsBox(0, 0, 6, 5, 0, 6, wall)).toBe(false); // beside it
    // Light from +x at 45°: ground just behind (−x side of) the wall is shaded.
    expect(inDirectionalShadow(1, 0, 1, 0, wall)).toBe(true);
    expect(inDirectionalShadow(-2, 0, 1, 0, wall)).toBe(false); // beyond the 3 m shadow
    expect(inDirectionalShadow(3, 0, 1, 0, wall)).toBe(false); // lit side
  });

  it('bakes occluded lamp light, contact occlusion and moon shadows', () => {
    const area = { minX: -10, minZ: -10, maxX: 10, maxZ: 10 };
    const lamp = { x: 4, y: 4, z: 0 };
    const moon = { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0 };
    const bake = bakeGround({ area, density: 4, lamps: [lamp], solids: [wall], moonDirection: moon });
    expect(bake.data.length).toBe(bake.width * bake.height * 4);
    const lit = texel(bake, area, 4, 0, 0);
    const behindWall = texel(bake, area, 0.5, 0, 0);
    const sameDistanceOpen = texel(bake, area, 4, 3.5, 0);
    expect(lit).toBeGreaterThan(200);
    expect(sameDistanceOpen).toBeGreaterThan(behindWall + 40);
    // Contact occlusion at the foot of the wall, none in the open.
    expect(texel(bake, area, 1.8, 0, 1)).toBeLessThan(texel(bake, area, -8, 8, 1));
    expect(texel(bake, area, -8, 8, 1)).toBe(255);
    // Moon from +x: shadow on the −x side of the wall, lit on the +x side.
    expect(texel(bake, area, 0.5, 0, 2)).toBeLessThan(60);
    expect(texel(bake, area, 6, 0, 2)).toBe(255);
    // Straight-down moon: only the footprint is shaded.
    const noon = bakeGround({ area, density: 4, lamps: [], solids: [wall], moonDirection: UP });
    expect(texel(noon, area, 0, 0, 2)).toBe(255);
    expect(noon.lampPeak).toBe(0);
  });

  it('the wetness field is deterministic, smooth and partial', () => {
    expect(wetnessAt(3.3, -7.1)).toBe(wetnessAt(3.3, -7.1));
    expect(Math.abs(wetnessAt(1, 1) - wetnessAt(1.05, 1))).toBeLessThan(0.08);
    let wet = 0;
    let n = 0;
    for (let x = -40; x < 40; x += 0.7) for (let z = -30; z < 30; z += 0.7, n++) if (wetnessAt(x, z) > 0.66) wet++;
    expect(wet / n).toBeGreaterThan(0.01);
    expect(wet / n).toBeLessThan(0.2);
  });

  it('bakes every shipped mission with lit pools under every lamp', () => {
    for (const level of MISSIONS) {
      const b = level.bounds;
      const area = { minX: b.minX - 6, minZ: b.minZ - 6, maxX: b.maxX + 6, maxZ: b.maxZ + 6 };
      const lamps = level.lamps.map((l) => ({ x: l.x, y: 3.9, z: l.z + 0.85 }));
      const solids = level.obstacles.filter((o) => o.kind !== 'water' && o.kind !== 'fence');
      const bake = bakeGround({ area, density: 3, lamps, solids, moonDirection: { x: -0.63, y: 0.66, z: -0.4 } });
      for (const l of lamps) expect(texel(bake, area, l.x, l.z + 0.6, 0), `${level.id} lamp ${l.x},${l.z}`).toBeGreaterThan(150);
    }
  });
});
