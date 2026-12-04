import { describe, expect, it } from 'vitest';
import { buildBladeData, edgeSegments, polygonArea } from '../src/scenes/mission/bladeGeometry';
import { KNIVES } from '../src/data/knives';

const TANTO: ReadonlyArray<readonly [number, number]> = [
  [0, 0.014],
  [0.14, 0.014],
  [0.156, 0.008],
  [0.126, -0.013],
  [0, -0.014],
];

describe('blade geometry', () => {
  it('sharpens the downward and point segments, not the spine or the guard side', () => {
    const sharp = edgeSegments(TANTO);
    expect(sharp).toEqual([false, false, true, true, false]);
    // Same answer whatever the outline's winding.
    const reversed = [...TANTO].reverse();
    const sharpR = edgeSegments(reversed);
    expect(sharpR.filter(Boolean).length).toBe(2);
    expect(polygonArea(reversed)).toBeCloseTo(-polygonArea(TANTO));
  });

  it('is thick at the spine and thin at the edge, with valid indices', () => {
    const d = buildBladeData(TANTO);
    const n = d.positions.length / 3;
    expect(n).toBeGreaterThan(100);
    for (const i of d.indices) expect(i).toBeLessThan(n);
    let spine = 0;
    let edge = Infinity;
    for (let i = 0; i < n; i++) {
      const [x, y, z] = [d.positions[i * 3], d.positions[i * 3 + 1], d.positions[i * 3 + 2]];
      if (Math.abs(y - 0.014) < 1e-6 && x < 0.05) spine = Math.max(spine, Math.abs(z));
      if (Math.abs(y - (-0.014 + (x * 0.001) / 0.126)) < 1e-5 && x > 0.04 && x < 0.1) edge = Math.min(edge, Math.abs(z));
      expect(Math.abs(z)).toBeLessThanOrEqual(0.0023);
    }
    expect(spine).toBeGreaterThan(0.0018);
    expect(edge).toBeLessThan(0.0005);
  });

  it('builds for every knife in the data', () => {
    for (const k of KNIVES) {
      const d = buildBladeData(k.shape.profile);
      expect(d.indices.length % 3).toBe(0);
      expect(d.indices.length).toBeGreaterThan(300);
      expect(Number.isFinite(d.positions.reduce((a, b) => a + b, 0))).toBe(true);
    }
  });
});
