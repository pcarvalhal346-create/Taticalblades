import { describe, expect, it } from 'vitest';
import { createGaitPose, cycleRate, FOOT, footAt, gaitParams, gaitPose, HIP_Y, SHIN_TO_ANKLE, softMin, stanceKnee, THIGH, type FootState } from '../src/scenes/mission/gait';
import { solveLeg, type LegSolution } from '../src/scenes/mission/legIk';
import { ANKLE_DROP, BONE, buildCharacter, CHARACTER_VARIANTS, SKELETON } from '../src/scenes/mission/characters/CharacterGenerator';

const DEG = 180 / Math.PI;
const SPEEDS = [1.3, 1.7, 2.1];

/** Heel and toe tip of a foot (figure frame): [heelZ, heelY, toeZ, toeY]. */
function ends(f: FootState): [number, number, number, number] {
  const c = Math.cos(f.pitch);
  const s = Math.sin(f.pitch);
  const at = (oz: number, oy: number): [number, number] => [f.z + oz * c + oy * s, f.y + oy * c - oz * s];
  return [...at(FOOT.heelZ, -FOOT.ankleY), ...at(FOOT.toeZ, -FOOT.ankleY)];
}

describe('walking gait', () => {
  it('keeps the foot on the ground from heel strike to toe-off without sliding', () => {
    for (const v of SPEEDS) {
      const g = gaitParams(v);
      const f = createGaitPose().left;
      // The body moves forward (−z) one stride per cycle: world z = local z − stride·p.
      let heel: number | null = null;
      let toe: number | null = null;
      for (let i = 0; i <= 400; i++) {
        const p = (i / 400) * g.duty;
        footAt(p, g, -1, 1, f);
        const [hz, hy, tz, ty] = ends(f);
        expect(f.planted).toBe(true);
        expect(Math.min(hy, ty)).toBeGreaterThan(-1e-6); // never into the ground
        if (hy < 1e-6) {
          heel ??= hz - g.stride * p;
          expect(hz - g.stride * p).toBeCloseTo(heel, 6);
        }
        if (ty < 1e-6) {
          toe ??= tz - g.stride * p;
          expect(tz - g.stride * p).toBeCloseTo(toe, 6);
        }
      }
      // Lands on the heel, rolls flat, leaves from the toe.
      footAt(0, g, -1, 1, f);
      expect(f.pitch).toBeGreaterThan(0.15);
      footAt(g.duty * 0.3, g, -1, 1, f);
      expect(f.pitch).toBe(0);
      footAt(g.duty, g, -1, 1, f);
      expect(f.pitch).toBeLessThan(-0.4);
    }
  });

  it('swings the foot clear of the ground and lands it where the next stance starts', () => {
    for (const v of SPEEDS) {
      const g = gaitParams(v);
      const f = createGaitPose().left;
      let mid = Infinity;
      for (let i = 1; i < 200; i++) {
        const u = i / 200;
        footAt(g.duty + u * (1 - g.duty), g, -1, 1, f);
        expect(f.planted).toBe(false);
        const [, hy, , ty] = ends(f);
        expect(Math.min(hy, ty)).toBeGreaterThan(0);
        if (u > 0.2 && u < 0.8) mid = Math.min(mid, hy, ty);
      }
      expect(mid).toBeGreaterThan(0.03);
    }
  });

  it('is continuous over the whole cycle and through its wrap', () => {
    const g = gaitParams(1.5);
    const pose = createGaitPose();
    const prev = createGaitPose();
    gaitPose(-0.001, g, 1, prev);
    for (let i = 0; i <= 2000; i++) {
      gaitPose(i / 1000, g, 1, pose);
      for (const k of ['left', 'right'] as const) {
        expect(Math.abs(pose[k].z - prev[k].z)).toBeLessThan(0.01);
        expect(Math.abs(pose[k].y - prev[k].y)).toBeLessThan(0.01);
        expect(Math.abs(pose[k].pitch - prev[k].pitch)).toBeLessThan(0.02);
      }
      expect(Math.abs(pose.hipY - prev.hipY)).toBeLessThan(0.004);
      prev.left = { ...pose.left };
      prev.right = { ...pose.right };
      prev.hipY = pose.hipY;
    }
  });

  it('gives human-like knee and hip angles, and a pelvis that rises and falls a few centimetres', () => {
    for (const v of SPEEDS) {
      const g = gaitParams(v);
      const pose = createGaitPose();
      const sol: LegSolution = { thighX: 0, thighZ: 0, knee: 0, reach: 0 };
      let swingKnee = 0;
      let stanceMin = Infinity;
      let flex = -Infinity;
      let ext = Infinity;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < 400; i++) {
        const p = i / 400;
        gaitPose(p, g, 1, pose);
        const f = pose.left;
        // Both legs always reach their ankles (no floating feet).
        for (const [foot, side] of [[pose.left, -1], [pose.right, 1]] as const) {
          const d = Math.hypot(foot.x - side * 0.095, foot.y - pose.hipY, foot.z);
          expect(d).toBeLessThanOrEqual(THIGH + SHIN_TO_ANKLE + 1e-9);
        }
        solveLeg(f.x + 0.095, f.y - pose.hipY, f.z, THIGH, SHIN_TO_ANKLE, sol);
        const knee = -sol.knee * DEG;
        if (f.planted && p > 0.15 * g.duty && p < 0.5 * g.duty) stanceMin = Math.min(stanceMin, knee);
        if (!f.planted) swingKnee = Math.max(swingKnee, knee);
        flex = Math.max(flex, sol.thighX * DEG);
        ext = Math.min(ext, sol.thighX * DEG);
        lo = Math.min(lo, pose.hipY);
        hi = Math.max(hi, pose.hipY);
      }
      expect(swingKnee).toBeGreaterThan(55);
      expect(swingKnee).toBeLessThan(75);
      expect(stanceMin).toBeLessThan(16);
      expect(flex).toBeGreaterThan(20);
      expect(flex).toBeLessThan(45);
      expect(ext).toBeLessThan(0);
      expect(hi - lo).toBeGreaterThan(0.02);
      expect(hi - lo).toBeLessThan(0.075);
      expect(hi).toBeLessThanOrEqual(HIP_Y);
    }
  });

  it('runs the right leg half a cycle behind the left, mirrored', () => {
    const g = gaitParams(1.3);
    const pose = createGaitPose();
    const other = createGaitPose().left;
    for (const p of [0, 0.13, 0.4, 0.77]) {
      gaitPose(p, g, 1, pose);
      footAt(p + 0.5, g, -1, 1, other);
      expect(pose.right.x).toBeCloseTo(-other.x, 9);
      expect(pose.right.z).toBeCloseTo(other.z, 9);
      expect(pose.right.pitch).toBeCloseTo(other.pitch, 9);
    }
  });

  it('stands with flat feet under the hips at amount 0', () => {
    const pose = gaitPose(0.37, gaitParams(1.3), 0, createGaitPose());
    for (const f of [pose.left, pose.right]) {
      expect(f.z).toBeCloseTo(0, 9);
      expect(f.y).toBeCloseTo(FOOT.ankleY, 9);
      expect(f.pitch).toBeCloseTo(0, 9);
    }
  });

  it('matches the cycle rate to the speed, with longer steps when faster', () => {
    const slow = gaitParams(1.3);
    const fast = gaitParams(2.1);
    expect(fast.step).toBeGreaterThan(slow.step);
    expect(cycleRate(1.3, slow) * slow.stride).toBeCloseTo(1.3, 9);
    // Cadence rises too (a brisk walk is quicker, not only longer).
    expect(cycleRate(2.1, fast)).toBeGreaterThan(cycleRate(1.3, slow));
  });

  it('bends the stance knee on landing, straightens it, then folds it for push-off', () => {
    expect(stanceKnee(0) * DEG).toBeCloseTo(4, 6);
    expect(stanceKnee(0.2) * DEG).toBeCloseTo(16, 6);
    expect(stanceKnee(0.5) * DEG).toBeCloseTo(5, 6);
    expect(stanceKnee(1) * DEG).toBeCloseTo(35, 6);
  });

  it('soft minimum never exceeds the hard one', () => {
    for (const [a, b] of [[0.9, 0.91], [0.9, 0.9], [0.5, 0.9], [0.92, 0.88]]) {
      expect(softMin(a, b, 0.05)).toBeLessThanOrEqual(Math.min(a, b));
      expect(softMin(a, b, 0.05)).toBeGreaterThan(Math.min(a, b) - 0.0126);
    }
  });
});

describe('ankle bones', () => {
  it('sit where the gait puts the ankle, under each knee', () => {
    const bind = (i: number): number => (i < 0 ? 0 : SKELETON[i][3] + bind(SKELETON[i][1]));
    for (const [foot, shin, leg] of [[BONE.footL, BONE.shinL, BONE.legL], [BONE.footR, BONE.shinR, BONE.legR]] as const) {
      expect(SKELETON[foot][1]).toBe(shin);
      expect(bind(foot)).toBeCloseTo(FOOT.ankleY, 9);
      expect(bind(leg)).toBeCloseTo(HIP_Y, 9);
      expect(-SKELETON[shin][3]).toBeCloseTo(THIGH, 9);
      expect(ANKLE_DROP).toBeCloseTo(SHIN_TO_ANKLE, 9);
    }
  });

  it('carry the boots: soles move with the foot, the shaft with the shin', () => {
    for (const v of [...CHARACTER_VARIANTS.guard, ...CHARACTER_VARIANTS.target]) {
      const g = buildCharacter(v);
      const pos = g.attributes.position;
      const idx = g.attributes.skinIndex;
      const wt = g.attributes.skinWeight;
      let soles = 0;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        let foot = 0;
        for (let k = 0; k < 4; k++) {
          const b = idx.getComponent(i, k);
          if (b === BONE.footL || b === BONE.footR) foot += wt.getComponent(i, k);
        }
        if (y < 0.03) {
          soles++;
          expect(foot).toBeCloseTo(1, 5);
        }
        if (y > 0.2) expect(foot).toBe(0);
      }
      expect(soles).toBeGreaterThan(20);
      g.dispose();
    }
  });
});

describe('standing', () => {
  it('stands tall with nearly straight knees, whichever phase the walk stopped at', () => {
    const g = gaitParams(1.3);
    const sol: LegSolution = { thighX: 0, thighZ: 0, knee: 0, reach: 0 };
    for (const p of [0, 0.2, 0.45, 0.6, 0.9]) {
      const pose = gaitPose(p, g, 0, createGaitPose());
      expect(pose.hipY).toBeGreaterThan(HIP_Y - 0.006);
      solveLeg(pose.left.x + 0.095, pose.left.y - pose.hipY, pose.left.z, THIGH, SHIN_TO_ANKLE, sol);
      expect(-sol.knee * DEG).toBeLessThan(8);
    }
  });
});
