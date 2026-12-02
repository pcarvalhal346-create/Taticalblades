import type { DataTexture } from 'three';
import { colorTexture, normalMapFromHeight, patternHeight, remap, grayTexture, type SurfacePattern } from './proceduralTextures';

export interface PatternTextures {
  normal: DataTexture;
  roughness: DataTexture;
  color?: DataTexture;
}

interface ColorRamp {
  dark: [number, number, number];
  light: [number, number, number];
}

/** Optional colour ramps for patterns whose colour varies (wood, carbon…). */
const COLOR_RAMPS: Partial<Record<SurfacePattern, ColorRamp>> = {
  wood: { dark: [74, 44, 24], light: [146, 97, 58] },
  carbon: { dark: [16, 17, 19], light: [58, 60, 64] },
  textile: { dark: [44, 47, 36], light: [78, 82, 64] },
};

const NORMAL_STRENGTH: Record<SurfacePattern, number> = {
  brushed: 1.2,
  satin: 0.8,
  stonewash: 2.2,
  carbon: 3,
  grip: 6,
  rubber: 2.5,
  wood: 1.2,
  textile: 4,
  bench: 1.6,
};

const ROUGHNESS_RANGE: Record<SurfacePattern, [number, number]> = {
  brushed: [0.75, 1],
  satin: [0.85, 1],
  stonewash: [0.7, 1],
  carbon: [0.8, 1],
  grip: [0.8, 1],
  rubber: [0.9, 1],
  wood: [0.75, 1],
  textile: [0.85, 1],
  bench: [0.6, 1],
};

/**
 * Lazily generated, shared procedural textures. Textures are created once
 * per pattern and reused by every material that needs them (texture reuse);
 * `dispose()` frees them all, e.g. on shutdown.
 */
export class TextureLibrary {
  private readonly cache = new Map<SurfacePattern, PatternTextures>();
  private readonly repeated = new Map<string, PatternTextures>();

  constructor(private readonly size = 512) {}

  get(pattern: SurfacePattern): PatternTextures {
    const hit = this.cache.get(pattern);
    if (hit) return hit;
    const height = patternHeight(pattern, this.size);
    const [lo, hi] = ROUGHNESS_RANGE[pattern];
    const entry: PatternTextures = {
      normal: normalMapFromHeight(height, this.size, NORMAL_STRENGTH[pattern]),
      // Roughness maps multiply the material roughness factor (glTF G channel).
      roughness: grayTexture(remap(height, lo, hi), this.size),
    };
    const ramp = COLOR_RAMPS[pattern];
    if (ramp) entry.color = colorTexture(height, this.size, ramp.dark, ramp.light);
    for (const t of [entry.normal, entry.roughness, entry.color]) if (t) t.name = `tb:${pattern}`;
    this.cache.set(pattern, entry);
    return entry;
  }

  /**
   * Same textures with a given UV repeat. Clones share the image source, so
   * the GPU uploads each pattern only once regardless of repeat variants.
   */
  getRepeated(pattern: SurfacePattern, repeat: number): PatternTextures {
    if (repeat === 1) return this.get(pattern);
    const key = `${pattern}:${repeat}`;
    const hit = this.repeated.get(key);
    if (hit) return hit;
    const base = this.get(pattern);
    const clone = (t: DataTexture) => {
      const c = t.clone();
      c.repeat.set(repeat, repeat);
      c.needsUpdate = true;
      return c;
    };
    const entry: PatternTextures = { normal: clone(base.normal), roughness: clone(base.roughness), color: base.color && clone(base.color) };
    this.repeated.set(key, entry);
    return entry;
  }

  /** True for textures owned by this library (must never be disposed by models). */
  static isLibraryTexture(texture: { name?: string } | null | undefined): boolean {
    return !!texture?.name?.startsWith('tb:');
  }

  get count(): number {
    return this.cache.size;
  }

  dispose(): void {
    for (const entry of this.cache.values()) {
      entry.normal.dispose();
      entry.roughness.dispose();
      entry.color?.dispose();
    }
    for (const entry of this.repeated.values()) {
      entry.normal.dispose();
      entry.roughness.dispose();
      entry.color?.dispose();
    }
    this.cache.clear();
    this.repeated.clear();
  }
}
