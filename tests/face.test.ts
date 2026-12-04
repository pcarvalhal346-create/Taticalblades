import { describe, expect, it } from 'vitest';
import { BONE, buildCharacter, CHARACTER_VARIANTS, EYE, SKELETON } from '../src/scenes/mission/characters/CharacterGenerator';
import { MAT } from '../src/scenes/mission/characters/BodyBuilder';
import { blinkAt, hash01, lidAngle, LID_CLOSED, LID_OPEN, saccadeAt } from '../src/scenes/mission/characters/faceMotion';

const variants = [...CHARACTER_VARIANTS.guard, ...CHARACTER_VARIANTS.target];

describe('figure faces: geometry', () => {
  it('hangs the eyes and lids from the head at the eye centres', () => {
    expect(SKELETON.length).toBe(18);
    for (const name of ['eyeL', 'eyeR', 'lidL', 'lidR'] as const) {
      const [n, parent, x, y, z] = SKELETON[BONE[name]];
      expect(n).toBe(name);
      expect(parent).toBe(BONE.head);
      expect(Math.abs(x)).toBeCloseTo(EYE.x, 9);
      // Head bone at hips (0.94) + 0.61.
      expect(y + 1.55).toBeCloseTo(EYE.y, 9);
      expect(z).toBe(EYE.z);
    }
  });

  it('skins every vertex to valid bones, the eyes and upper lids to their own', () => {
    for (const v of variants) {
      const g = buildCharacter(v);
      const idx = g.attributes.skinIndex;
      const wt = g.attributes.skinWeight;
      const mat = g.attributes.aMat;
      let eyes = 0;
      for (let i = 0; i < idx.count; i++) {
        let s = 0;
        for (let c = 0; c < 4; c++) {
          expect(idx.getComponent(i, c)).toBeLessThan(SKELETON.length);
          s += wt.getComponent(i, c);
        }
        expect(s).toBeCloseTo(1, 5);
        if (mat.getX(i) === MAT.eye) {
          eyes++;
          expect([BONE.eyeL, BONE.eyeR]).toContain(idx.getComponent(i, 0));
        }
      }
      expect(eyes).toBeGreaterThan(0);
    }
  });

  it('keeps the front of each eye in front of the face around it', () => {
    for (const v of variants) {
      const g = buildCharacter(v);
      const pos = g.attributes.position;
      const idx = g.attributes.skinIndex;
      for (const s of [-1, 1]) {
        const frontZ = EYE.z - EYE.radius;
        let checked = 0;
        for (let i = 0; i < pos.count; i++) {
          if (idx.getComponent(i, 0) !== BONE.head) continue;
          // Head-bone geometry (face, lower lid, brows) right over the pupil would hide it.
          if (Math.abs(pos.getX(i) - s * EYE.x) > 0.004 || Math.abs(pos.getY(i) - EYE.y) > 0.0025) continue;
          if (pos.getZ(i) > 0) continue;
          checked++;
          expect(pos.getZ(i)).toBeGreaterThan(frontZ);
        }
        // The socket floor sits right behind the pupil.
        expect(checked).toBeGreaterThan(0);
      }
    }
  });

  it('leaves the pupil uncovered when open and meets the lower lid when closed', () => {
    // Angle of the upper lid edge from the top of the eye, at the front, for a lid rotation.
    const upper = (rot: number) => Math.acos(EYE.upperEdge) - rot;
    const lower = Math.acos(EYE.lowerEdge);
    expect(upper(LID_OPEN)).toBeLessThan(Math.PI / 2);
    expect(lower).toBeGreaterThan(Math.PI / 2 + EYE.pupil * 0.5);
    expect(upper(LID_CLOSED)).toBeGreaterThan(lower);
    // Looking down, the lid follows but the eye stays open; closing always reaches the lower lid.
    expect(upper(lidAngle(0, 0, -0.22))).toBeLessThan(lower);
    expect(upper(lidAngle(1, 1, 0.22))).toBeGreaterThan(lower);
    expect(lidAngle(0, 1, 0)).toBeGreaterThan(lidAngle(0, 0, 0));
  });
});

describe('figure faces: motion', () => {
  it('hashes deterministically into 0…1', () => {
    for (let k = -5; k < 50; k++) {
      const h = hash01(k, 3.7);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      expect(hash01(k, 3.7)).toBe(h);
    }
  });

  it('blinks about once per window, briefly, and differently per seed', () => {
    const blinks = (seed: number) => {
      let n = 0;
      let closedFor = 0;
      let was = false;
      for (let t = 0; t < 84; t += 1 / 240) {
        const b = blinkAt(t, seed);
        expect(b).toBeGreaterThanOrEqual(0);
        expect(b).toBeLessThanOrEqual(1);
        const shut = b > 0.5;
        if (shut && !was) n++;
        if (shut) closedFor += 1 / 240;
        was = shut;
      }
      return { n, closedFor };
    };
    const a = blinks(12.3);
    expect(a.n).toBeGreaterThanOrEqual(19);
    expect(a.n).toBeLessThanOrEqual(21);
    // Shut for well under a fifth of a second per blink.
    expect(a.closedFor / a.n).toBeLessThan(0.15);
    // Two figures do not blink in step.
    let same = 0;
    for (let t = 0; t < 84; t += 0.05) if (blinkAt(t, 12.3) > 0.5 && blinkAt(t, 401.9) > 0.5) same++;
    expect(same).toBeLessThan(5);
  });

  it('holds a fixation, then jumps quickly and stays within range', () => {
    const g = { yaw: 0, pitch: 0 };
    let jumps = 0;
    let last = 0;
    for (let t = 0; t < 32; t += 0.01) {
      saccadeAt(t, 7.5, g);
      expect(Math.abs(g.yaw)).toBeLessThanOrEqual(0.3);
      expect(Math.abs(g.pitch)).toBeLessThanOrEqual(0.07);
      if (Math.abs(g.yaw - last) > 0.002) jumps++;
      last = g.yaw;
    }
    // About 20 fixations in 32 s, each jump spread over a few samples.
    expect(jumps).toBeGreaterThan(20);
    expect(jumps).toBeLessThan(20 * 7);
    // Same time and seed, same gaze.
    const a = { yaw: 0, pitch: 0 };
    const b = { yaw: 0, pitch: 0 };
    saccadeAt(12.345, 7.5, a);
    saccadeAt(12.345, 7.5, b);
    expect(a).toEqual(b);
  });
});

describe('figure realism: gear and baked occlusion', () => {
  it('bakes occlusion: open surfaces stay lit, a crease between two surfaces darkens', async () => {
    const { bakeCavity } = await import('../src/scenes/mission/characters/BodyBuilder');
    // A floor grid (normals up) and a wall rising from its middle (normals toward −x).
    const pos: number[] = [];
    const nrm: number[] = [];
    for (let i = 0; i <= 20; i++)
      for (let k = 0; k <= 20; k++) {
        pos.push(-0.2 + i * 0.02, 0, -0.2 + k * 0.02);
        nrm.push(0, 1, 0);
      }
    for (let j = 1; j <= 10; j++)
      for (let k = 0; k <= 20; k++) {
        pos.push(0.1, j * 0.02, -0.2 + k * 0.02);
        nrm.push(-1, 0, 0);
      }
    const ao = bakeCavity(pos, nrm);
    const at = (x: number, z: number) => {
      let best = 0;
      let d = Infinity;
      for (let i = 0; i < 21 * 21; i++) {
        const e = Math.hypot(pos[i * 3] - x, pos[i * 3 + 2] - z);
        if (e < d) [d, best] = [e, i];
      }
      return ao[best];
    };
    expect(at(-0.18, 0)).toBeGreaterThan(0.97); // open floor, far from the wall
    expect(at(0.08, 0)).toBeLessThan(0.8); // floor at the foot of the wall
    for (const v of ao) {
      expect(v).toBeGreaterThanOrEqual(0.35);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('gives every figure baked occlusion and stays within the triangle budget', () => {
    for (const v of variants) {
      const g = buildCharacter(v);
      const ao = g.attributes.aAo;
      expect(ao.count).toBe(g.attributes.position.count);
      let dark = 0;
      for (let i = 0; i < ao.count; i++) if (ao.getX(i) < 0.7) dark++;
      // Creases exist, but most of the surface is open.
      expect(dark).toBeGreaterThan(0);
      expect(dark / ao.count).toBeLessThan(0.4);
      expect(g.index!.count / 3).toBeLessThan(18000);
      g.dispose();
    }
  });

  it('dresses a suit with a bare head: no tactical webbing, hair on the crown, skin at the neck', () => {
    const spec = { ...CHARACTER_VARIANTS.guard[0], outfit: 'suit' as const, headGear: 'bare' as const, vest: false, goggles: false };
    const g = buildCharacter(spec);
    const pos = g.attributes.position;
    const mat = g.attributes.aMat;
    let molle = 0;
    let crownHair = 0;
    let neckSkin = 0;
    for (let i = 0; i < pos.count; i++) {
      const m = mat.getX(i);
      const y = pos.getY(i);
      if (m === MAT.molle) molle++;
      if (m === MAT.hair && y > 1.74) crownHair++;
      if (m === MAT.skin && y > 1.555 && y < 1.585 && Math.hypot(pos.getX(i), pos.getZ(i)) < 0.07) neckSkin++;
    }
    expect(molle).toBe(0);
    expect(crownHair).toBeGreaterThan(20);
    expect(neckSkin).toBeGreaterThan(0);
    expect(g.index!.count / 3).toBeLessThan(18000);
    g.dispose();
  });

  it('covers the neck of masked figures with the balaclava, not bare skin', () => {
    for (const v of variants) {
      const g = buildCharacter(v);
      const pos = g.attributes.position;
      const mat = g.attributes.aMat;
      let neck = 0;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < 1.555 || y > 1.585 || Math.hypot(pos.getX(i), pos.getZ(i)) > 0.07) continue;
        if (mat.getX(i) === MAT.skin) neck++;
      }
      if (v.headGear === 'beanie') expect(neck).toBeGreaterThan(0);
      else expect(neck).toBe(0);
      g.dispose();
    }
  });
});
