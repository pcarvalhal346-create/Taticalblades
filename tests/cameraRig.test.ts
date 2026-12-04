import { describe, expect, it } from 'vitest';
import { CameraRig, damp, smoothDamp } from '../src/scenes/mission/CameraRig';

const walk = (rig: CameraRig, seconds: number, dt: number, speed: number, motion: number, eye = 1.62) => {
  let x = 0;
  let o = rig.update({ dt: 0, x, z: 0, yaw: 0, speed: 0, running: false, eyeTarget: eye, motion });
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    o = rig.update({ dt, x, z: -speed * (t + dt), yaw: 0, speed, running: speed > 4, eyeTarget: eye, motion });
  }
  return o;
};

describe('camera rig', () => {
  it('damp and smoothDamp do not depend on the step size', () => {
    let a = 0;
    for (let i = 0; i < 60; i++) a = damp(a, 1, 5, 1 / 60);
    let b = 0;
    for (let i = 0; i < 144; i++) b = damp(b, 1, 5, 1 / 144);
    expect(a).toBeCloseTo(b, 6);
    const s1 = { v: 0 };
    const s2 = { v: 0 };
    let c = 0;
    let d = 0;
    for (let i = 0; i < 30; i++) c = smoothDamp(c, 1, s1, 0.2, 1 / 30);
    for (let i = 0; i < 240; i++) d = smoothDamp(d, 1, s2, 0.2, 1 / 240);
    expect(Math.abs(c - d)).toBeLessThan(0.01);
    expect(c).toBeGreaterThan(0.95);
  });

  it('eases the eye height into a crouch without overshoot', () => {
    const rig = new CameraRig();
    let min = Infinity;
    rig.update({ dt: 0, x: 0, z: 0, yaw: 0, speed: 0, running: false, eyeTarget: 1.62, motion: 0 });
    for (let i = 0; i < 90; i++) min = Math.min(min, rig.update({ dt: 1 / 60, x: 0, z: 0, yaw: 0, speed: 0, running: false, eyeTarget: 1.02, motion: 0 }).eyeY);
    expect(min).toBeGreaterThanOrEqual(1.02 - 1e-6);
    expect(rig.out.eyeY).toBeCloseTo(1.02, 2);
  });

  it('adds no motion when switched off, and bounded motion when on', () => {
    const off = walk(new CameraRig(), 2, 1 / 60, 2.4, 0);
    expect(off.side).toBeCloseTo(0, 9);
    expect(off.roll).toBeCloseTo(0, 9);
    expect(off.fovScale).toBe(1);
    expect(off.eyeY).toBeCloseTo(1.62, 6);
    const rig = new CameraRig();
    let maxSide = 0;
    let maxDip = 0;
    rig.update({ dt: 0, x: 0, z: 0, yaw: 0, speed: 0, running: false, eyeTarget: 1.62, motion: 1 });
    for (let i = 1; i <= 240; i++) {
      const o = rig.update({ dt: 1 / 60, x: 0, z: (-4.6 * i) / 60, yaw: 0, speed: 4.6, running: true, eyeTarget: 1.62, motion: 1 });
      maxSide = Math.max(maxSide, Math.abs(o.side));
      maxDip = Math.max(maxDip, 1.62 - o.eyeY);
    }
    expect(maxSide).toBeGreaterThan(0.005);
    expect(maxSide).toBeLessThan(0.02);
    expect(maxDip).toBeLessThan(0.03);
    expect(rig.out.fovScale).toBeGreaterThan(1.03);
    expect(rig.out.fovScale).toBeLessThan(1.05);
  });

  it('keeps the bob in step with distance, not frame rate', () => {
    const a = walk(new CameraRig(), 1.5, 1 / 30, 2.4, 1);
    const b = walk(new CameraRig(), 1.5, 1 / 120, 2.4, 1);
    expect(Math.abs(a.side - b.side)).toBeLessThan(0.002);
    expect(Math.abs(a.eyeY - b.eyeY)).toBeLessThan(0.002);
  });
});
