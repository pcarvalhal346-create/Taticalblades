import { describe, expect, it } from 'vitest';
import { MOTION_TEMPLATES, type MotionTemplateId } from '../src/game/mission/knives';
import { FINGER_CHOREOGRAPHY, FINGER_REST, sampleFingers } from '../src/scenes/mission/handChoreography';

const ids = Object.keys(MOTION_TEMPLATES) as MotionTemplateId[];

describe('takedown finger choreography', () => {
  it('covers every motion template with ordered keys from start to end', () => {
    expect(Object.keys(FINGER_CHOREOGRAPHY).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const keys = FINGER_CHOREOGRAPHY[id];
      expect(keys[0].u).toBe(0);
      expect(keys[keys.length - 1].u).toBe(1);
      for (let i = 1; i < keys.length; i++) expect(keys[i].u).toBeGreaterThan(keys[i - 1].u);
    }
  });

  it('holds the knife closed as every move lands', () => {
    const open = [0, 0, 0, 0];
    for (const id of ids) {
      const impact = MOTION_TEMPLATES[id].impact;
      for (const u of [impact, impact + 0.02]) {
        const thumb = sampleFingers(id, u, open);
        for (const o of open) expect(o).toBeLessThan(1e-9);
        expect(thumb).toBeLessThan(1e-9);
      }
    }
  });

  it('moves the fingers at some point and starts closed, ends at the loose grip', () => {
    const open = [0, 0, 0, 0];
    for (const id of ids) {
      let most = 0;
      for (let u = 0; u <= 1; u += 0.005) {
        const thumb = sampleFingers(id, u, open);
        for (const o of [...open, thumb]) {
          expect(o).toBeGreaterThanOrEqual(0);
          expect(o).toBeLessThanOrEqual(1);
          most = Math.max(most, o);
        }
      }
      expect(most).toBeGreaterThan(0.1);
      expect(sampleFingers(id, 0, open)).toBe(0);
      expect(open).toEqual([0, 0, 0, 0]);
      expect(sampleFingers(id, 1, open)).toBeCloseTo(FINGER_REST, 9);
      // Past the end (rounding), the last pose holds.
      sampleFingers(id, 1.2, open);
      for (const o of open) expect(o).toBeCloseTo(FINGER_REST, 9);
    }
  });

  it('is smooth: no jumps between close samples', () => {
    const a = [0, 0, 0, 0];
    const b = [0, 0, 0, 0];
    for (const id of ids) {
      for (let u = 0; u < 1; u += 0.001) {
        const ta = sampleFingers(id, u, a);
        const tb = sampleFingers(id, u + 0.001, b);
        expect(Math.abs(tb - ta)).toBeLessThan(0.05);
        for (let k = 0; k < 4; k++) expect(Math.abs(b[k] - a[k])).toBeLessThan(0.05);
      }
    }
  });

  it('opens the reaching fingers for the trap while the last two keep the knife', () => {
    const open = [0, 0, 0, 0];
    const thumb = sampleFingers('trap', 0.3, open);
    expect(open[0]).toBeGreaterThan(0.5);
    expect(open[1]).toBeGreaterThan(0.3);
    expect(open[2]).toBe(0);
    expect(open[3]).toBe(0);
    expect(thumb).toBeGreaterThan(0.5);
  });
});
