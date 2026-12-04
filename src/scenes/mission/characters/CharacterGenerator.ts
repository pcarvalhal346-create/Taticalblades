import { BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, Euler, LatheGeometry, Matrix4, Quaternion, Vector2, Vector3, type BufferGeometry, type ColorRepresentation } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BodyBuilder, MAT, type Ring, type Weights } from './BodyBuilder';

/**
 * Procedural human characters for missions: one continuous skinned mesh per
 * variant (an 18-bone skeleton shared by every figure), with clothing that has
 * volume (vest shells, open coats, boots with soles), gloved hands with
 * curled fingers, and head gear that hides most of the face (balaclava,
 * scarf). What shows is the eye band: eyes that turn on their own bones, upper
 * lids that blink, lower lids, brows and recessed sockets. Proportions follow an adult of ~1.78 m; `build` widens or narrows the
 * body. Fictional figures: no likeness of anyone.
 */

/** Bone indices (order of `SKELETON`). */
export const BONE = { body: 0, hips: 1, chest: 2, head: 3, legL: 4, shinL: 5, legR: 6, shinR: 7, armL: 8, foreL: 9, armR: 10, foreR: 11, eyeL: 12, eyeR: 13, lidL: 14, lidR: 15, footL: 16, footR: 17 } as const;

/** Head bone height in the bind pose (hips 0.94 + head 0.61). */
const HEAD_Y = 1.55;
/** Eye centres (bind pose, ±x) and eyeball radius. */
export const EYE = {
  x: 0.0315,
  y: 1.703,
  z: -0.0775,
  radius: 0.0118,
  /** Lid shell radius, and the lid edges as unit heights on it (upper lid in its bind pose). */
  lid: 0.0129,
  upperEdge: 0.28,
  lowerEdge: -0.25,
  /** Half-angles (rad, from the front) of the pupil and the iris. */
  pupil: 0.2,
  iris: 0.52,
} as const;

/** Knee → ankle along the shin (knee at 0.49 m, ankle at 0.085 m). */
export const ANKLE_DROP = 0.405;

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
  // Eyes and upper lids pivot at the eye centres.
  ['eyeL', 3, -EYE.x, EYE.y - HEAD_Y, EYE.z],
  ['eyeR', 3, EYE.x, EYE.y - HEAD_Y, EYE.z],
  ['lidL', 3, -EYE.x, EYE.y - HEAD_Y, EYE.z],
  ['lidR', 3, EYE.x, EYE.y - HEAD_Y, EYE.z],
  // Ankles, 8.5 cm above the ground: the boots roll heel to toe on them.
  ['footL', 5, 0, -ANKLE_DROP, 0],
  ['footR', 7, 0, -ANKLE_DROP, 0],
];

export type HeadGear = 'helmet' | 'cap' | 'beanie' | 'bare';

export interface CharacterSpec {
  role: 'guard' | 'target';
  /** Clothing: field kit (default for guards) or a dark suit with a tie and shoes (security detail). */
  outfit?: 'tactical' | 'suit';
  /** Width factor of torso and limbs (0.9 lean … 1.12 heavy). */
  build: number;
  headGear: HeadGear;
  goggles: boolean;
  /** Fabric cover over the helmet shell (else painted). */
  helmetCover?: boolean;
  /** Two-ear headset (radio) under the helmet or over the cap. */
  headset?: boolean;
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
    iris: ColorRepresentation;
  };
}

/** Guard and target variants; NPCs pick one by id. */
export const CHARACTER_VARIANTS: Record<'guard' | 'target', CharacterSpec[]> = {
  guard: [
    { role: 'guard', build: 1.0, headGear: 'helmet', goggles: true, helmetCover: true, headset: true, vest: true, colors: { top: '#3c4134', legs: '#3d4233', vest: '#2b2e27', gear: '#262923', boots: '#1c1b19', gloves: '#1e1f1f', head: '#33372f', skin: '#9a7b66', mask: '#1b1c1d', iris: '#4a3424' } },
    { role: 'guard', build: 1.08, headGear: 'cap', goggles: false, headset: true, vest: true, colors: { top: '#2f3439', legs: '#2c2f33', vest: '#1d1f22', gear: '#18191b', boots: '#151515', gloves: '#1b1b1c', head: '#22252a', skin: '#7d5f4c', mask: '#191a1c', iris: '#2e2219' } },
    { role: 'guard', build: 0.94, headGear: 'helmet', goggles: false, vest: true, colors: { top: '#4a4537', legs: '#47433a', vest: '#5a4f3c', gear: '#4b4232', boots: '#231f1b', gloves: '#2a2724', head: '#4f4838', skin: '#b08e78', mask: '#2a2826', iris: '#56656b' } },
  ],
  target: [
    { role: 'target', build: 1.02, headGear: 'beanie', goggles: false, vest: false, colors: { top: '#8d8b85', legs: '#24262a', vest: '#2a2b30', gear: '#151515', boots: '#141312', gloves: '#3e3a36', head: '#23252a', skin: '#a8846c', mask: '#4a4c50', iris: '#4b3a26' } },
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
/** Rounded box (one bevel segment); small parts (laces, buckles, eyelets) are plain boxes, the rounding would not show. */
const box = (w: number, h: number, d: number, r: number, seg = 1): BufferGeometry => (Math.max(w, h, d) < 0.045 ? new BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, seg, r));

export function buildCharacter(spec: CharacterSpec): BufferGeometry {
  const b = new BodyBuilder();
  const c = spec.colors;
  const W = spec.build;
  const suit = spec.outfit === 'suit';
  /** Field kit: pockets, pads, belt kit, gloves with guards. */
  const guard = spec.role === 'guard' && !suit;
  const bare = spec.headGear === 'bare';

  // ---- legs (trousers) -----------------------------------------------
  for (const s of [-1, 1]) {
    const leg = s < 0 ? BONE.legL : BONE.legR;
    const shin = s < 0 ? BONE.shinL : BONE.shinR;
    const foot = s < 0 ? BONE.footL : BONE.footR;
    const x = (k: number) => s * k;
    const ring = (y: number, cx: number, rx: number, rz: number, extra: Partial<Ring> = {}): Ring => {
      const w: Weights = y > 0.9 ? blend(BONE.hips, leg, 0.88, 0.97, y) : blend(leg, shin, 0.44, 0.54, y);
      return { x: x(cx), y, z: 0, rx: rx * W, rz: rz * W, w, ...extra };
    };
    // Trousers: seat and quads fill the thigh, the knee narrows, the calf
    // swells at the back; loose cloth blouses over the boot top, then tucks in.
    b.loft(
      [
        ring(1.0, 0.085, 0.095, 0.1),
        ring(0.92, 0.093, 0.096, 0.1, { back: 0.1 }),
        ring(0.84, 0.095, 0.091, 0.094, { front: 0.05, back: 0.1 }),
        ring(0.72, 0.094, 0.083, 0.084, { front: 0.08, back: 0.04 }),
        ring(0.6, 0.092, 0.073, 0.075, { front: 0.06 }),
        ring(0.53, 0.091, 0.064, 0.066),
        ring(0.49, 0.09, 0.061, 0.064, { front: 0.12 }),
        ring(0.45, 0.091, 0.06, 0.063),
        ring(0.38, 0.093, 0.062, 0.067, { back: 0.24 }),
        ring(0.3, 0.095, 0.06, 0.064, { back: 0.15 }),
        ...(suit
          ? // Straight hem over the shoe.
            [ring(0.2, 0.097, 0.058, 0.062), ring(0.12, 0.098, 0.059, 0.066), ring(0.095, 0.098, 0.06, 0.068)]
          : // Bloused over the boot top, then tucked in.
            [ring(0.27, 0.096, 0.064, 0.068), ring(0.252, 0.097, 0.066, 0.07), ring(0.236, 0.097, 0.058, 0.062), ring(0.2, 0.098, 0.05, 0.053)]),
      ],
      { color: c.legs, mat: MAT.cloth, segments: 16 },
    );
    // Boot: a laced shaft to mid-calf, an upper along the foot, a moulded sole.
    // The shaft follows the shin and bends into the foot at the ankle.
    const shaftW: Weights = [[shin, 1]];
    const ankleW: Weights = [[shin, 0.75], [foot, 0.25]];
    const collarW: Weights = [[shin, 0.35], [foot, 0.65]];
    const bootW: Weights = [[foot, 1]];
    b.loft(
      suit
        ? [
            { x: x(0.098), y: 0.115, z: 0.006, rx: 0.05 * W, rz: 0.058 * W, w: ankleW },
            { x: x(0.098), y: 0.09, z: 0.008, rx: 0.053 * W, rz: 0.064 * W, w: collarW },
          ]
        : [        { x: x(0.098), y: 0.258, z: 0, rx: 0.052 * W, rz: 0.056 * W, w: shaftW },
            { x: x(0.098), y: 0.25, z: 0, rx: 0.061 * W, rz: 0.065 * W, w: shaftW, color: '#121211' },
            { x: x(0.098), y: 0.235, z: 0, rx: 0.06 * W, rz: 0.064 * W, w: shaftW },
            { x: x(0.098), y: 0.18, z: 0.002, rx: 0.056 * W, rz: 0.062 * W, w: shaftW },
            { x: x(0.098), y: 0.14, z: 0.004, rx: 0.055 * W, rz: 0.062 * W, w: ankleW },
            { x: x(0.098), y: 0.09, z: 0.008, rx: 0.053 * W, rz: 0.064 * W, w: collarW },
          ],
      { color: c.boots, mat: MAT.leather, segments: 16 },
    );
    b.loft(
      [
        { x: x(0.098), y: 0.068, z: 0.075, rx: 0.04, rz: 0.04, w: bootW },
        { x: x(0.098), y: 0.07, z: 0.045, rx: 0.05, rz: 0.058, w: bootW },
        { x: x(0.099), y: 0.064, z: -0.03, rx: 0.051, rz: 0.054, w: bootW },
        { x: x(0.1), y: 0.054, z: -0.1, rx: 0.052, rz: 0.042, w: bootW },
        // Toe cap: rounded, a little proud of the upper.
        { x: x(0.1), y: 0.047, z: -0.155, rx: 0.049, rz: 0.034, w: bootW, color: '#100f0e' },
        { x: x(0.1), y: 0.046, z: -0.185, rx: 0.04, rz: 0.028, w: bootW, color: '#100f0e' },
      ],
      { color: c.boots, mat: MAT.leather, segments: 16, axis: 'z', capStart: true, capEnd: true },
    );
    // Sole along the foot: heel block, narrow waist under the arch, broad
    // ball, toe spring. Rings lie across the foot (half-width, half-height).
    const sole = (z: number, rx: number, y: number, ry: number): Ring => ({ x: x(0.099), y, z, rx, rz: ry, w: bootW, power: 3.4 });
    b.loft(
      [sole(0.106, 0.03, 0.019, 0.012), sole(0.095, 0.045, 0.0185, 0.0185), sole(0.03, 0.049, 0.0175, 0.0175), sole(0.0, 0.044, 0.017, 0.016), sole(-0.04, 0.042, 0.017, 0.012), sole(-0.1, 0.054, 0.0135, 0.0135), sole(-0.16, 0.05, 0.0145, 0.013), sole(-0.188, 0.04, 0.019, 0.012), sole(-0.2, 0.022, 0.023, 0.008)],
      { color: '#141413', mat: MAT.rubber, segments: 16, axis: 'z', capStart: true, capEnd: true },
    );
    // Tongue and laces over the instep: crossed lace bars and metal hooks up the shaft.
    b.part(box(0.034, 0.01, 0.1, 0.004, 1), at(x(0.099), 0.098, -0.07, 0.42), '#1d1c1a', MAT.leather, bootW);
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      b.part(box(0.038, 0.004, 0.006, 0.0015, 1), at(x(0.099), 0.082 + 0.03 * t, -0.098 + 0.045 * t, 0.42), '#2b2925', MAT.cloth, bootW);
    }
    for (const k of suit ? [] : [0.15, 0.185, 0.22]) {
      const w: Weights = k < 0.16 ? ankleW : shaftW;
      b.part(box(0.042, 0.004, 0.006, 0.0015, 1), at(x(0.098), k, -0.061), '#2b2925', MAT.cloth, w);
      for (const e of [-1, 1]) b.part(box(0.007, 0.006, 0.006, 0.002, 1), at(x(0.098) + e * 0.022, k, -0.058), '#5a5853', MAT.metal, w);
    }

    if (guard) {
      // Cargo pocket on the outer thigh, with its flap.
      b.part(box(0.035, 0.15, 0.11, 0.015), at(x(0.165), 0.7, 0.005), c.legs, MAT.cloth, [[leg, 1]]);
      b.part(box(0.042, 0.035, 0.118, 0.008, 1), at(x(0.169), 0.765, 0.005), c.legs, MAT.cloth, [[leg, 1]]);
      // Knee pad: a curved shell over the knee on two elastic straps.
      const padW: Weights = [[shin, 0.85], [leg, 0.15]];
      b.ellipsoid(new Vector3(x(0.09), 0.49, -0.056), new Vector3(0.05, 0.066, 0.022), 8, 14, padW, (u) => ({ color: u > 0.75 || u < -0.75 ? '#1a1b19' : c.gear, mat: MAT.rubber }), (u, d) => {
        // A cap with a flattened face: knee pads are moulded, not domes.
        if (d.z > 0) d.z *= 0.15;
        else d.z = -Math.min(-d.z, 0.82 + 0.1 * (1 - Math.abs(u)));
      });
      for (const y of [0.545, 0.43]) {
        const w: Weights = y > 0.5 ? [[leg, 0.8], [shin, 0.2]] : [[shin, 1]];
        b.loft(
          [
            { x: x(0.09), y: y + 0.01, z: 0, rx: 0.07, rz: 0.072, w },
            { x: x(0.09), y: y - 0.01, z: 0, rx: 0.069, rz: 0.071, w },
          ],
          { color: '#191a18', mat: MAT.nylon, segments: 16 },
        );
      }
    }
  }

  // ---- torso -----------------------------------------------------------
  const tw = (y: number): Weights => (y < 1.1 ? blend(BONE.chest, BONE.hips, 1.0, 1.12, y) : y < 1.53 ? [[BONE.chest, 1]] : blend(BONE.head, BONE.chest, 1.52, 1.6, y));
  const torsoRing = (y: number, rx: number, rz: number, extra: Partial<Ring> = {}): Ring => ({ x: 0, y, z: 0, rx: rx * W, rz: rz * W, w: tw(y), ...extra });
  const shirtHem = c.top;
  // A balaclava covers the neck too; only the target (scarf, beanie) shows skin there.
  const neck = spec.headGear === 'beanie' || bare ? { color: c.skin, mat: MAT.skin } : { color: c.mask, mat: MAT.knit };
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
      torsoRing(1.46, 0.157, 0.096, { power: 2.4 }),
      // Trapezius: the shoulder line slopes up into a solid neck.
      torsoRing(1.49, 0.13, 0.085),
      torsoRing(1.515, 0.092, 0.072),
      torsoRing(1.54, 0.066, 0.063),
      { x: 0, y: 1.57, z: 0.004, rx: 0.059, rz: 0.06, w: tw(1.57), color: neck.color, mat: neck.mat },
      { x: 0, y: 1.63, z: 0.006, rx: 0.054, rz: 0.056, w: [[BONE.head, 1]], color: neck.color, mat: neck.mat },
    ],
    { color: c.top, mat: MAT.cloth, segments: 20, capStart: true },
  );
  if (guard) {
    // Stand-up collar of the shirt, open at the throat.
    b.loft(
      [torsoRing(1.505, 0.106, 0.084), torsoRing(1.53, 0.08, 0.072), torsoRing(1.565, 0.07, 0.068)],
      { color: c.top, mat: MAT.cloth, segments: 22, arc: [-Math.PI / 2 + 0.38, Math.PI * 1.5 - 0.38] },
    );
  }
  // Belt with a buckle.
  b.loft(
    [torsoRing(0.955, 0.165, 0.112, { w: [[BONE.hips, 1]] }), torsoRing(1.0, 0.162, 0.11, { w: [[BONE.hips, 1]] })],
    { color: '#1a1a19', mat: guard ? MAT.nylon : MAT.leather, segments: 24 },
  );
  b.part(box(0.05, 0.036, 0.012, 0.004, 1), at(0, 0.978, -0.112 * W), '#4b4d4f', MAT.metal, [[BONE.hips, 1]]);
  if (guard) {
    // Padded outer duty belt with a cobra-style buckle, a torch pouch and a cuff case.
    b.loft(
      [torsoRing(0.948, 0.176, 0.122, { w: [[BONE.hips, 1]] }), torsoRing(0.952, 0.181, 0.126, { w: [[BONE.hips, 1]] }), torsoRing(1.0, 0.179, 0.124, { w: [[BONE.hips, 1]] }), torsoRing(1.006, 0.174, 0.12, { w: [[BONE.hips, 1]] })],
      { color: c.vest, mat: MAT.molle, segments: 28 },
    );
    b.part(box(0.06, 0.042, 0.014, 0.005, 1), at(0, 0.977, -0.128 * W), '#262726', MAT.hard, [[BONE.hips, 1]]);
    b.part(box(0.034, 0.075, 0.034, 0.008), at(0.15 * W, 0.955, -0.07 * W, 0, -0.5), c.gear, MAT.nylon, [[BONE.hips, 1]]);
    b.part(box(0.07, 0.05, 0.036, 0.01), at(-0.06 * W, 0.972, 0.13 * W), c.gear, MAT.nylon, [[BONE.hips, 1]]);
  }

  if (spec.vest) {
    // Plate carrier: front and back plate bags joined by a cummerbund round
    // the ribs, padded shoulder straps, MOLLE webbing with flap pouches, a
    // radio on the chest. Generic storage only; nothing weapon-specific.
    const vw = (y: number): Weights => blend(BONE.chest, BONE.hips, 1.04, 1.14, y);
    const vr = (y: number, rx: number, rz: number, extra: Partial<Ring> = {}): Ring => ({ x: 0, y, z: 0, rx: rx * W, rz: rz * W, w: vw(y), power: 3.2, ...extra });
    b.loft([vr(1.04, 0.172, 0.122), vr(1.1, 0.174, 0.13, { front: 0.08 }), vr(1.25, 0.186, 0.14, { front: 0.12 }), vr(1.38, 0.188, 0.132, { front: 0.08 }), vr(1.42, 0.16, 0.11)], {
      color: c.vest,
      mat: MAT.molle,
      segments: 24,
    });
    const chest: Weights = [[BONE.chest, 1]];
    /** Front face of the plate bags (−z), and of the back one (+z). */
    const pf = -(0.152 * W + 0.032);
    const pb = 0.152 * W + 0.032;
    // Plate bags, with shoulder cuts at the top corners.
    const plate = (side: -1 | 1) => {
      const z = side * 0.152 * W;
      b.loft(
        [
          { x: 0, y: 1.06, z, rx: 0.13 * W, rz: 0.022, w: vw(1.06), power: 5 },
          { x: 0, y: 1.08, z: z + side * 0.004, rx: 0.135 * W, rz: 0.026, w: vw(1.08), power: 5 },
          { x: 0, y: 1.3, z: z + side * 0.006, rx: 0.135 * W, rz: 0.026, w: chest, power: 5 },
          { x: 0, y: 1.37, z: z + side * 0.002, rx: 0.12 * W, rz: 0.024, w: chest, power: 5 },
          { x: 0, y: 1.41, z: z - side * 0.006, rx: 0.075 * W, rz: 0.02, w: chest, power: 4 },
        ],
        { color: c.vest, mat: side < 0 ? MAT.nylon : MAT.molle, segments: 20, capStart: true, capEnd: true },
      );
    };
    plate(-1);
    plate(1);
    // Webbing rows across the upper front plate (the lower front holds pouches).
    for (let i = 0; i < 3; i++) b.part(box(0.24 * W, 0.022, 0.005, 0.002, 1), at(0, 1.29 + i * 0.04, pf - 0.002), c.vest, MAT.nylon, chest);
    for (const s of [-1, 1]) {
      // Padded shoulder straps over the trapezius, with a buckle at the front.
      b.part(box(0.065, 0.026, 0.3, 0.012), at(s * 0.105 * W, 1.47, 0.0, 0, 0, s * 0.2), c.vest, MAT.nylon, chest);
      b.part(box(0.05, 0.03, 0.06, 0.01), at(s * 0.1 * W, 1.465, -0.08, 0.3, 0, s * 0.2), c.vest, MAT.nylon, chest);
      b.part(box(0.034, 0.012, 0.016, 0.004, 1), at(s * 0.09 * W, 1.405, pf + 0.018), '#222321', MAT.hard, chest);
      // Side pouches on the cummerbund.
      b.part(box(0.05, 0.085, 0.06, 0.012), at(s * 0.188 * W, 1.12, -0.04 * W), c.gear, MAT.nylon, [[BONE.chest, 0.6], [BONE.hips, 0.4]]);
      b.part(box(0.056, 0.022, 0.066, 0.008, 1), at(s * 0.19 * W, 1.163, -0.04 * W), c.gear, MAT.nylon, [[BONE.chest, 0.6], [BONE.hips, 0.4]]);
    }
    // Three flap pouches on the lower front (generic storage).
    for (const px of [-0.075, 0, 0.075]) {
      b.part(box(0.066, 0.1, 0.042, 0.01), at(px * W, 1.17, pf - 0.02), c.gear, MAT.nylon, chest);
      b.part(box(0.07, 0.03, 0.046, 0.008, 1), at(px * W, 1.21, pf - 0.021, 0.08), c.gear, MAT.nylon, chest);
      b.part(box(0.018, 0.012, 0.006, 0.003, 1), at(px * W, 1.197, pf - 0.044), '#151515', MAT.hard, chest);
    }
    // Blank hook-and-loop panel (no insignia).
    b.part(box(0.1, 0.045, 0.004, 0.002, 1), at(0.055 * W, 1.385, pf - 0.002), '#2b2c28', MAT.knit, chest);
    // Radio in its pouch on the left chest; antenna up beside the strap, a coiled lead to the shoulder.
    b.part(box(0.05, 0.1, 0.04, 0.009), at(-0.1 * W, 1.355, pf - 0.02), c.gear, MAT.nylon, chest);
    b.part(box(0.044, 0.04, 0.034, 0.006), at(-0.1 * W, 1.42, pf - 0.02), '#151617', MAT.hard, chest);
    b.part(new CapsuleGeometry(0.0045, 0.11, 2, 6), at(-0.112 * W, 1.5, pf - 0.012, 0.12), '#111111', MAT.rubber, chest);
    b.sweep([new Vector3(-0.088 * W, 1.43, pf - 0.03), new Vector3(-0.06 * W, 1.46, pf - 0.02), new Vector3(-0.1 * W, 1.49, pf + 0.04), new Vector3(-0.14 * W, 1.5, -0.08)], [0.004, 0.004, 0.004, 0.004], { color: '#151515', mat: MAT.rubber, segments: 5, samples: 10, w: chest });
    // Back: hydration panel and a drag handle.
    b.part(box(0.21, 0.24, 0.05, 0.02), at(0, 1.24, pb + 0.024), c.gear, MAT.nylon, chest);
    b.sweep([new Vector3(-0.04, 1.4, pb - 0.01), new Vector3(-0.03, 1.43, pb - 0.004), new Vector3(0.03, 1.43, pb - 0.004), new Vector3(0.04, 1.4, pb - 0.01)], [0.007, 0.007, 0.007, 0.007], { color: '#1b1c1a', mat: MAT.nylon, segments: 6, samples: 10, w: chest, flatten: 0.35 });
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
    if (suit) {
      // Tie down the shirt front: knot, then two panels following the chest.
      const chestW: Weights = [[BONE.chest, 1]];
      b.part(box(0.03, 0.028, 0.016, 0.006, 1), at(0, 1.488, -0.097 * W, 0.3), c.gear, MAT.cloth, chestW);
      b.part(box(0.042, 0.15, 0.007, 0.003, 1), at(0, 1.4, -0.125 * W, 0.26), c.gear, MAT.cloth, chestW);
      b.part(box(0.05, 0.16, 0.007, 0.003, 1), at(0, 1.255, -0.142 * W, -0.06), c.gear, MAT.cloth, chestW);
    }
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
    if (spec.vest) {
      // Combat-shirt sleeve pocket with a blank hook-and-loop panel, and an elbow patch.
      const armW: Weights = [[arm, 1]];
      b.part(box(0.012, 0.1, 0.078, 0.005, 1), at(ax + s * 0.057 * W, 1.355, -0.004), sleeve, MAT.cloth, armW);
      b.part(box(0.004, 0.05, 0.06, 0.002, 1), at(ax + s * 0.0638 * W, 1.365, -0.004), '#2b2c28', MAT.knit, armW);
      b.part(box(0.014, 0.024, 0.082, 0.006, 1), at(ax + s * 0.058 * W, 1.41, -0.004), sleeve, MAT.cloth, armW);
      b.ellipsoid(new Vector3(ax, 1.19, 0.043 * W), new Vector3(0.042 * W, 0.05, 0.012), 4, 10, [[arm, 0.5], [fore, 0.5]], () => ({ color: sleeve, mat: MAT.nylon }), (_u, d) => {
        if (d.z < 0) d.z *= 0.2;
      });
    }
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
  const faceBand = (u: number, x: number, z: number) => z < hc.z - 0.05 && u > 0.04 && u < 0.29 && Math.abs(x) < 0.064;
  // Eye sockets, in the head's unit-sphere directions and in bind-pose space.
  const sdx = EYE.x / hr.x;
  const sdy = (EYE.y - hc.y) / hr.y;
  const socketDir = (dx: number, dy: number) => ((Math.abs(dx) - sdx) / 0.2) ** 2 + ((dy - sdy) / 0.12) ** 2;
  const socketPos = (x: number, y: number) => socketDir(x / hr.x, (y - hc.y) / hr.y);
  const skin = new Color(c.skin);
  const shade = (k: number) => '#' + skin.clone().multiplyScalar(k).getHexString();
  const headShape = (u: number, d: Vector3) => {
    // Jaw narrows toward the chin; the back of the skull is fuller.
    if (u < -0.1) {
      const k = (-0.1 - u) / 0.9;
      d.x *= 1 - 0.32 * k ** 1.1;
      if (d.z > 0) d.z *= 1 - 0.25 * k;
    }
    if (d.z > 0 && u > -0.2) d.z *= 1.06;
    // Sockets the eyeballs sit in, brow ridge above them.
    const q = socketDir(d.x, d.y);
    if (d.z < -0.5 && q < 1) d.z *= 1 - 0.16 * (1 - q) ** 2;
    if (d.z < -0.7 && u > 0.2 && u < 0.3) d.z *= 1.03;
    // Nose under the fabric.
    if (d.z < -0.85 && Math.abs(d.x) < 0.18 && u > -0.12 && u < 0.12) d.z *= 1.1 - Math.abs(u) * 0.4;
  };
  /** A point `off` metres outside the head surface, at latitude u and longitude phi. */
  const onHead = (u: number, phi: number, off: number) => {
    const th = Math.acos(u);
    const d = new Vector3(Math.sin(th) * Math.cos(phi), u, Math.sin(th) * Math.sin(phi));
    headShape(u, d);
    const p = d.multiply(hr);
    return p.addScaledVector(p.clone().normalize(), off).add(hc);
  };
  b.ellipsoid(
    hc,
    hr,
    28,
    44,
    head,
    (u, x, y, z) => {
      if (faceBand(u, x, z)) {
        // Eye band: skin, shaded toward the sockets.
        const q = socketPos(x, y);
        return { color: q < 2.2 ? shade(0.62 + 0.38 * Math.min(1, q / 2.2)) : c.skin, mat: MAT.skin };
      }
      if (bare) {
        // Short hair over the crown and the back of the head; skin elsewhere.
        const back = z - hc.z;
        if (u > 0.42 - 0.25 * Math.max(0, back / hr.z) || (back > 0.02 && u > -0.42)) return { color: c.head, mat: MAT.hair };
        return { color: c.skin, mat: MAT.skin };
      }
      if (spec.headGear === 'beanie') {
        if (u > 0.36) return { color: c.head, mat: MAT.knit };
        if (z > hc.z && u > -0.4) return { color: '#2a2420', mat: MAT.hair };
        if (u < 0.04) return { color: c.mask, mat: MAT.knit };
        return { color: c.skin, mat: MAT.skin };
      }
      return { color: c.mask, mat: MAT.knit };
    },
    headShape,
  );
  // Eyes: the pole of the lathe faces forward so the iris and pupil are
  // exact rings; the back half stays inside the head and is left out.
  const er = EYE.radius;
  const eyeProfile = [0, 0.17, 0.24, 0.5, 0.6, 0.95, 1.4, 1.9].map((t) => new Vector2(Math.sin(t) * er, -Math.cos(t) * er));
  const iris = new Color(c.iris);
  for (const s of [-1, 1]) {
    const eye = new LatheGeometry(eyeProfile, 10).rotateX(Math.PI / 2);
    const eyeBone = s < 0 ? BONE.eyeL : BONE.eyeR;
    b.paintedPart(
      eye,
      at(s * EYE.x, EYE.y, EYE.z),
      (p) => {
        const t = Math.acos(Math.max(-1, Math.min(1, -p.z / er)));
        if (t < EYE.pupil) return { color: '#0a0a0b', mat: MAT.eye };
        if (t < 0.3) return { color: '#' + iris.clone().multiplyScalar(1.25).getHexString(), mat: MAT.eye };
        if (t < EYE.iris) return { color: '#' + iris.clone().multiplyScalar(0.7).getHexString(), mat: MAT.eye };
        return { color: t < 1.2 ? '#a39b8e' : '#7d766c', mat: MAT.eye };
      },
      [[eyeBone, 1]],
    );
    const ec = new Vector3(s * EYE.x, EYE.y, EYE.z);
    const lidR = new Vector3(EYE.lid, EYE.lid, EYE.lid);
    // Upper lid (blinks on its own bone); its margin tucks onto the eye, dark like lashes.
    b.ellipsoid(ec, lidR, 4, 14, [[s < 0 ? BONE.lidL : BONE.lidR, 1]], (u) => (u < 0.4 ? { color: '#201915', mat: MAT.hair } : { color: shade(0.9), mat: MAT.skin }), (u, d) => {
      if (u < 0.4) d.multiplyScalar(0.93);
    }, [1, EYE.upperEdge]);
    // Lower lid (still).
    b.ellipsoid(ec, lidR, 3, 14, head, (u) => ({ color: u > -0.35 ? shade(0.8) : shade(0.92), mat: MAT.skin }), (u, d) => {
      if (u > -0.35) d.multiplyScalar(0.94);
    }, [EYE.lowerEdge, -1]);
    // Brow, slightly arched, just above the socket.
    b.ellipsoid(new Vector3(s * (EYE.x + 0.002), EYE.y + 0.0165, -0.0885), new Vector3(0.0185, 0.0034, 0.0042), 3, 8, head, () => ({ color: '#231d19', mat: MAT.hair }), (_u, d) => {
      d.y -= d.x * d.x * 0.5;
      d.z += Math.abs(d.x) * 0.5;
    });
  }
  // Ears (under the fabric for masked heads).
  const earSkin = spec.headGear === 'beanie' || bare;
  for (const s of [-1, 1]) b.ellipsoid(new Vector3(s * 0.076, 1.682, 0.008), new Vector3(0.014, 0.03, 0.02), 5, 8, head, () => ({ color: earSkin ? c.skin : c.mask, mat: earSkin ? MAT.skin : MAT.knit }));
  if (bare) {
    // Mouth and a coiled earpiece (security detail).
    b.ellipsoid(new Vector3(0, 1.613, -0.083), new Vector3(0.019, 0.0045, 0.006), 3, 10, head, () => ({ color: shade(0.62), mat: MAT.skin }));
    b.ellipsoid(new Vector3(0, 1.6045, -0.08), new Vector3(0.017, 0.004, 0.006), 3, 10, head, () => ({ color: shade(0.8), mat: MAT.skin }));
    if (suit) {
      b.ellipsoid(new Vector3(0.082, 1.678, 0.004), new Vector3(0.006, 0.009, 0.006), 3, 8, head, () => ({ color: '#1c1c1c', mat: MAT.rubber }));
      b.sweep([new Vector3(0.084, 1.668, 0.008), new Vector3(0.08, 1.63, 0.03), new Vector3(0.07, 1.57, 0.05), new Vector3(0.06, 1.52, 0.07)], [0.0018, 0.0018, 0.0018, 0.0018], { color: '#cfd2d4', mat: MAT.rubber, segments: 4, samples: 10, w: [[BONE.head, 0.5], [BONE.chest, 0.5]] });
    }
  }

  if (spec.headGear === 'helmet') {
    // Shell, rim, side rails and a front mount.
    // Lower edge: deeper at the back, up at the brow in front so the eyes show.
    const helmetEdge = (u: number, d: Vector3) => {
      if (d.z > 0) d.y -= 0.12 * d.z * (1 - u);
      else d.y += 0.38 * -d.z * ((1 - u) / 1.05) ** 2;
    };
    b.ellipsoid(new Vector3(0, 1.705, 0.0), new Vector3(0.1, 0.098, 0.115), 9, 26, head, () => ({ color: c.head, mat: spec.helmetCover ? MAT.cloth : MAT.hard }), helmetEdge, [1, -0.05]);
    if (spec.helmetCover) {
      // Hook-and-loop patches on the cover (blank) and a rear strobe pouch.
      b.part(box(0.06, 0.035, 0.012, 0.004, 1), at(0, 1.79, 0.07, -0.95), '#2b2c28', MAT.knit, head);
      b.part(box(0.035, 0.03, 0.02, 0.006, 1), at(0, 1.725, 0.116, 0.2), c.gear, MAT.nylon, head);
    }
    // Chin strap: from the rails, along the jaw, under the chin.
    const strap: Vector3[] = [];
    for (const [u, a] of [[0.0, 0.3], [-0.45, 0.55], [-0.8, 0.95]] as const) strap.push(onHead(u, Math.PI + a, 0.006));
    strap.push(onHead(-0.97, -Math.PI / 2, 0.006));
    for (const [u, a] of [[-0.8, 0.95], [-0.45, 0.55], [0.0, 0.3]] as const) strap.push(onHead(u, -a, 0.006));
    b.sweep(strap, strap.map(() => 0.0042), { color: '#1a1a19', mat: MAT.nylon, segments: 5, samples: 28, w: head });
    // Rubber rim along the edge.
    b.ellipsoid(new Vector3(0, 1.705, 0.0), new Vector3(0.104, 0.1, 0.119), 1, 26, head, () => ({ color: '#1b1c1b', mat: MAT.rubber }), helmetEdge, [0.06, -0.05]);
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
    b.ellipsoid(new Vector3(0, 1.71, 0.002), new Vector3(0.088, 0.09, 0.1), 7, 22, head, () => ({ color: c.head, mat: MAT.cloth }), (u, d) => {
      // The band rises to the brow in front.
      if (d.z < 0) d.y += 0.32 * -d.z * (1 - u) ** 2;
    }, [1, 0.0]);
    b.part(box(0.15, 0.012, 0.085, 0.005, 1), at(0, 1.742, -0.112, 0.16), c.head, MAT.cloth, head);
  } else {
    // Knit beanie with a folded brim.
    b.ellipsoid(new Vector3(0, 1.718, 0.0), new Vector3(0.085, 0.09, 0.099), 7, 22, head, () => ({ color: c.head, mat: MAT.knit }), undefined, [1, 0.4]);
    b.loft(
      [
        { x: 0, y: 1.758, z: 0, rx: 0.086, rz: 0.099, w: head },
        { x: 0, y: 1.728, z: 0, rx: 0.087, rz: 0.1, w: head },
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

  if (spec.headset) {
    // Radio headset: an ear cup on each side, joined by a band over the cap or clipped to the helmet rails.
    for (const s of [-1, 1]) {
      b.part(new CylinderGeometry(0.034, 0.037, 0.03, 18).rotateZ(Math.PI / 2), at(s * 0.095, 1.676, 0.006), '#1d1e1d', MAT.hard, head);
      b.part(new CylinderGeometry(0.024, 0.026, 0.006, 16).rotateZ(Math.PI / 2), at(s * 0.112, 1.676, 0.006), '#141515', MAT.rubber, head);
      if (spec.headGear === 'helmet') b.part(box(0.008, 0.045, 0.014, 0.003, 1), at(s * 0.105, 1.714, 0.006), '#181818', MAT.hard, head);
    }
    if (spec.headGear !== 'helmet') {
      const band: Vector3[] = [];
      for (let i = 0; i <= 8; i++) {
        const a = Math.PI * (i / 8);
        band.push(new Vector3(-Math.cos(a) * 0.104, 1.7 + Math.sin(a) * 0.115, 0.012));
      }
      b.sweep(band, band.map(() => 0.006), { color: '#1a1b1a', mat: MAT.hard, segments: 6, samples: 24, w: head, flatten: 0.45 });
    }
    // Boom microphone from the left cup round to the mouth.
    b.sweep([new Vector3(-0.11, 1.665, -0.01), new Vector3(-0.1, 1.635, -0.06), new Vector3(-0.06, 1.615, -0.098), new Vector3(-0.03, 1.612, -0.103)], [0.003, 0.003, 0.003, 0.003], { color: '#121212', mat: MAT.rubber, segments: 5, samples: 12, w: head, roundEnd: true });
  }

  return b.build({ cavity: true });
}
