import { describe, expect, it } from 'vitest';
import { computeFramingDistance, computeZoomLimits, easeInOutCubic, orbitOffset } from '../src/camera/framing';

describe('camera framing', () => {
  it('fits a sphere vertically on landscape viewports', () => {
    const d = computeFramingDistance(1, 60, 16 / 9, 1);
    expect(d).toBeCloseTo(1 / Math.sin(Math.PI / 6));
  });

  it('pulls back on portrait viewports (horizontal FOV limits)', () => {
    expect(computeFramingDistance(1, 32, 0.5)).toBeGreaterThan(computeFramingDistance(1, 32, 1.6));
  });

  it('zoom limits bracket the framing distance', () => {
    const d = computeFramingDistance(1.2, 32, 1);
    const { min, max } = computeZoomLimits(1.2, d);
    expect(min).toBeLessThan(d);
    expect(max).toBeGreaterThan(d);
  });

  it('orbit offset and easing are well-behaved', () => {
    const [x, y, z] = orbitOffset(2, 0, Math.PI / 2);
    expect([x, y, z].map((v) => +v.toFixed(6))).toEqual([0, 0, 2]);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(2)).toBe(1);
  });
});
