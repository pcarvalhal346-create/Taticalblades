import { describe, expect, it } from 'vitest';
import { MeshBasicMaterial, Vector3 } from 'three';
import { KNIVES } from '../src/data/knives';
import { validateKnife } from '../src/game/mission/knives';
import { buildHand, controlPointFractions, fingerWeights, poseHand, RING_RADIUS, RING_TUBE } from '../src/scenes/mission/viewmodelHand';

const knife = (id: string) => KNIVES.find((k) => k.id === id)!;

describe('viewmodel hand', () => {
  it('measures control points along the path from 0 to 1', () => {
    const u = controlPointFractions([new Vector3(0, 0, 0), new Vector3(1, 0, 0), new Vector3(3, 0, 0), new Vector3(4, 0, 0)]);
    expect(u[0]).toBe(0);
    expect(u[3]).toBeCloseTo(1, 6);
    for (let i = 1; i < u.length; i++) expect(u[i]).toBeGreaterThan(u[i - 1]);
  });

  it('weights a finger to the hand, then the knuckle, then the middle joints', () => {
    const w = fingerWeights(0.3, 0.65, 1, 2);
    const sum = (ws: ReadonlyArray<readonly [number, number]>) => ws.reduce((s, [, v]) => s + v, 0);
    for (let u = 0; u <= 1; u += 0.01) expect(sum(w(u))).toBeCloseTo(1, 9);
    expect(w(0)).toEqual([[0, 1]]);
    expect(w(0.45)).toEqual([[1, 1]]);
    expect(w(1)).toEqual([[2, 1]]);
    // Blends only between neighbouring bones.
    expect(w(0.3).map(([b]) => b)).toEqual([0, 1]);
    expect(w(0.65).map(([b]) => b)).toEqual([1, 2]);
  });

  it('skins every knife hand to its eleven bones', () => {
    for (const k of KNIVES) {
      const h = buildHand(k.shape, new MeshBasicMaterial(), '#222222', () => undefined);
      expect(h.mesh.skeleton.bones.length).toBe(11);
      const idx = h.mesh.geometry.attributes.skinIndex;
      const wt = h.mesh.geometry.attributes.skinWeight;
      for (let i = 0; i < idx.count; i++) {
        let s = 0;
        for (let c = 0; c < 4; c++) {
          expect(idx.getComponent(i, c)).toBeLessThan(11);
          s += wt.getComponent(i, c);
        }
        expect(s).toBeCloseTo(1, 5);
      }
      expect(h.ringIndex).toBe(k.shape.ring && k.shape.grip === 'reverse');
      expect(h.thumbAxis).toBe(k.shape.thumb === 'spine' ? 'x' : 'z');
    }
  });

  it('threads the karambit index finger through the ring without touching it', () => {
    const shape = knife('karambit').shape;
    const h = buildHand(shape, new MeshBasicMaterial(), '#222222', () => undefined);
    const pos = h.mesh.geometry.attributes.position;
    const idx = h.mesh.geometry.attributes.skinIndex;
    // Hand frame: the ring sits at −Z beyond the pommel (the frame turns it to +Z).
    const zr = -(shape.handleLength / 2 + RING_RADIUS - 0.001);
    let crossing = 0;
    for (let i = 0; i < pos.count; i++) {
      // Index finger vertices: knuckle (1) or middle (2) bones.
      const b = idx.getComponent(i, 0);
      if (b !== 1 && b !== 2) continue;
      const x = pos.getX(i);
      if (Math.abs(x) > RING_TUBE) continue;
      crossing++;
      // In the ring's plane, the finger stays inside the hole.
      const d = Math.hypot(pos.getY(i), pos.getZ(i) - zr);
      expect(d).toBeLessThan(RING_RADIUS - RING_TUBE);
    }
    expect(crossing).toBeGreaterThan(0);
    expect(h.root.rotation.y).toBeCloseTo(Math.PI, 9);
  });

  it('opens the fingers away from the handle and never closes past the grip', () => {
    const h = buildHand(knife('tanto').shape, new MeshBasicMaterial(), '#222222', () => undefined);
    poseHand(h, [0, 0, 0, 0], 0);
    for (const [a, b] of h.fingers) {
      expect(a.rotation.z).toBe(0);
      expect(b.rotation.z).toBe(0);
    }
    poseHand(h, [1, 1, 1, 1], 1);
    for (const [a, b] of h.fingers) {
      expect(a.rotation.z).toBeGreaterThan(0);
      expect(b.rotation.z).toBeGreaterThan(0);
    }
    expect(h.thumb[0].rotation.x).toBeGreaterThan(0);
    poseHand(h, [-2, -2, -2, -2], -1);
    for (const [a] of h.fingers) expect(a.rotation.z).toBe(0);
  });

  it('only allows a thumb on the spine with a forward grip', () => {
    const k = knife('karambit');
    expect(validateKnife({ ...k, shape: { ...k.shape, thumb: 'spine' } })).toContain('karambit: a thumb on the spine needs a forward grip');
    for (const kn of KNIVES) expect(validateKnife(kn)).toEqual([]);
  });
});
