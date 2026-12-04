import { describe, expect, it } from 'vitest';
import { Euler, Matrix4, Vector3 } from 'three';
import type { Solid } from '../src/game/mission/geometry';
import { planFall } from '../src/scenes/mission/fallPlan';
import { FootPlanter, solveLeg, STEP_AT, STEP_HEIGHT, type LegSolution } from '../src/scenes/mission/legIk';

const sol = (): LegSolution => ({ thighX: 0, thighZ: 0, knee: 0, reach: 0 });

/** Foot point from the thigh/knee rotations, as the bones apply them. */
function forward(s: LegSolution, upper: number, lower: number): Vector3 {
  const thigh = new Matrix4().makeRotationFromEuler(new Euler(s.thighX, 0, s.thighZ, 'ZXY'));
  const knee = new Matrix4().makeRotationFromEuler(new Euler(s.knee, 0, 0));
  const shin = new Vector3(0, -lower, 0).applyMatrix4(knee).add(new Vector3(0, -upper, 0));
  return shin.applyMatrix4(thigh);
}

describe('two-bone leg IK', () => {
  it('puts the foot on targets within reach, knee forward', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 300; i++) {
      // Targets around below the hip, as a standing or stepping leg sees them.
      const t = new Vector3(rnd() * 0.25, -0.55 - Math.abs(rnd()) * 0.3, rnd() * 0.3);
      if (t.length() > 0.859) t.setLength(0.859);
      const s = solveLeg(t.x, t.y, t.z, 0.43, 0.43, sol());
      const f = forward(s, 0.43, 0.43);
      expect(f.distanceTo(t)).toBeLessThan(1e-6);
      expect(s.knee).toBeLessThanOrEqual(0);
      // The knee itself sits in front of the hip-foot line (it bends forward).
      const kneePos = new Vector3(0, -0.43, 0).applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(s.thighX, 0, s.thighZ, 'ZXY')));
      expect(kneePos.z).toBeLessThanOrEqual(t.z * (kneePos.y / t.y) + 1e-6);
    }
  });

  it('stretches toward targets out of reach and stays straight at rest', () => {
    const s = solveLeg(0, -2, 0, 0.43, 0.43, sol());
    expect(s.reach).toBeCloseTo(0.86, 3);
    expect(s.knee).toBeCloseTo(0, 1);
    expect(forward(s, 0.43, 0.43).y).toBeCloseTo(-0.86, 3);
    const rest = solveLeg(0, -0.86, 0, 0.43, 0.43, sol());
    expect(Math.abs(rest.thighX)).toBeLessThan(0.05);
    expect(rest.thighZ).toBeCloseTo(0, 9);
    // Degenerate input still returns finite angles.
    const z = solveLeg(0, 0, 0, 0.43, 0.43, sol());
    expect(Number.isFinite(z.thighX) && Number.isFinite(z.knee)).toBe(true);
  });
});

describe('foot planter', () => {
  it('keeps planted feet still while the body sways and turns a little', () => {
    const p = new FootPlanter();
    p.update(1 / 60, -0.1, 0, 0.1, 0);
    for (let i = 0; i < 120; i++) {
      const sway = Math.sin(i * 0.05) * 0.03;
      const feet = p.update(1 / 60, -0.1 + sway, 0, 0.1 + sway, 0);
      expect(feet[0].x).toBe(-0.1);
      expect(feet[1].x).toBe(0.1);
      expect(feet[0].lift + feet[1].lift).toBe(0);
    }
  });

  it('steps one foot at a time when the body turns on the spot, and lands on the homes', () => {
    const p = new FootPlanter();
    const homes = (a: number): [number, number, number, number] => [-0.1 * Math.cos(a), 0.1 * Math.sin(a), 0.1 * Math.cos(a), -0.1 * Math.sin(a)];
    p.update(1 / 60, ...homes(0));
    let maxLift = 0;
    for (let i = 0; i < 240; i++) {
      // A quarter turn over a second, then hold.
      const a = Math.min(1, i / 60) * (Math.PI / 2);
      const feet = p.update(1 / 60, ...homes(a));
      // Never both feet off the ground.
      expect(feet[0].lift > 0 && feet[1].lift > 0).toBe(false);
      maxLift = Math.max(maxLift, feet[0].lift, feet[1].lift);
    }
    expect(maxLift).toBeGreaterThan(STEP_HEIGHT * 0.9);
    const h = homes(Math.PI / 2);
    const feet = p.update(1 / 60, ...h);
    expect(Math.hypot(feet[0].x - h[0], feet[0].z - h[1])).toBeLessThanOrEqual(STEP_AT);
    expect(Math.hypot(feet[1].x - h[2], feet[1].z - h[3])).toBeLessThanOrEqual(STEP_AT);
  });

  it('follows the body again after a release', () => {
    const p = new FootPlanter();
    p.update(1 / 60, 0, 0, 0.2, 0);
    p.release();
    const feet = p.update(1 / 60, 5, 5, 5.2, 5);
    expect([feet[0].x, feet[0].z, feet[1].x]).toEqual([5, 5, 5.2]);
  });
});

describe('fall planning', () => {
  const wall = (minX: number, minZ: number, maxX: number, maxZ: number, height = 3, base = 0): Solid => ({ minX, minZ, maxX, maxZ, height, base });

  it('falls the natural way in the open', () => {
    // Facing −z (yaw 0), falling forward.
    expect(planFall(0, 0, 0, 0, -1, 1.7, [])).toEqual({ turn: 0, tilt: 1 });
  });

  it('turns away from a wall in front, keeping close to the natural direction', () => {
    const plan = planFall(0, 0, 0, 0, -1, 1.7, [wall(-0.4, -1.2, 3, -1)]);
    expect(plan.tilt).toBe(1);
    expect(plan.turn).not.toBe(0);
    // The wall reaches further to the +x side, so the body turns toward −x: a positive turn
    // swings a forward fall (local −z) toward −x.
    expect(plan.turn).toBeGreaterThan(0);
    expect(Math.abs(plan.turn)).toBeLessThanOrEqual(1.4);
  });

  it('works in any facing', () => {
    // Facing +x (yaw −π/2) with a wall at +x: the same situation turned.
    const plan = planFall(0, 0, -Math.PI / 2, 0, -1, 1.7, [wall(1, -3, 1.2, 0.4)]);
    expect(plan.tilt).toBe(1);
    expect(plan.turn).not.toBe(0);
  });

  it('leans on the walls in a tight corner instead of passing through them', () => {
    const box = [wall(-0.7, -0.7, 0.7, -0.6), wall(-0.7, 0.6, 0.7, 0.7), wall(-0.7, -0.7, -0.6, 0.7), wall(0.6, -0.7, 0.7, 0.7)];
    const plan = planFall(0, 0, 0, 0, -1, 1.7, box);
    expect(plan.tilt).toBeGreaterThan(0);
    expect(plan.tilt).toBeLessThan(1);
    // The head (feet + length · sin(tilt·π/2)) stops short of the walls.
    expect(1.7 * Math.sin((plan.tilt * Math.PI) / 2)).toBeLessThan(0.9);
  });

  it('ignores kerbs and falls under raised racks', () => {
    expect(planFall(0, 0, 0, 0, -1, 1.7, [wall(-1, -1.2, 1, -1, 0.15)]).turn).toBe(0);
    expect(planFall(0, 0, 0, 0, -1, 1.7, [wall(-1, -1.2, 1, -1, 2.4, 0.9)]).turn).toBe(0);
  });

  it('plans side falls too', () => {
    // Slump to the figure's left (local −x) with a wall there.
    const plan = planFall(0, 0, 0, -1, 0, 1.7, [wall(-1.2, -0.5, -1, 0.5)]);
    expect(plan.tilt).toBe(1);
    expect(plan.turn).not.toBe(0);
  });
});
