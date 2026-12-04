import { describe, expect, it } from 'vitest';
import { Bone, Group } from 'three';
import type { Solid } from '../src/game/mission/geometry';
import { SKELETON } from '../src/scenes/mission/characters/CharacterGenerator';
import { PARTICLES, Ragdoll, RP, solidsNear, type RagdollWorld } from '../src/scenes/mission/ragdoll';
import { bonesFromJoints, jointsFromBones } from '../src/scenes/mission/ragdollPose';

function figure(x = 3, z = -2, yaw = 0.7, scale = 1.03) {
  const root = new Group();
  root.position.set(x, 0, z);
  root.rotation.y = yaw;
  const space = new Group();
  space.scale.setScalar(scale);
  root.add(space);
  const bones = SKELETON.map(([name, , bx, by, bz]) => {
    const b = new Bone();
    b.name = name;
    b.position.set(bx, by, bz);
    return b;
  });
  SKELETON.forEach(([, parent], i) => (parent >= 0 ? bones[parent] : space).add(bones[i]));
  root.updateMatrixWorld(true);
  return { root, space, bones };
}

const flat: RagdollWorld = { solids: [], ground: () => 0 };

function standing(scale = 1) {
  const f = figure(0, 0, 0, scale);
  const j = new Float64Array(PARTICLES * 3);
  jointsFromBones(f.bones, j);
  return j;
}

function run(r: Ragdoll, seconds: number) {
  for (let t = 0; t < seconds; t += 1 / 60) r.update(1 / 60);
}

describe('ragdoll pose mapping', () => {
  it('maps the bind pose to particles and back to the same bones', () => {
    const f = figure();
    const j = new Float64Array(PARTICLES * 3);
    jointsFromBones(f.bones, j);
    bonesFromJoints(j, f.space, f.bones);
    f.root.updateMatrixWorld(true);
    const again = new Float64Array(PARTICLES * 3);
    jointsFromBones(f.bones, again);
    for (let i = 0; i < j.length; i++) expect(again[i]).toBeCloseTo(j[i], 6);
    for (const name of ['hips', 'chest', 'head', 'legL', 'shinL', 'armR', 'foreR']) {
      const b = f.bones.find((x) => x.name === name)!;
      expect(Math.abs(b.quaternion.w)).toBeCloseTo(1, 6);
    }
  });

  it('follows a moved ragdoll: every joint lands on its particle', () => {
    const f = figure(0, 0, 0.4);
    const j = new Float64Array(PARTICLES * 3);
    jointsFromBones(f.bones, j);
    const r = new Ragdoll(j, 1, flat);
    r.push(RP.shL, 0, 0, -2);
    r.push(RP.shR, 0, 0, -2);
    run(r, 3);
    bonesFromJoints(r.pos, f.space, f.bones);
    f.root.updateMatrixWorld(true);
    const back = new Float64Array(PARTICLES * 3);
    jointsFromBones(f.bones, back);
    // The torso is rigid and the limbs keep their lengths, so the skeleton can match the particles.
    for (let i = 0; i < PARTICLES; i++) {
      const d = Math.hypot(back[i * 3] - r.pos[i * 3], back[i * 3 + 1] - r.pos[i * 3 + 1], back[i * 3 + 2] - r.pos[i * 3 + 2]);
      // The neck has a little give, and the head bone only aims at its particle.
      expect(d).toBeLessThan(i === RP.head ? 0.045 : 0.03);
    }
  });
});

describe('ragdoll physics', () => {
  it('falls, comes to rest on the ground and goes to sleep', () => {
    const r = new Ragdoll(standing(), 1, flat);
    r.push(RP.shL, 0, 0, -1.5);
    r.push(RP.shR, 0, 0, -1.5);
    r.push(RP.head, 0, 0, -1.5);
    run(r, 4);
    expect(r.asleep).toBe(true);
    // Lying down: the head is near the ground and forward of the feet.
    expect(r.pos[RP.head * 3 + 1]).toBeLessThan(0.3);
    expect(r.pos[RP.head * 3 + 2]).toBeLessThan(-0.6);
    for (let i = 0; i < PARTICLES; i++) expect(r.pos[i * 3 + 1]).toBeGreaterThanOrEqual(0.04);
  });

  it('keeps bone lengths through the fall', () => {
    const j = standing();
    const r = new Ragdoll(j, 1, flat);
    const len = (p: ArrayLike<number>, a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
    const pairs = [
      [RP.hipL, RP.kneeL],
      [RP.kneeL, RP.ankleL],
      [RP.shR, RP.elbowR],
      [RP.elbowR, RP.wristR],
      [RP.hipL, RP.shR],
      [RP.shL, RP.shR],
    ];
    const rest = pairs.map(([a, b]) => len(j, a, b));
    r.push(RP.head, 0.4, 0, 1.8);
    for (let t = 0; t < 3; t += 1 / 30) {
      r.update(1 / 30);
      pairs.forEach(([a, b], i) => expect(Math.abs(len(r.pos, a, b) - rest[i])).toBeLessThan(0.02));
    }
  });

  it('never bends a knee backward or an elbow the wrong way', () => {
    const r = new Ragdoll(standing(), 1, flat);
    // A hard shove backward with the feet kicked forward (a sweep).
    r.push(RP.head, 0, 0, 2.5);
    r.push(RP.ankleL, 0, 0.5, -3);
    r.push(RP.ankleR, 0, 0.5, -3);
    for (let t = 0; t < 3; t += 1 / 60) {
      r.update(1 / 60);
      const p = r.pos;
      const sub = (a: number, b: number) => [p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]];
      const side = sub(RP.hipR, RP.hipL);
      const up = [(p[6] + p[9] - p[0] - p[3]) / 2, (p[7] + p[10] - p[1] - p[4]) / 2, (p[8] + p[11] - p[2] - p[5]) / 2];
      const fwd = [-(side[1] * up[2] - side[2] * up[1]), -(side[2] * up[0] - side[0] * up[2]), -(side[0] * up[1] - side[1] * up[0])];
      const fl = Math.hypot(...fwd);
      const off = (root: number, mid: number, end: number) =>
        [0, 1, 2].reduce((s, c) => s + (p[mid * 3 + c] - (p[root * 3 + c] + p[end * 3 + c]) / 2) * fwd[c], 0) / fl;
      expect(off(RP.hipL, RP.kneeL, RP.ankleL)).toBeGreaterThan(-0.01);
      expect(off(RP.hipR, RP.kneeR, RP.ankleR)).toBeGreaterThan(-0.01);
      expect(off(RP.shL, RP.elbowL, RP.wristL)).toBeLessThan(0.01);
    }
  });

  it('stops against a wall instead of passing through it', () => {
    const wall: Solid = { minX: -2, maxX: 2, minZ: -0.75, maxZ: -0.55, height: 2.6 };
    const r = new Ragdoll(standing(), 1, { solids: [wall], ground: () => 0 });
    r.push(RP.shL, 0, 0, -2);
    r.push(RP.shR, 0, 0, -2);
    r.push(RP.head, 0, 0, -2);
    run(r, 5);
    for (let i = 0; i < PARTICLES; i++) expect(r.pos[i * 3 + 2]).toBeGreaterThan(-0.56);
    // It slid down the wall rather than balancing upright.
    expect(r.pos[RP.head * 3 + 1]).toBeLessThan(1.5);
  });

  it('drapes over a low crate', () => {
    const crate: Solid = { minX: -1, maxX: 1, minZ: -1.6, maxZ: -0.6, height: 0.6 };
    const r = new Ragdoll(standing(), 1, { solids: [crate], ground: () => 0 });
    r.push(RP.head, 0, 0, -2.2);
    r.push(RP.shL, 0, 0, -2.2);
    r.push(RP.shR, 0, 0, -2.2);
    run(r, 5);
    const head = [r.pos[RP.head * 3], r.pos[RP.head * 3 + 1], r.pos[RP.head * 3 + 2]];
    // Nothing inside the crate.
    for (let i = 0; i < PARTICLES; i++) {
      const [x, y, z] = [r.pos[i * 3], r.pos[i * 3 + 1], r.pos[i * 3 + 2]];
      expect(x > crate.minX && x < crate.maxX && z > crate.minZ && z < crate.maxZ && y < crate.height).toBe(false);
    }
    expect(head[1]).toBeGreaterThan(0.5);
  });

  it('is deterministic and independent of the frame rate', () => {
    const play = (fps: number) => {
      const r = new Ragdoll(standing(), 1, flat);
      r.push(RP.head, 0.6, 0, -1.6);
      for (let t = 0; t < 3; t += 1 / fps) r.update(1 / fps);
      return Array.from(r.pos);
    };
    expect(play(60)).toEqual(play(60));
    const a = play(30);
    const b = play(120);
    for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(0.05);
  });

  it('moves with a carried body and settles again', () => {
    const r = new Ragdoll(standing(), 1, flat);
    r.push(RP.head, 0, 0, -1.5);
    run(r, 4);
    expect(r.asleep).toBe(true);
    const x0 = r.pos[0];
    r.translate(2, 1);
    expect(r.asleep).toBe(false);
    expect(r.pos[0]).toBeCloseTo(x0 + 2, 9);
    run(r, 3);
    expect(r.asleep).toBe(true);
  });

  it('collects nearby solids and leaves water to the ground', () => {
    const solids = [
      { minX: 0, maxX: 1, minZ: 0, maxZ: 1, height: 2 },
      { minX: 50, maxX: 51, minZ: 0, maxZ: 1, height: 2 },
      { minX: -3, maxX: 3, minZ: 2, maxZ: 4, height: 0.4, kind: 'water' },
    ];
    expect(solidsNear(solids, 0.5, 0.5, 3)).toHaveLength(1);
  });
});
