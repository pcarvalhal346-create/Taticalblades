import type { Rect, Solid } from '../../game/mission/geometry';

/**
 * Baked ground lighting for missions (realism pass). The ground is a single
 * flat plane at y = 0, so its lighting from static sources can be
 * precomputed once per level into a small texture instead of being shaded
 * with shadow maps every frame:
 *
 *  - R: warm lamp light, occluded by the level's solids (soft lamp shadows),
 *  - G: ambient occlusion (contact darkening at the foot of walls/objects),
 *  - B: moonlight visibility (shadows of everything toward the moon),
 *  - A: a smooth wetness field; the shader turns it into puddles.
 *
 * Pure maths on level data (no DOM/WebGL), so it is unit-tested in Node and
 * identical on every device; it runs once when a mission loads. Purely
 * visual: gameplay light stays in `game/mission/perception`.
 */

export interface BakeLamp {
  x: number;
  y: number;
  z: number;
}

export interface GroundBakeInput {
  /** Area to bake (world XZ). Outside it the shader uses neutral values. */
  area: Rect;
  /** Texels per metre (2–4 is plenty: everything baked here is soft). */
  density: number;
  lamps: readonly BakeLamp[];
  /** Occluders (opaque boxes from `base` to `height`). */
  solids: readonly Solid[];
  /** Unit vector toward the moon (y > 0). */
  moonDirection: { x: number; y: number; z: number };
  /** Horizontal reach of a lamp's light (m). */
  lampRange?: number;
  seed?: number;
}

export interface GroundBake {
  width: number;
  height: number;
  /** RGBA8, row-major from area.minZ (row 0) to area.maxZ, minX → maxX. */
  data: Uint8Array;
  /** Brightest lamp texel before normalisation (irradiance units of `lampIrradiance`). */
  lampPeak: number;
}

/** Height of the ground point used for visibility tests (avoids self-hits). */
const GROUND_EPS = 0.03;

/**
 * Irradiance of a downward street lamp at a ground point, normalised to 1
 * straight under a lamp head 4 m up. Inverse-square with the cosine at the
 * ground and a downward-facing lobe, windowed smoothly to zero at `range`.
 */
export function lampIrradiance(dx: number, dz: number, h: number, range: number): number {
  const horiz2 = dx * dx + dz * dz;
  const r2 = horiz2 + h * h;
  const r = Math.sqrt(r2);
  const cos = h / r;
  const window = Math.max(0, 1 - (horiz2 / (range * range)) ** 2) ** 2;
  // cos (ground) × cos² (lamp head lobe) / r², normalised to h = 4 under the lamp.
  return ((cos * cos * cos) / r2) * 16 * window;
}

/**
 * Whether the 3D segment a→b passes through the box (slab test on the
 * parameter interval). Touching the faces counts as clear.
 */
export function segmentHitsBox(ax: number, ay: number, az: number, bx: number, by: number, bz: number, s: Solid): boolean {
  let t0 = 0;
  let t1 = 1;
  const slab = (a: number, d: number, lo: number, hi: number): boolean => {
    if (Math.abs(d) < 1e-9) return a > lo && a < hi;
    let u0 = (lo - a) / d;
    let u1 = (hi - a) / d;
    if (u0 > u1) [u0, u1] = [u1, u0];
    if (u0 > t0) t0 = u0;
    if (u1 < t1) t1 = u1;
    return t0 < t1;
  };
  return (
    slab(ax, bx - ax, s.minX, s.maxX) &&
    slab(az, bz - az, s.minZ, s.maxZ) &&
    slab(ay, by - ay, s.base ?? 0, s.height) &&
    t1 - t0 > 1e-4
  );
}

/**
 * Whether a ground point (x, 0, z) is in the shadow of the box for a
 * directional light: the ray toward the light, p + t·(dx, 1, dz) for heights
 * t, must cross the box's footprint while t is within [base, height].
 */
export function inDirectionalShadow(x: number, z: number, dx: number, dz: number, s: Solid): boolean {
  let lo = Math.max(GROUND_EPS, s.base ?? 0);
  let hi = s.height;
  const axis = (p: number, d: number, min: number, max: number): boolean => {
    if (Math.abs(d) < 1e-9) return p > min && p < max;
    let u0 = (min - p) / d;
    let u1 = (max - p) / d;
    if (u0 > u1) [u0, u1] = [u1, u0];
    if (u0 > lo) lo = u0;
    if (u1 < hi) hi = u1;
    return lo < hi;
  };
  return axis(x, dx, s.minX, s.maxX) && axis(z, dz, s.minZ, s.maxZ) && lo < hi;
}

/** Distance from a point to a rectangle (0 inside). */
function rectDistance(x: number, z: number, r: Rect): number {
  const dx = Math.max(r.minX - x, 0, x - r.maxX);
  const dz = Math.max(r.minZ - z, 0, z - r.maxZ);
  return Math.hypot(dx, dz);
}

function hash(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, seed);
  const b = hash(ix + 1, iz, seed);
  const c = hash(ix, iz + 1, seed);
  const d = hash(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/** Smooth 0…1 field for puddles: large blobs with a finer ragged edge. */
export function wetnessAt(x: number, z: number, seed = 7): number {
  let v = 0;
  let amp = 0.55;
  let f = 0.11;
  for (let o = 0; o < 4; o++) {
    v += amp * valueNoise(x * f + o * 17.3, z * f - o * 9.1, seed + o);
    f *= 2.1;
    amp *= 0.5;
  }
  return Math.min(1, Math.max(0, (v - 0.12) / 0.82));
}

function overlaps(r: Rect, minX: number, minZ: number, maxX: number, maxZ: number): boolean {
  return r.maxX > minX && r.minX < maxX && r.maxZ > minZ && r.minZ < maxZ;
}

/** Bake the ground lighting. ~60k texels for a 90 × 70 m level at 3 texels/m. */
export function bakeGround(input: GroundBakeInput): GroundBake {
  const { area, density, lamps } = input;
  const range = input.lampRange ?? 11;
  const seed = input.seed ?? 7;
  const width = Math.max(2, Math.ceil((area.maxX - area.minX) * density));
  const height = Math.max(2, Math.ceil((area.maxZ - area.minZ) * density));
  const sx = (area.maxX - area.minX) / width;
  const sz = (area.maxZ - area.minZ) / height;
  const solids = input.solids.filter((s) => !s.seeThrough && s.height > (s.base ?? 0) + 0.05);

  const md = input.moonDirection;
  const mdx = md.x / Math.max(0.05, md.y);
  const mdz = md.z / Math.max(0.05, md.y);
  // Footprint of each solid's moon shadow (the box swept toward the ground).
  const moonReach = solids.map((s) => {
    const rx = -mdx * s.height;
    const rz = -mdz * s.height;
    return { s, minX: Math.min(s.minX, s.minX + rx), maxX: Math.max(s.maxX, s.maxX + rx), minZ: Math.min(s.minZ, s.minZ + rz), maxZ: Math.max(s.maxZ, s.maxZ + rz) };
  }).filter((r) => overlaps(area, r.minX, r.minZ, r.maxX, r.maxZ));
  // Only objects standing on the ground darken it by contact.
  const AO_REACH = 1.6;
  const aoSolids = solids.filter((s) => (s.base ?? 0) < 0.4);
  // Per lamp: solids that can sit between it and a ground point in range,
  // minus the lamp's own post (a wedge of shadow the light meter ignores).
  const lampSolids = lamps.map((l) =>
    solids.filter((s) => overlaps(s, l.x - range, l.z - range, l.x + range, l.z + range) && rectDistance(l.x, l.z, s) > 1.2),
  );

  const lampRaw = new Float32Array(width * height);
  const ao = new Float32Array(width * height);
  const moon = new Float32Array(width * height);
  let lampPeak = 0;

  for (let j = 0; j < height; j++) {
    const z = area.minZ + (j + 0.5) * sz;
    // Row culling keeps the bake fast (a few tens of ms for a full level).
    const rowMoon = moonReach.filter((r) => z > r.minZ && z < r.maxZ).map((r) => r.s);
    const rowAo = aoSolids.filter((s) => z > s.minZ - AO_REACH && z < s.maxZ + AO_REACH);
    const rowLamps: number[] = [];
    const rowLampSolids: Solid[][] = [];
    for (let li = 0; li < lamps.length; li++) {
      const l = lamps[li];
      if (Math.abs(z - l.z) >= range) continue;
      rowLamps.push(li);
      const z0 = Math.min(z, l.z);
      const z1 = Math.max(z, l.z);
      rowLampSolids.push(lampSolids[li].filter((s) => s.maxZ >= z0 && s.minZ <= z1));
    }
    for (let i = 0; i < width; i++) {
      const x = area.minX + (i + 0.5) * sx;
      const k = j * width + i;

      let light = 0;
      for (let n = 0; n < rowLamps.length; n++) {
        const l = lamps[rowLamps[n]];
        const dx = x - l.x;
        const dz = z - l.z;
        if (dx * dx + dz * dz >= range * range) continue;
        const e = lampIrradiance(dx, dz, l.y, range);
        if (e < 1e-4) continue;
        let blocked = false;
        const x0 = Math.min(x, l.x);
        const x1 = Math.max(x, l.x);
        for (const s of rowLampSolids[n]) {
          if (s.maxX < x0 || s.minX > x1) continue;
          if (segmentHitsBox(x, GROUND_EPS, z, l.x, l.y, l.z, s)) {
            blocked = true;
            break;
          }
        }
        if (!blocked) light += e;
      }
      lampRaw[k] = light;
      if (light > lampPeak) lampPeak = light;

      let shadow = false;
      for (const s of rowMoon) {
        if (inDirectionalShadow(x, z, mdx, mdz, s)) {
          shadow = true;
          break;
        }
      }
      moon[k] = shadow ? 0 : 1;

      let occ = 0;
      for (const s of rowAo) {
        if (x < s.minX - AO_REACH || x > s.maxX + AO_REACH) continue;
        const d = rectDistance(x, z, s);
        if (d >= AO_REACH) continue;
        // Taller objects occlude more sky; inside a footprint stays dark.
        const tall = Math.min(1, (s.height - (s.base ?? 0)) / 2);
        const c = (1 - d / AO_REACH) ** 2 * (0.35 + 0.35 * tall);
        occ = 1 - (1 - occ) * (1 - c);
      }
      ao[k] = 1 - Math.min(0.75, occ);
    }
  }

  // Soften the hard moon shadow edges (penumbra) with a small box blur.
  const moonSoft = blur(moon, width, height, Math.max(1, Math.round(density * 0.25)));
  const lampSoft = blur(lampRaw, width, height, 1);
  const norm = lampPeak > 0 ? 1 / Math.min(lampPeak, 1.4) : 0;
  const data = new Uint8Array(width * height * 4);
  for (let j = 0; j < height; j++) {
    const z = area.minZ + (j + 0.5) * sz;
    for (let i = 0; i < width; i++) {
      const x = area.minX + (i + 0.5) * sx;
      const k = j * width + i;
      // sqrt encoding keeps precision in the dim tails of the pools.
      data[k * 4] = Math.round(Math.sqrt(Math.min(1, lampSoft[k] * norm)) * 255);
      data[k * 4 + 1] = Math.round(ao[k] * 255);
      data[k * 4 + 2] = Math.round(moonSoft[k] * 255);
      data[k * 4 + 3] = Math.round(wetnessAt(x, z, seed) * 255);
    }
  }
  return { width, height, data, lampPeak: Math.min(lampPeak, 1.4) };
}

function blur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let s = 0;
      let n = 0;
      for (let o = -r; o <= r; o++) {
        const x = Math.min(w - 1, Math.max(0, i + o));
        s += src[j * w + x];
        n++;
      }
      tmp[j * w + i] = s / n;
    }
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let s = 0;
      let n = 0;
      for (let o = -r; o <= r; o++) {
        const y = Math.min(h - 1, Math.max(0, j + o));
        s += tmp[y * w + i];
        n++;
      }
      out[j * w + i] = s / n;
    }
  }
  return out;
}
