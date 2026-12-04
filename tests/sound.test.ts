import { describe, expect, it } from 'vitest';
import { distanceGain, distanceToRect, insideAny, makeNoise, place, StepTracker, strideFor, type Placement } from '../src/audio/soundMath';
import { sparkBurstIndex, sparkOffset, sparkPeriod } from '../src/scenes/mission/ambientFx';
import { createDefaultSettings, sanitizeSettings } from '../src/state/SettingsStore';

const p = (): Placement => ({ gain: 0, pan: 0, behind: 0 });

describe('procedural sound maths', () => {
  it('makes deterministic, bounded, loop-safe noise', () => {
    for (const colour of ['white', 'pink', 'brown'] as const) {
      const a = makeNoise(4096, colour, 5);
      const b = makeNoise(4096, colour, 5);
      expect(Array.from(a)).toEqual(Array.from(b));
      expect(Math.max(...Array.from(a).map(Math.abs))).toBeLessThanOrEqual(1);
      // Faded ends: the loop seam has no click.
      expect(Math.abs(a[0])).toBeLessThan(1e-6);
      expect(Math.abs(a[a.length - 1])).toBeLessThan(1e-6);
    }
    // Brown noise is darker: neighbouring samples are much closer than in white noise.
    const step = (n: Float32Array) => n.reduce((s, v, i) => (i ? s + Math.abs(v - n[i - 1]) : 0), 0) / n.length;
    expect(step(makeNoise(8192, 'brown'))).toBeLessThan(step(makeNoise(8192, 'white')) / 10);
  });

  it('fades sources with distance and silences them at the range', () => {
    expect(distanceGain(0.5, 2, 20)).toBe(1);
    expect(distanceGain(4, 2, 20)).toBeCloseTo(0.5, 5);
    expect(distanceGain(20, 2, 20)).toBe(0);
    expect(distanceGain(30, 2, 20)).toBe(0);
    let last = 1;
    for (let d = 0; d < 20; d += 0.25) {
      const g = distanceGain(d, 2, 20);
      expect(g).toBeLessThanOrEqual(last + 1e-9);
      last = g;
    }
  });

  it('pans to the side the source is on, for any view direction', () => {
    // Facing −z (yaw 0): +x is to the right.
    expect(place(0, 0, 0, 5, 0, 2, 30, p()).pan).toBeGreaterThan(0.5);
    expect(place(0, 0, 0, -5, 0, 2, 30, p()).pan).toBeLessThan(-0.5);
    const ahead = place(0, 0, 0, 0, -5, 2, 30, p());
    expect(Math.abs(ahead.pan)).toBeLessThan(1e-9);
    expect(ahead.behind).toBe(0);
    expect(place(0, 0, 0, 0, 5, 2, 30, p()).behind).toBeCloseTo(1, 5);
    // Turned to face +x (yaw −π/2): a source at +x is ahead, one at +z is on the right.
    const yaw = -Math.PI / 2;
    expect(Math.abs(place(0, 0, yaw, 5, 0, 2, 30, p()).pan)).toBeLessThan(1e-9);
    expect(place(0, 0, yaw, 0, 5, 2, 30, p()).pan).toBeGreaterThan(0.5);
  });

  it('lands footsteps by distance, not by frame rate', () => {
    const count = (dt: number) => {
      const s = new StepTracker();
      let steps = 0;
      for (let t = 0; t <= 10 + 1e-9; t += dt) steps += s.advance(1.4 * t, 0, strideFor('walk', false));
      return steps;
    };
    expect(count(1 / 30)).toBe(count(1 / 144));
    expect(count(1 / 60)).toBe(Math.floor(14 / 0.72));
    // Teleports are not steps.
    const s = new StepTracker();
    s.advance(0, 0, 0.72);
    expect(s.advance(10, 0, 0.72)).toBe(0);
  });

  it('finds rooms and water from rectangles', () => {
    const r = { minX: 0, maxX: 4, minZ: 0, maxZ: 2 };
    expect(insideAny(1, 1, [r])).toBe(true);
    expect(insideAny(5, 1, [r])).toBe(false);
    expect(distanceToRect(7, 1, r)).toBe(3);
    expect(distanceToRect(2, 1, r)).toBe(0);
  });

  it('starts a spark crackle exactly once per visual burst', () => {
    const offset = sparkOffset(1);
    let bursts = 0;
    let last = sparkBurstIndex(0, offset);
    for (let t = 0; t < 120; t += 1 / 60) {
      const k = sparkBurstIndex(t, offset);
      if (k !== last) bursts++;
      last = k;
    }
    expect(bursts).toBe(Math.floor((120 + offset) / sparkPeriod(offset)) - Math.floor(offset / sparkPeriod(offset)));
    expect(bursts).toBeGreaterThan(5);
  });
});

describe('sound settings', () => {
  it('defaults and clamps the volumes', () => {
    const d = createDefaultSettings('low');
    expect(d.soundVolume).toBe(0.8);
    expect(d.ambienceVolume).toBe(0.7);
    const s = sanitizeSettings({ ...d, soundVolume: 4, ambienceVolume: -1 }, d);
    expect(s.soundVolume).toBe(1);
    expect(s.ambienceVolume).toBe(0);
    // Older saved settings without the fields keep the defaults.
    const { soundVolume: _a, ambienceVolume: _b, ...old } = d;
    expect(sanitizeSettings(old, d).soundVolume).toBe(0.8);
    expect(sanitizeSettings({ ...d, soundVolume: 'loud' }, d).soundVolume).toBe(0.8);
  });
});
