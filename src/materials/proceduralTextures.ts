import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three';

/**
 * Procedural, tileable texture generation in plain JS (no canvas), so it is
 * deterministic, works in unit tests and never requires downloaded files.
 * All generators return height/colour fields; helpers turn them into
 * DataTextures (normal, roughness, colour).
 */

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Tileable value noise with independent lattice resolution per axis (anisotropy). */
export function valueNoise(size: number, cellsX: number, cellsY: number, seed: number): Float32Array {
  const random = rng(seed);
  const lattice = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < lattice.length; i++) lattice[i] = random();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cellsY;
    const y0 = Math.floor(fy);
    const ty = smooth(fy - y0);
    const r0 = (y0 % cellsY) * cellsX;
    const r1 = ((y0 + 1) % cellsY) * cellsX;
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cellsX;
      const x0 = Math.floor(fx);
      const tx = smooth(fx - x0);
      const c0 = x0 % cellsX;
      const c1 = (x0 + 1) % cellsX;
      const a = lattice[r0 + c0] + (lattice[r0 + c1] - lattice[r0 + c0]) * tx;
      const b = lattice[r1 + c0] + (lattice[r1 + c1] - lattice[r1 + c0]) * tx;
      out[y * size + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/** Fractal sum of value noise, normalised to 0..1. */
export function fbm(size: number, cellsX: number, cellsY: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const layer = valueNoise(size, cellsX << o, cellsY << o, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += layer[i] * amplitude;
    total += amplitude;
    amplitude *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Rasterise wrapped line segments into a height field (used for scratches). */
export function strokes(
  size: number,
  count: number,
  seed: number,
  options: { minLen: number; maxLen: number; angle?: number; angleJitter?: number; strength?: [number, number] },
  into: Float32Array = new Float32Array(size * size),
): Float32Array {
  const random = rng(seed);
  const [sMin, sMax] = options.strength ?? [0.3, 1];
  for (let i = 0; i < count; i++) {
    const len = options.minLen + random() * (options.maxLen - options.minLen);
    const angle = options.angle !== undefined ? options.angle + (random() - 0.5) * (options.angleJitter ?? 0) : random() * Math.PI;
    const strength = sMin + random() * (sMax - sMin);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let x = random() * size;
    let y = random() * size;
    for (let s = 0; s < len; s++) {
      const ix = ((Math.round(x) % size) + size) % size;
      const iy = ((Math.round(y) % size) + size) % size;
      const idx = iy * size + ix;
      into[idx] = Math.max(into[idx], strength);
      x += dx;
      y += dy;
    }
  }
  return into;
}

/** Wrapped 3×3 box blur. */
export function blur(field: Float32Array, size: number, passes = 1): Float32Array {
  let src = field;
  for (let p = 0; p < passes; p++) {
    const dst = new Float32Array(src.length);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let sum = 0;
        for (let oy = -1; oy <= 1; oy++) {
          const row = ((y + oy + size) % size) * size;
          for (let ox = -1; ox <= 1; ox++) sum += src[row + ((x + ox + size) % size)];
        }
        dst[y * size + x] = sum / 9;
      }
    }
    src = dst;
  }
  return src;
}

function makeTexture(data: Uint8Array, size: number, srgb: boolean): DataTexture {
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Tangent-space normal map (OpenGL convention, as glTF/three expect). */
export function normalMapFromHeight(height: Float32Array, size: number, strength: number): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const up = ((y - 1 + size) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const left = (x - 1 + size) % size;
      const right = (x + 1) % size;
      const dx = (height[y * size + right] - height[y * size + left]) * strength;
      const dy = (height[down + x] - height[up + x]) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  return makeTexture(data, size, false);
}

/** Grayscale field → texture in the green channel (glTF roughness convention) and all channels. */
export function grayTexture(field: Float32Array, size: number, srgb = false): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < field.length; i++) {
    const v = Math.round(Math.min(1, Math.max(0, field[i])) * 255);
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return makeTexture(data, size, srgb);
}

/** Two-colour gradient map driven by a field (sRGB colour texture). */
export function colorTexture(field: Float32Array, size: number, dark: [number, number, number], light: [number, number, number]): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < field.length; i++) {
    const t = Math.min(1, Math.max(0, field[i]));
    data[i * 4] = Math.round(dark[0] + (light[0] - dark[0]) * t);
    data[i * 4 + 1] = Math.round(dark[1] + (light[1] - dark[1]) * t);
    data[i * 4 + 2] = Math.round(dark[2] + (light[2] - dark[2]) * t);
    data[i * 4 + 3] = 255;
  }
  return makeTexture(data, size, true);
}

/** Map a field into [lo, hi] (for roughness variation). */
export function remap(field: Float32Array, lo: number, hi: number): Float32Array {
  const out = new Float32Array(field.length);
  for (let i = 0; i < field.length; i++) out[i] = lo + (hi - lo) * field[i];
  return out;
}

// ---------------------------------------------------------------- height fields

export type SurfacePattern = 'brushed' | 'stonewash' | 'carbon' | 'grip' | 'rubber' | 'wood' | 'textile' | 'satin' | 'bench';

export function patternHeight(pattern: SurfacePattern, size: number): Float32Array {
  switch (pattern) {
    case 'brushed': {
      // Long horizontal streaks: very coarse along X, very fine along Y.
      const a = fbm(size, 2, size / 2, 2, 11);
      const b = valueNoise(size, 8, size / 4, 12);
      return a.map((v, i) => v * 0.75 + b[i] * 0.25);
    }
    case 'satin':
      return fbm(size, 4, 64, 3, 21).map((v, i, arr) => v * 0.6 + arr[(i * 7) % arr.length] * 0.1);
    case 'stonewash': {
      const field = strokes(size, Math.round(size * size * 0.012), 31, { minLen: size * 0.01, maxLen: size * 0.05, strength: [0.2, 1] });
      const base = fbm(size, 8, 8, 3, 32);
      const blurred = blur(field, size, 1);
      return blurred.map((v, i) => v * 0.8 + base[i] * 0.2);
    }
    case 'carbon': {
      // 2×2 twill weave of tows.
      const out = new Float32Array(size * size);
      const tows = 16;
      const cell = size / tows;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const cx = Math.floor(x / cell);
          const cy = Math.floor(y / cell);
          const horizontal = (cx + cy) % 4 < 2;
          const u = ((horizontal ? y : x) % cell) / cell;
          const ridge = Math.sin(u * Math.PI);
          out[y * size + x] = horizontal ? 0.55 + ridge * 0.45 : 0.45 + ridge * 0.4;
        }
      }
      return out;
    }
    case 'grip': {
      const out = new Float32Array(size * size);
      const period = size / 16;
      const fine = valueNoise(size, 64, 64, 41);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const a = (((x + y) % period) + period) % period / period;
          const b = (((x - y) % period) + period) % period / period;
          const h = 1 - Math.max(Math.abs(a - 0.5), Math.abs(b - 0.5)) * 2;
          out[y * size + x] = Math.min(1, h * 1.3) * 0.9 + fine[y * size + x] * 0.1;
        }
      }
      return out;
    }
    case 'rubber':
      return fbm(size, 48, 48, 2, 51);
    case 'wood': {
      const warp = fbm(size, 3, 6, 3, 61);
      const out = new Float32Array(size * size);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const w = warp[y * size + x];
          const rings = 0.5 + 0.5 * Math.sin((y / size) * Math.PI * 2 * 14 + w * 9);
          out[y * size + x] = rings * 0.8 + w * 0.2;
        }
      }
      return out;
    }
    case 'textile': {
      const out = new Float32Array(size * size);
      const threads = 32;
      const fuzz = valueNoise(size, 128, 128, 71);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const tx = (x / size) * threads;
          const ty = (y / size) * threads;
          const over = (Math.floor(tx) + Math.floor(ty)) % 2 === 0;
          const u = over ? tx - Math.floor(tx) : ty - Math.floor(ty);
          out[y * size + x] = Math.sin(u * Math.PI) * 0.85 + fuzz[y * size + x] * 0.15;
        }
      }
      return out;
    }
    case 'bench': {
      const stains = fbm(size, 4, 4, 4, 81);
      const scratches = strokes(size, Math.round(size * 0.9), 82, { minLen: size * 0.05, maxLen: size * 0.4, strength: [0.15, 0.6] });
      const fine = fbm(size, 64, 64, 2, 83);
      return stains.map((v, i) => v * 0.55 + scratches[i] * 0.3 + fine[i] * 0.15);
    }
  }
}
