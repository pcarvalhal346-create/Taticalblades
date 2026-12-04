import { CapsuleGeometry, Euler, Matrix4, Quaternion, Vector3, type BufferGeometry, type ColorRepresentation } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BodyBuilder, MAT, type Ring, type Weights } from './BodyBuilder';

/**
 * Procedural human characters for missions: one continuous skinned mesh per
 * variant (a 12-bone skeleton shared by every figure), with clothing that has
 * volume (vest shells, open coats, boots with soles), gloved hands with
 * curled fingers, and head gear that hides the face (balaclava, scarf):
 * convincing faces are out of reach procedurally, so the art direction covers
 * them. Proportions follow an adult of ~1.78 m; `build` widens or narrows the
 * body. Fictional figures: no likeness of anyone.
 */

/** Bone indices (order of `SKELETON`). */
export const BONE = { body: 0, hips: 1, chest: 2, head: 3, legL: 4, shinL: 5, legR: 6, shinR: 7, armL: 8, foreL: 9, armR: 10, foreR: 11 } as const;

/** Bind pose: [name, parent index, local x, y, z]. Origin at the feet, facing −z. */
export const SKELETON: ReadonlyArray<readonly [string, number, number, number, number]> = [
  ['body', -1, 0, 0, 0],
  ['hips', 0, 0, 0.94, 0],
  ['chest', 1, 0, 0, 0],
  ['head', 2, 0, 0.61, 0],
  ['legL', 1, -0.095, -0.02, 0],
  ['shinL', 4, 0, -0.43, 0],
  ['legR', 1, 0.095, -0.02, 0],
  ['shinR', 6, 0, -0.43, 0],
  ['armL', 2, -0.215, 0.52, 0],
  ['foreL', 8, 0, -0.27, 0],
  ['armR', 2, 0.215, 0.52, 0],
  ['foreR', 10, 0, -0.27, 0],
];

export type HeadGear = 'helmet' | 'cap' | 'beanie';

export interface CharacterSpec {
  role: 'guard' | 'target';
  /** Width factor of torso and limbs (0.9 lean … 1.12 heavy). */
  build: number;
  headGear: HeadGear;
  goggles: boolean;
  vest: boolean;
  colors: {
    top: ColorRepresentation;
    legs: ColorRepresentation;
    vest: ColorRepresentation;
    gear: ColorRepresentation;
    boots: ColorRepresentation;
    gloves: ColorRepresentation;
    head: ColorRepresentation;
    skin: ColorRepresentation;
    mask: ColorRepresentation;
  };
}

/** Guard and target variants; NPCs pick one by id. */
export const CHARACTER_VARIANTS: Record<'guard' | 'target', CharacterSpec[]> = {
  guard: [
    { role: 'guard', build: 1.0, headGear: 'helmet', goggles: true, vest: true, colors: { top: '#3c4134', legs: '#3d4233', vest: '#2b2e27', gear: '#262923', boots: '#1c1b19', gloves: '#1e1f1f', head: '#33372f', skin: '#9a7b66', mask: '#1b1c1d' } },
    { role: 'guard', build: 1.08, headGear: 'cap', goggles: false, vest: true, colors: { top: '#2f3439', legs: '#2c2f33', vest: '#1d1f22', gear: '#18191b', boots: '#151515', gloves: '#1b1b1c', head: '#22252a', skin: '#7d5f4c', mask: '#191a1c' } },
    { role: 'guard', build: 0.94, headGear: 'helmet', goggles: false, vest: true, colors: { top: '#4a4537', legs: '#47433a', vest: '#5a4f3c', gear: '#4b4232', boots: '#231f1b', gloves: '#2a2724', head: '#4f4838', skin: '#b08e78', mask: '#2a2826' } },
  ],
  target: [
    { role: 'target', build: 1.02, headGear: 'beanie', goggles: false, vest: false, colors: { top: '#8d8b85', legs: '#24262a', vest: '#2a2b30', gear: '#151515', boots: '#141312', gloves: '#3e3a36', head: '#23252a', skin: '#a8846c', mask: '#4a4c50' } },
  ],
};

const smooth = (a: number, b: number, t: number) => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
/** Blend two bones along a coordinate: fully `a` above `hi`, fully `b` below `lo`. */
const blend = (a: number, b: number, lo: number, hi: number, y: number): Weights => {
  const k = smooth(lo, hi, y);
  return [
    [a, k],
    [b, 1 - k],
  ];
};

const M = new Matrix4();
const Q = new Quaternion();
const E = new Euler();
function at(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): Matrix4 {
  return M.compose(new Vector3(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), new Vector3(sx, sy, sz));
}
const box = (w: number, h: number, d: number, r: number, seg = 2): BufferGeometry => new RoundedBoxGeometry(w, h, d, seg, r);

export function buildCharacter(spec: CharacterSpec): BufferGeometry {
  const b = new BodyBuilder();
  const c = spec.colors;
  const W = spec.build;
  const guard = spec.role === 'guard';

  // ---- legs (trousers) -----------------------------------------------
  for (const s of [-1, 1]) {
    const leg = s < 0 ? BONE.legL : BONE.legR;
    const shin = s < 0 ? BONE.shinL : BONE.shinR;
    const x = (k: number) => s * k;
    const ring = (y: number, cx: number, rx: number, rz: number, extra: Partial<Ring> = {}): Ring => {
      const w: Weights = y > 0.9 ? blend(BONE.hips, leg, 0.88, 0.97, y) : blend(leg, shin, 0.44, 0.54, y);
      return { x: x(cx), y, z: 0, rx: rx * W, rz: rz * W, w, ...extra };
    };
    b.loft(
      [
        ring(1.0, 0.085, 0.095, 0.1),
        ring(0.92, 0.093, 0.094, 0.1),
        ring(0.84, 0.095, 0.088, 0.094),
        ring(0.72, 0.094, 0.08, 0.084),
        ring(0.6, 0.092, 0.07, 0.074),
        ring(0.53, 0.091, 0.061, 0.065),
        ring(0.49, 0.09, 0.059, 0.063, { front: 0.12 }),
        ring(0.45, 0.091, 0.058, 0.062),
        ring(0.38, 0.093, 0.06, 0.066, { back: 0.22 }),
        ring(0.3, 0.095, 0.057, 0.062, { back: 0.16 }),
        ring(0.2, 0.097, 0.052, 0.055),
        ring(0.14, 0.098, 0.05, 0.052),
      ],
      { color: c.legs, mat: MAT.cloth, segments: 14 },
    );
    // Boot: shaft, upper along the foot, and a rubber sole.
    const bootW: Weights = [[shin, 1]];
    b.loft(
      [
        { x: x(0.098), y: 0.22, z: 0, rx: 0.056, rz: 0.06, w: bootW },
        { x: x(0.098), y: 0.14, z: 0.004, rx: 0.054, rz: 0.06, w: bootW },
        { x: x(0.098), y: 0.09, z: 0.008, rx: 0.052, rz: 0.062, w: bootW },
      ],
      { color: c.boots, mat: MAT.leather, segments: 14 },
    );
    b.loft(
      [
        { x: x(0.098), y: 0.068, z: 0.07, rx: 0.042, rz: 0.04, w: bootW },
        { x: x(0.098), y: 0.07, z: 0.04, rx: 0.05, rz: 0.058, w: bootW },
        { x: x(0.099), y: 0.062, z: -0.04, rx: 0.052, rz: 0.05, w: bootW },
        { x: x(0.1), y: 0.052, z: -0.12, rx: 0.05, rz: 0.04, w: bootW },
        { x: x(0.1), y: 0.045, z: -0.175, rx: 0.042, rz: 0.03, w: bootW },
      ],
      { color: c.boots, mat: MAT.leather, segments: 14, axis: 'z', capStart: true, capEnd: true },
    );
    b.part(box(0.11, 0.026, 0.3, 0.01), at(x(0.099), 0.014, -0.045), '#121212', MAT.rubber, bootW);
    // Laces / tongue line and a heel counter: small hard details.
    b.part(box(0.03, 0.012, 0.09, 0.004, 1), at(x(0.099), 0.1, -0.06, 0.35), '#2a2826', MAT.leather, bootW);

    if (guard) {
      // Cargo pocket on the outer thigh and a knee pad.
      b.part(box(0.035, 0.15, 0.11, 0.015), at(x(0.165), 0.7, 0.005), c.legs, MAT.cloth, [[leg, 1]]);
      b.part(box(0.04, 0.018, 0.115, 0.006, 1), at(x(0.168), 0.775, 0.005), c.legs, MAT.cloth, [[leg, 1]]);
      b.part(box(0.1, 0.1, 0.035, 0.018), at(x(0.09), 0.48, -0.06), c.gear, MAT.hard, [[shin, 0.85], [leg, 0.15]]);
    }
  }

  // ---- torso -----------------------------------------------------------
  const tw = (y: number): Weights => (y < 1.1 ? blend(BONE.chest, BONE.hips, 1.0, 1.12, y) : y < 1.53 ? [[BONE.chest, 1]] : blend(BONE.head, BONE.chest, 1.52, 1.6, y));
  const torsoRing = (y: number, rx: number, rz: number, extra: Partial<Ring> = {}): Ring => ({ x: 0, y, z: 0, rx: rx * W, rz: rz * W, w: tw(y), ...extra });
  const shirtHem = guard ? c.top : c.top;
  b.loft(
    [
      torsoRing(0.86, 0.11, 0.08, { color: c.legs }),
      torsoRing(0.92, 0.152, 0.104, { color: c.legs }),
      torsoRing(0.98, 0.158, 0.106, { color: c.legs }),
      torsoRing(1.03, 0.15, 0.1, { color: shirtHem }),
      torsoRing(1.1, 0.151, 0.104),
      torsoRing(1.18, 0.16, 0.113, { front: 0.08 }),
      torsoRing(1.26, 0.172, 0.12, { front: 0.14 }),
      torsoRing(1.34, 0.18, 0.118, { front: 0.12 }),
      torsoRing(1.41, 0.178, 0.11, { power: 2.3 }),
      torsoRing(1.46, 0.155, 0.094, { power: 2.4 }),
      torsoRing(1.5, 0.112, 0.076),
      torsoRing(1.535, 0.066, 0.06),
      { x: 0, y: 1.57, z: 0.004, rx: 0.053, rz: 0.054, w: tw(1.57), color: c.skin, mat: MAT.skin },
      { x: 0, y: 1.63, z: 0.006, rx: 0.05, rz: 0.052, w: [[BONE.head, 1]], color: c.skin, mat: MAT.skin },
    ],
    { color: c.top, mat: MAT.cloth, segments: 20, capStart: true },
  );
  // Belt with a buckle.
  b.loft(
    [torsoRing(0.955, 0.165, 0.112, { w: [[BONE.hips, 1]] }), torsoRing(1.0, 0.162, 0.11, { w: [[BONE.hips, 1]] })],
    { color: '#1a1a19', mat: MAT.leather, segments: 20 },
  );
  b.part(box(0.05, 0.036, 0.012, 0.004, 1), at(0, 0.978, -0.112 * W), '#4b4d4f', MAT.metal, [[BONE.hips, 1]]);

  if (spec.vest) {
    // Plate carrier: boxy shell over the chest, cummerbund, shoulder straps, pouches.
    const vw = (y: number): Weights => blend(BONE.chest, BONE.hips, 1.04, 1.14, y);
    const vr = (y: number, rx: number, rz: number, extra: Partial<Ring> = {}): Ring => ({ x: 0, y, z: 0, rx: rx * W, rz: rz * W, w: vw(y), power: 3.2, ...extra });
    b.loft([vr(1.04, 0.172, 0.122), vr(1.1, 0.174, 0.13, { front: 0.08 }), vr(1.25, 0.186, 0.14, { front: 0.12 }), vr(1.38, 0.188, 0.132, { front: 0.08 }), vr(1.42, 0.16, 0.11)], {
      color: c.vest,
      mat: MAT.cloth,
      segments: 20,
    });
    for (const s of [-1, 1]) {
      b.part(box(0.06, 0.03, 0.27, 0.01), at(s * 0.11 * W, 1.47, 0.0, 0, 0, s * 0.18), c.vest, MAT.cloth, [[BONE.chest, 1]]);
      // Magazine-style pouches are generic boxes: storage, nothing more specific.
      b.part(box(0.07, 0.1, 0.045, 0.012), at(s * 0.085 * W, 1.18, -0.165 * W), c.gear, MAT.cloth, [[BONE.chest, 1]]);
      b.part(box(0.06, 0.08, 0.05, 0.012), at(s * 0.17 * W, 1.1, -0.06 * W), c.gear, MAT.cloth, [[BONE.chest, 0.6], [BONE.hips, 0.4]]);
    }
    b.part(box(0.07, 0.1, 0.045, 0.012), at(0, 1.18, -0.168 * W), c.gear, MAT.cloth, [[BONE.chest, 1]]);
    // Radio on the left chest with a short antenna.
    b.part(box(0.045, 0.09, 0.035, 0.008), at(-0.12 * W, 1.33, -0.15 * W), '#151617', MAT.hard, [[BONE.chest, 1]]);
    b.part(new CapsuleGeometry(0.004, 0.08, 2, 6), at(-0.135 * W, 1.42, -0.15 * W), '#111111', MAT.rubber, [[BONE.chest, 1]]);
    // Back panel (hydration/utility).
    b.part(box(0.22, 0.24, 0.05, 0.02), at(0, 1.25, 0.16 * W), c.gear, MAT.cloth, [[BONE.chest, 1]]);
  } else {
    // Open coat over the shirt: a shell with a front opening, collar and lapels.
    const cw = (y: number): Weights => blend(BONE.chest, BONE.hips, 1.0, 1.16, y);
    const cr = (y: number, rx: number, rz: number, extra: Partial<Ring> = {}): Ring => ({ x: 0, y, z: 0, rx: rx * W, rz: rz * W, w: cw(y), ...extra });
    b.loft(
      [cr(0.84, 0.19, 0.135), cr(0.94, 0.178, 0.126), cr(1.06, 0.168, 0.12), cr(1.2, 0.18, 0.13, { front: 0.08 }), cr(1.34, 0.192, 0.13), cr(1.43, 0.192, 0.118), cr(1.48, 0.16, 0.1), cr(1.53, 0.09, 0.08)],
      { color: c.vest, mat: MAT.cloth, segments: 22, arc: [-Math.PI / 2 + 0.32, Math.PI * 1.5 - 0.32] },
    );
    b.loft([cr(1.5, 0.095, 0.085), cr(1.59, 0.085, 0.08)], { color: c.vest, mat: MAT.cloth, segments: 16, arc: [-Math.PI / 2 + 0.5, Math.PI * 1.5 - 0.5] });
    for (const s of [-1, 1]) b.part(box(0.05, 0.2, 0.012, 0.005, 1), at(s * 0.07, 1.36, -0.14 * W, 0, s * 0.35, s * 0.18), c.vest, MAT.cloth, [[BONE.chest, 1]]);
  }

  // ---- arms (sleeves) and gloved hands ----------------------------------
  for (const s of [-1, 1]) {
    const arm = s < 0 ? BONE.armL : BONE.armR;
    const fore = s < 0 ? BONE.foreL : BONE.foreR;
    const sleeve = spec.vest ? c.top : c.vest;
    const ax = s * 0.215;
    const ring = (y: number, rx: number, rz: number, extra: Partial<Ring> = {}): Ring => {
      const w: Weights = y > 1.4 ? blend(BONE.chest, arm, 1.42, 1.5, y) : blend(arm, fore, 1.15, 1.23, y);
      return { x: ax, y, z: 0, rx: rx * W, rz: rz * W, w, ...extra };
    };
    b.loft(
      [
        // Deltoid cap: rings step in toward the neck so the shoulder slopes
        // into the trapezius instead of ending in a flat, square top.
        ring(1.525, 0.028, 0.034, { x: ax - s * 0.06 }),
        ring(1.505, 0.046, 0.054, { x: ax - s * 0.028 }),
        ring(1.475, 0.06, 0.064, { x: ax - s * 0.006 }),
        ring(1.43, 0.063, 0.067),
        ring(1.35, 0.056, 0.058),
        ring(1.27, 0.051, 0.053),
        ring(1.21, 0.047, 0.049),
        ring(1.19, 0.046, 0.048, { back: 0.12 }),
        ring(1.16, 0.047, 0.049),
        ring(1.1, 0.047, 0.045),
        ring(1.03, 0.041, 0.037),
        ring(0.975, 0.036, 0.032, { color: c.gloves, mat: MAT.leather }),
        ring(0.95, 0.031, 0.029, { color: c.gloves, mat: MAT.leather }),
      ],
      { color: sleeve, mat: MAT.cloth, segments: 14, capStart: true },
    );
    // Cuff band.
    b.loft([ring(1.0, 0.044, 0.04), ring(0.985, 0.043, 0.039)], { color: sleeve, mat: MAT.cloth, segments: 14 });
    const hw: Weights = [[fore, 1]];
    // Back of the hand / palm.
    b.ellipsoid(new Vector3(ax - s * 0.002, 0.895, -0.004), new Vector3(0.021, 0.05, 0.043), 8, 12, hw, () => ({ color: c.gloves, mat: MAT.leather }));
    // Curled fingers (relaxed fist), index at the front.
    [-0.03, -0.01, 0.01, 0.029].forEach((fz, i) => {
      const len = i === 3 ? 0.82 : 1;
      const r = 0.0095;
      b.loft(
        [
          { x: ax, y: 0.852, z: fz, rx: r, rz: r, w: hw },
          { x: ax - s * 0.006, y: 0.83 - 0.006 * len, z: fz - 0.002, rx: r, rz: r, w: hw },
          { x: ax - s * 0.022, y: 0.812 - 0.004 * len, z: fz - 0.002, rx: r * 0.95, rz: r * 0.95, w: hw },
          { x: ax - s * 0.036 * len, y: 0.818, z: fz, rx: r * 0.85, rz: r * 0.85, w: hw },
        ],
        { color: c.gloves, mat: MAT.leather, segments: 7, capEnd: true },
      );
    });
    // Thumb across the front of the fist.
    b.loft(
      [
        { x: ax - s * 0.008, y: 0.905, z: -0.038, rx: 0.012, rz: 0.012, w: hw },
        { x: ax - s * 0.016, y: 0.868, z: -0.052, rx: 0.011, rz: 0.011, w: hw },
        { x: ax - s * 0.028, y: 0.842, z: -0.047, rx: 0.0095, rz: 0.0095, w: hw },
      ],
      { color: c.gloves, mat: MAT.leather, segments: 7, capEnd: true },
    );
    // Knuckle guard strip on tactical gloves.
    if (guard) b.part(box(0.012, 0.016, 0.07, 0.005, 1), at(ax + s * 0.02, 0.86, -0.001), '#141414', MAT.hard, hw);
  }

  // ---- head ---------------------------------------------------------------
  const head: Weights = [[BONE.head, 1]];
  const hc = new Vector3(0, 1.69, -0.004);
  const hr = new Vector3(0.079, 0.106, 0.095);
  const faceBand = (u: number, x: number, z: number) => z < hc.z - 0.05 && u > 0.04 && u < 0.26 && Math.abs(x) < 0.064;
  b.ellipsoid(
    hc,
    hr,
    16,
    24,
    head,
    (u, x, _y, z) => {
      if (faceBand(u, x, z)) {
        // Eye band: skin, darker in the sockets.
        const socket = u > 0.08 && u < 0.2 && Math.abs(x) > 0.012 && Math.abs(x) < 0.052;
        return { color: socket ? '#3a2c25' : c.skin, mat: MAT.skin };
      }
      if (spec.headGear === 'beanie') {
        if (u > 0.3) return { color: c.head, mat: MAT.knit };
        if (z > hc.z && u > -0.4) return { color: '#2a2420', mat: MAT.hair };
        if (u < 0.04) return { color: c.mask, mat: MAT.knit };
        return { color: c.skin, mat: MAT.skin };
      }
      return { color: c.mask, mat: MAT.knit };
    },
    (u, d) => {
      // Jaw narrows toward the chin; the back of the skull is fuller.
      if (u < -0.1) {
        const k = (-0.1 - u) / 0.9;
        d.x *= 1 - 0.32 * k ** 1.1;
        if (d.z > 0) d.z *= 1 - 0.25 * k;
      }
      if (d.z > 0 && u > -0.2) d.z *= 1.06;
      // Brow ridge and eye sockets under the mask.
      if (d.z < -0.6 && u > 0.08 && u < 0.2 && Math.abs(d.x) > 0.15 && Math.abs(d.x) < 0.65) d.z *= 0.94;
      if (d.z < -0.7 && u > 0.2 && u < 0.3) d.z *= 1.03;
      // Nose under the fabric.
      if (d.z < -0.85 && Math.abs(d.x) < 0.18 && u > -0.12 && u < 0.12) d.z *= 1.1 - Math.abs(u) * 0.4;
    },
  );
  // Ears (under the fabric for masked heads).
  for (const s of [-1, 1]) b.ellipsoid(new Vector3(s * 0.076, 1.682, 0.008), new Vector3(0.014, 0.03, 0.02), 5, 8, head, () => ({ color: spec.headGear === 'beanie' ? c.skin : c.mask, mat: spec.headGear === 'beanie' ? MAT.skin : MAT.knit }));

  if (spec.headGear === 'helmet') {
    // Shell, rim, side rails and a front mount.
    b.ellipsoid(new Vector3(0, 1.705, 0.0), new Vector3(0.1, 0.098, 0.115), 9, 26, head, () => ({ color: c.head, mat: MAT.hard }), (u, d) => {
      if (d.z > 0) d.y -= 0.12 * d.z * (1 - u); // deeper at the back
    }, [1, -0.05]);
    b.loft(
      [
        { x: 0, y: 1.695, z: 0, rx: 0.103, rz: 0.118, w: head },
        { x: 0, y: 1.685, z: 0, rx: 0.104, rz: 0.119, w: head },
      ],
      { color: '#1b1c1b', mat: MAT.rubber, segments: 26 },
    );
    for (const s of [-1, 1]) b.part(box(0.012, 0.022, 0.12, 0.004, 1), at(s * 0.1, 1.73, 0.0), '#1c1c1c', MAT.hard, head);
    b.part(box(0.045, 0.03, 0.02, 0.006, 1), at(0, 1.77, -0.108), '#1a1a1a', MAT.hard, head);
    if (spec.goggles) {
      // Goggles pushed up on the helmet: strap, frame, two dark lenses.
      b.loft(
        [
          { x: 0, y: 1.755, z: 0.0, rx: 0.106, rz: 0.12, w: head },
          { x: 0, y: 1.775, z: 0.0, rx: 0.105, rz: 0.118, w: head },
        ],
        { color: '#20211f', mat: MAT.rubber, segments: 26 },
      );
      for (const s of [-1, 1]) b.ellipsoid(new Vector3(s * 0.04, 1.77, -0.112), new Vector3(0.03, 0.022, 0.014), 5, 10, head, (u) => ({ color: u > 0.5 ? '#0e1114' : '#2a2b2a', mat: u > 0.5 ? MAT.metal : MAT.hard }));
    }
  } else if (spec.headGear === 'cap') {
    b.ellipsoid(new Vector3(0, 1.71, 0.002), new Vector3(0.088, 0.09, 0.1), 7, 22, head, () => ({ color: c.head, mat: MAT.cloth }), undefined, [1, 0.0]);
    b.part(box(0.15, 0.012, 0.085, 0.005, 1), at(0, 1.718, -0.115, 0.12), c.head, MAT.cloth, head);
  } else {
    // Knit beanie with a folded brim.
    b.ellipsoid(new Vector3(0, 1.718, 0.0), new Vector3(0.085, 0.09, 0.099), 7, 22, head, () => ({ color: c.head, mat: MAT.knit }), undefined, [1, 0.05]);
    b.loft(
      [
        { x: 0, y: 1.732, z: 0, rx: 0.087, rz: 0.1, w: head },
        { x: 0, y: 1.7, z: 0, rx: 0.088, rz: 0.101, w: head },
      ],
      { color: c.head, mat: MAT.knit, segments: 22 },
    );
    // Scarf pulled up to the nose.
    b.loft(
      [
        { x: 0, y: 1.52, z: 0.0, rx: 0.08, rz: 0.075, w: [[BONE.chest, 1]] },
        { x: 0, y: 1.57, z: -0.004, rx: 0.07, rz: 0.075, w: [[BONE.head, 0.5], [BONE.chest, 0.5]] },
        { x: 0, y: 1.63, z: -0.008, rx: 0.075, rz: 0.088, w: head },
        { x: 0, y: 1.67, z: -0.01, rx: 0.08, rz: 0.098, w: head },
      ],
      { color: c.mask, mat: MAT.knit, segments: 20 },
    );
  }

  return b.build();
}
