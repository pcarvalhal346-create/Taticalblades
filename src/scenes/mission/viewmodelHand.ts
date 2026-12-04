import { Bone, CatmullRomCurve3, Group, Skeleton, SkinnedMesh, Vector3, type BufferGeometry, type Material } from 'three';
import type { KnifeShape } from '../../game/mission/knives';
import { BodyBuilder, MAT, type Weights } from './characters/BodyBuilder';

/**
 * The first-person gloved hand, built around the knife's handle in knife
 * space (handle along Z with the pommel at +Z, blade toward −Z, edge −Y) and
 * skinned so the fingers can move:
 *  - four fingers with two joints each (knuckle, then the middle joints
 *    together) and a thumb with two, eleven bones in all;
 *  - forward grip: the index finger by the guard, the thumb over the fingers
 *    or, for knives that ask for it, resting along the spine;
 *  - reverse grip: the hand is turned so the index finger and the thumb are
 *    at the pommel, and with a finger ring the index finger goes through it.
 * Placement is visual only (a game pose, not instruction).
 */

/** Finger ring size (knife space). Large enough for a gloved finger. */
export const RING_RADIUS = 0.017;
export const RING_TUBE = 0.0035;

export interface HandRig {
  /** Add to the knife group. */
  root: Group;
  mesh: SkinnedMesh;
  /** Per finger (index → little): [knuckle, middle joints]. */
  fingers: Array<[Bone, Bone]>;
  thumb: [Bone, Bone];
  /** Axis the thumb lifts around ('z' over the fingers, 'x' along the spine). */
  thumbAxis: 'x' | 'z';
  /** The index finger is through a ring and barely opens. */
  ringIndex: boolean;
}

/** Arc-length fraction (0…1) of each control point along a centripetal Catmull-Rom path. */
export function controlPointFractions(points: readonly Vector3[], divisions = 200): number[] {
  const curve = new CatmullRomCurve3(points.map((p) => p.clone()), false, 'centripetal');
  const lengths = curve.getLengths(divisions);
  const total = lengths[lengths.length - 1] || 1;
  return points.map((_, i) => lengths[Math.round((i / (points.length - 1)) * divisions)] / total);
}

/**
 * Skin weights along a finger: the palm end follows the hand, then the
 * knuckle bone, then the middle-joint bone, with short blends at each joint.
 */
export function fingerWeights(uKnuckle: number, uMiddle: number, knuckleBone: number, middleBone: number, blend = 0.06): (u: number) => Weights {
  const mix = (u: number, at: number, a: number, b: number): Weights | null => {
    const t = (u - (at - blend)) / (2 * blend);
    if (t <= 0 || t >= 1) return null;
    const s = t * t * (3 - 2 * t);
    return [
      [a, 1 - s],
      [b, s],
    ];
  };
  return (u) => {
    if (u < uKnuckle - blend) return [[0, 1]];
    const k = mix(u, uKnuckle, 0, knuckleBone);
    if (k) return k;
    if (u < uMiddle - blend) return [[knuckleBone, 1]];
    const m = mix(u, uMiddle, knuckleBone, middleBone);
    if (m) return m;
    return [[middleBone, 1]];
  };
}

export function buildHand(shape: KnifeShape, material: Material, gloveColor: string, track: (g: BufferGeometry) => void): HandRig {
  const half = shape.handleLength / 2;
  const r = shape.handleRadius;
  const reverse = shape.grip === 'reverse';
  const ringIndex = shape.ring && reverse;
  const thumbSpine = shape.thumb === 'spine' && !reverse;
  const gripLength = Math.min(shape.handleLength - 0.01, 0.092);
  const W: Weights = [[0, 1]];
  const gb = new BodyBuilder();
  const around = (a: number, rad: number, z: number) => new Vector3(Math.cos(a) * rad, Math.sin(a) * rad, z);

  // Bones: 0 root; 1+2i knuckle and 2+2i middle of finger i; 9, 10 thumb.
  const bones: Bone[] = [new Bone()];
  const fingers: Array<[Bone, Bone]> = [];
  const joint = (parent: Bone, at: Vector3, parentAt: Vector3): Bone => {
    const b = new Bone();
    b.position.copy(at).sub(parentAt);
    parent.add(b);
    bones.push(b);
    return b;
  };
  const origin = new Vector3();

  // In the hand's own frame (turned for a reverse grip), the index side is −Z.
  const handleFingers = ringIndex ? 3 : 4;
  const gap = gripLength / handleFingers;
  for (let i = 0; i < 4; i++) {
    const ft = 0.0098 - i * 0.0006;
    let points: Vector3[];
    let radii: number[];
    if (ringIndex && i === 0) {
      // Through the ring beyond the pommel, then curled down around its far side.
      const zr = -(half + RING_RADIUS - 0.001);
      const rf = (RING_RADIUS - RING_TUBE) * 0.82;
      points = [new Vector3(r + 0.026, 0.006, zr + 0.01), new Vector3(r + 0.012, 0.001, zr), new Vector3(0, 0, zr), new Vector3(-0.016, -0.004, zr), new Vector3(-0.019, -0.017, zr + 0.001)];
      radii = [ft * 1.1, rf, rf, rf * 0.97, rf * 0.88];
    } else {
      const slot = ringIndex ? i - 1 : i;
      const z = -half + 0.008 + gap * (slot + 0.5);
      const rf = r + ft * 0.95;
      // Index finger reaches furthest; the little finger is shorter.
      const tipA = -2.9 + i * 0.08;
      const zt = z - 0.003 + i * 0.001;
      points = [around(0.3, r + 0.028, z + 0.002), around(-0.42, r + 0.021, z), around(-1.6, rf + 0.0015, z), around(-2.55, rf + 0.0005, zt), around(tipA, rf - 0.0008, zt)];
      radii = [ft * 1.12, ft * 1.16, ft * 1.04, ft * 0.97, ft * 0.86];
    }
    const u = controlPointFractions(points);
    // Knuckle at the second point; middle joints at the third (the bend after the ring).
    const middleAt = ringIndex && i === 0 ? 3 : 2;
    const knuckle = joint(bones[0], points[1], origin);
    const middle = joint(knuckle, points[middleAt], points[1]);
    fingers.push([knuckle, middle]);
    gb.sweep(points, radii, { color: gloveColor, mat: MAT.leather, segments: 10, samples: 16, w: fingerWeights(u[1], u[middleAt], bones.length - 2, bones.length - 1), roundEnd: true, capStart: true });
  }

  // Back of the hand: a flattened shell over the metacarpals, to the wrist.
  const backScale = reverse ? new Vector3(0.7, 0.82, 0.9) : new Vector3(1, 1, 1);
  const backZ = ringIndex ? -half + 0.004 + gripLength / 2 : -half + 0.012 + gripLength / 2;
  gb.ellipsoid(
    new Vector3(r + (reverse ? 0.012 : 0.017), 0.004, backZ),
    new Vector3(0.012 * backScale.x, (r + 0.013) * backScale.y, (gripLength / 2 + 0.014) * backScale.z),
    10,
    16,
    W,
    () => ({ color: gloveColor, mat: MAT.leather }),
    (_u, d) => {
      // Flatter on the outside, rounder toward the knuckle ridge.
      if (d.x > 0) d.x *= 0.8;
    },
  );
  if (!reverse) {
    // Heel of the palm against the pommel side of the handle.
    gb.ellipsoid(new Vector3(r * 0.4 + 0.012, 0.002, half - 0.012), new Vector3(0.0135, r + 0.009, 0.021), 8, 14, W, () => ({ color: gloveColor, mat: MAT.leather }));
  }
  // Base of the thumb (thenar) and the web between thumb and index finger.
  gb.ellipsoid(
    new Vector3(r * 0.45, r + 0.003, -half + 0.012 + gripLength * 0.58),
    new Vector3(0.0175, 0.0115, gripLength * 0.4),
    10,
    16,
    W,
    () => ({ color: gloveColor, mat: MAT.leather }),
    (_u, d) => {
      if (d.y < 0) d.y *= 0.5;
    },
  );
  // Thumb: over the index finger across the handle, or along the spine.
  const thumbPoints = thumbSpine
    ? [new Vector3(r * 0.6, r + 0.007, -half + 0.05), new Vector3(r * 0.25, r + 0.009, -half + 0.026), new Vector3(0.001, r + 0.008, -half + 0.002), new Vector3(0, Math.max(r, 0.013) + 0.006, -half - 0.02)]
    : [new Vector3(r * 0.75, r + 0.006, -half + 0.045), new Vector3(r * 0.35, r + 0.007, -half + 0.03), new Vector3(-r * 0.25, r + 0.006, -half + 0.02), new Vector3(-r * 0.85, r * 0.55, -half + 0.016)];
  const tu = controlPointFractions(thumbPoints);
  const thumbBase = joint(bones[0], thumbPoints[0], origin);
  const thumbTip = joint(thumbBase, thumbPoints[2], thumbPoints[0]);
  gb.sweep(thumbPoints, [0.0114, 0.0106, 0.0097, 0.0088], {
    color: gloveColor,
    mat: MAT.leather,
    segments: 10,
    samples: 12,
    w: fingerWeights(tu[0] + 0.08, tu[2], bones.length - 2, bones.length - 1),
    roundEnd: true,
    capStart: true,
  });

  const geo = gb.build();
  track(geo);
  const mesh = new SkinnedMesh(geo, material);
  mesh.name = 'vm_hand';
  mesh.frustumCulled = false;
  mesh.add(bones[0]);
  mesh.updateMatrixWorld(true);
  mesh.bind(new Skeleton(bones));
  const root = new Group();
  root.name = 'vm_handFrame';
  root.add(mesh);
  // Reverse grip: the same hand turned end for end around the handle.
  if (reverse) root.rotation.y = Math.PI;
  return { root, mesh, fingers, thumb: [thumbBase, thumbTip], thumbAxis: thumbSpine ? 'x' : 'z', ringIndex };
}

/**
 * Pose the fingers: `open[i]` 0 = gripping (the modelled pose) … 1 = open,
 * `thumbLift` 0 … 1. Opening swings each finger away from the handle about
 * its knuckle; joints never close past the grip, so nothing sinks into it.
 */
export function poseHand(h: HandRig, open: readonly number[], thumbLift: number): void {
  for (let i = 0; i < 4; i++) {
    const o = Math.max(0, Math.min(1, open[i])) * (h.ringIndex && i === 0 ? 0.3 : 1);
    h.fingers[i][0].rotation.z = o * 0.5;
    h.fingers[i][1].rotation.z = o * 0.55;
  }
  const t = Math.max(0, Math.min(1, thumbLift));
  if (h.thumbAxis === 'z') {
    h.thumb[0].rotation.z = -t * 0.45;
    h.thumb[1].rotation.z = -t * 0.35;
  } else {
    h.thumb[0].rotation.x = t * 0.35;
    h.thumb[1].rotation.x = t * 0.3;
  }
}
