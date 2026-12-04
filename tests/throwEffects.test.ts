import { describe, expect, it } from 'vitest';
import type { Thrown } from '../src/game/mission/MissionSimulation';
import { ThrowEffects } from '../src/scenes/mission/ThrowEffects';

function fly(fx: ThrowEffects, list: Thrown[], p: Thrown) {
  list.push(p);
  for (let t = 0; t < p.duration + 0.05; t += 1 / 60) {
    p.t += 1 / 60;
    if (p.t >= p.duration) list.splice(list.indexOf(p), 1);
    fx.update(1 / 60, list, false);
  }
}

const bolts = (fx: ThrowEffects) => fx.root.children.filter((c) => (c as { geometry?: { type: string } }).geometry?.type === 'BoxGeometry');

describe('thrown bolt', () => {
  it('lands, bounces as a rigid body and stays lying near the landing point', () => {
    const fx = new ThrowEffects([]);
    const list: Thrown[] = [];
    fly(fx, list, { fromX: 0, fromZ: 0, toX: 0, toZ: -6, t: 0, duration: 0.65 });
    expect(fx.active).toBe(true);
    for (let t = 0; t < 6; t += 1 / 60) fx.update(1 / 60, list, false);
    expect(fx.active).toBe(false);
    const lying = bolts(fx).filter((b) => b.visible);
    expect(lying).toHaveLength(1);
    const b = lying[0];
    expect(b.position.y).toBeCloseTo(0.02, 2);
    expect(Math.abs(b.position.x)).toBeLessThan(0.5);
    expect(b.position.z).toBeLessThan(-6);
    expect(b.position.z).toBeGreaterThan(-9);
  });

  it('sinks out of sight in harbour water', () => {
    const fx = new ThrowEffects([{ minX: -5, maxX: 5, minZ: -12, maxZ: -4, height: 0.2, kind: 'water' } as never]);
    const list: Thrown[] = [];
    fly(fx, list, { fromX: 0, fromZ: 0, toX: 0, toZ: -7, t: 0, duration: 0.7 });
    for (let t = 0; t < 6; t += 1 / 60) fx.update(1 / 60, list, false);
    expect(bolts(fx).some((b) => b.visible)).toBe(false);
  });

  it('reuses the bolt that has lain longest once all are on the ground', () => {
    const fx = new ThrowEffects([]);
    const list: Thrown[] = [];
    for (let i = 0; i < 7; i++) {
      fly(fx, list, { fromX: i * 3, fromZ: 0, toX: i * 3, toZ: -4, t: 0, duration: 0.55 });
      for (let t = 0; t < 1; t += 1 / 60) fx.update(1 / 60, list, false);
    }
    const xs = bolts(fx)
      .filter((b) => b.visible)
      .map((b) => Math.round(b.position.x / 3));
    expect(xs.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
