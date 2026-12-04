import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/data/missions';
import { buildingDetail, containerDetail, overheadCables, poleDetail, vehicleDetail, wallDetail } from '../src/scenes/mission/greebles';
import type { Solid } from '../src/game/mission/geometry';

/** Collect geometry and report how far it reaches outside the solid's footprint. */
function overhang(o: Solid, build: (add: (k: string, g: BufferGeometry) => void) => void): { out: number; count: number } {
  let out = 0;
  let count = 0;
  build((_k, g) => {
    count++;
    expect(g.attributes.color).toBeDefined();
    expect(g.attributes.uv).toBeDefined();
    expect(g.index).not.toBeNull();
    g.computeBoundingBox();
    const b = g.boundingBox!;
    out = Math.max(out, o.minX - b.min.x, b.max.x - o.maxX, o.minZ - b.min.z, b.max.z - o.maxZ);
    g.dispose();
  });
  return { out, count };
}

describe('procedural props detail', () => {
  it('keeps detail on or next to the collision footprint (visual only)', () => {
    for (const level of MISSIONS) {
      level.obstacles.forEach((o, i) => {
        const run = {
          container: (add: Parameters<typeof containerDetail>[0]) => containerDetail(add, o, i, () => 'container0'),
          building: (add: Parameters<typeof buildingDetail>[0]) => buildingDetail(add, o, i),
          wall: (add: Parameters<typeof wallDetail>[0]) => wallDetail(add, o),
          pole: (add: Parameters<typeof poleDetail>[0]) => poleDetail(add, o),
          vehicle: (add: Parameters<typeof vehicleDetail>[0]) => vehicleDetail(add, o),
        }[o.kind as 'container'];
        if (!run) return;
        const { out, count } = overhang(o, run);
        expect(count).toBeGreaterThan(0);
        // Door canopies stick out furthest (0.6 m above head height); everything else ≤ 0.2 m.
        expect(out, `${level.id} ${o.kind} #${i}`).toBeLessThanOrEqual(o.kind === 'building' ? 0.61 : o.kind === 'pole' ? 1.11 : 0.21);
      });
    }
  });

  it('only strings cables where nothing taller is in the way', () => {
    const pole = (x: number, z: number): Solid => ({ minX: x - 0.15, maxX: x + 0.15, minZ: z - 0.15, maxZ: z + 0.15, height: 4.4 });
    const poles = [pole(0, 0), pole(10, 0)];
    let n = overheadCables(() => {}, poles, []);
    expect(n).toBe(1);
    const building: Solid = { minX: 4, maxX: 6, minZ: -3, maxZ: 3, height: 5 };
    n = overheadCables(() => {}, poles, [building]);
    expect(n).toBe(0);
    // Too far apart: no cable.
    expect(overheadCables(() => {}, [pole(0, 0), pole(40, 0)], [])).toBe(0);
  });
});
