import { CanvasTexture, SRGBColorSpace, type DataTexture } from 'three';
import { blur, colorTexture, fbm, grayTexture, normalMapFromHeight, remap, valueNoise } from '../../materials/proceduralTextures';

/**
 * Procedural, licence-free textures for the mission grey-box. Generated once
 * per mission scene and disposed with it.
 */
export interface SurfaceSet {
  map?: DataTexture;
  normal: DataTexture;
  roughness: DataTexture;
}

export interface MissionTextures {
  concrete: SurfaceSet;
  asphalt: SurfaceSet;
  corrugated: SurfaceSet;
  planks: SurfaceSet;
  /** Small ripples for harbour water (normal + roughness). */
  water: SurfaceSet;
  all(): Array<DataTexture | CanvasTexture>;
}

export function createMissionTextures(size: number): MissionTextures {
  const concreteH = (() => {
    const a = fbm(size, 6, 6, 4, 31);
    const b = valueNoise(size, size / 4, size / 4, 32);
    return a.map((v, i) => v * 0.85 + b[i] * 0.15);
  })();
  const asphaltH = (() => {
    const a = fbm(size, 8, 8, 4, 41);
    const b = valueNoise(size, size / 2, size / 2, 42);
    return a.map((v, i) => v * 0.55 + b[i] * 0.45);
  })();
  // Vertical ridges (vary along U only) for container sides.
  const corrugatedH = new Float32Array(size * size);
  const grime = fbm(size, 4, 8, 3, 51);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const ridge = 0.5 + 0.5 * Math.sin((x / size) * Math.PI * 2 * 8);
      corrugatedH[y * size + x] = ridge * 0.85 + grime[y * size + x] * 0.15;
    }
  }
  // Horizontal planks with grain.
  const planksH = new Float32Array(size * size);
  const grain = blur(fbm(size, 2, 32, 3, 61), size, 1);
  for (let y = 0; y < size; y++) {
    const seam = y % (size / 4) < 2 ? 0 : 1;
    for (let x = 0; x < size; x++) planksH[y * size + x] = seam * (0.6 + grain[y * size + x] * 0.4);
  }

  // Soft wind ripples: crossing low swells plus fine noise.
  const waterH = new Float32Array(size * size);
  const chop = fbm(size, 8, 8, 3, 71);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const swell = 0.5 + 0.25 * Math.sin((u * 3 + v * 2) * Math.PI * 2) + 0.25 * Math.sin((u * -2 + v * 5) * Math.PI * 2);
      waterH[y * size + x] = swell * 0.55 + chop[y * size + x] * 0.45;
    }
  }

  const set = (h: Float32Array, normal: number, rough: [number, number], ramp?: { dark: [number, number, number]; light: [number, number, number] }): SurfaceSet => ({
    normal: normalMapFromHeight(h, size, normal),
    roughness: grayTexture(remap(h, rough[0], rough[1]), size),
    map: ramp ? colorTexture(h, size, ramp.dark, ramp.light) : undefined,
  });

  const textures: MissionTextures = {
    concrete: set(concreteH, 2.2, [0.8, 1], { dark: [150, 150, 146], light: [205, 204, 198] }),
    asphalt: set(asphaltH, 0.7, [0.78, 1], { dark: [78, 79, 80], light: [116, 117, 118] }),
    corrugated: set(corrugatedH, 3.5, [0.55, 0.85]),
    planks: set(planksH, 2.5, [0.8, 1], { dark: [92, 72, 48], light: [156, 128, 90] }),
    water: set(waterH, 1.4, [0.32, 0.55]),
    all() {
      const out: Array<DataTexture | CanvasTexture> = [];
      for (const s of [this.concrete, this.asphalt, this.corrugated, this.planks, this.water]) out.push(s.normal, s.roughness, ...(s.map ? [s.map] : []));
      return out;
    },
  };
  return textures;
}

/** Soft radial gradient (white centre → transparent), for glows and blob shadows. */
export function radialTexture(size = 64, inner = 0, outer = 1): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, (size / 2) * inner, size / 2, size / 2, (size / 2) * outer);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Glyph sprite texture ("?", "!", chevron) for NPC status markers. */
export function glyphTexture(glyph: '?' | '!' | 'target', color: string, size = 64): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(11,12,14,0.72)';
  ctx.strokeStyle = color;
  ctx.lineWidth = size * 0.06;
  if (glyph === 'target') {
    // Downward chevron.
    ctx.beginPath();
    ctx.moveTo(size * 0.18, size * 0.28);
    ctx.lineTo(size * 0.5, size * 0.72);
    ctx.lineTo(size * 0.82, size * 0.28);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(size * 0.56)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, size / 2, size * 0.54);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Body hiding spot floor marking: faint dashed circle. */
export function spotTexture(size = 128): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = 'rgba(232,173,82,0.9)';
  ctx.lineWidth = size * 0.035;
  ctx.setLineDash([size * 0.07, size * 0.06]);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.45, 0, Math.PI * 2);
  ctx.stroke();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Extraction zone floor marking: dashed amber border. */
export function zoneTexture(size = 256): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(212,152,60,0.10)';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(232,173,82,0.95)';
  ctx.lineWidth = size * 0.035;
  ctx.setLineDash([size * 0.08, size * 0.05]);
  ctx.strokeRect(size * 0.04, size * 0.04, size * 0.92, size * 0.92);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Chain-link mesh (alpha-tested): diamond wire pattern, one tile ≈ 0.5 m. */
export function chainLinkTexture(size = 128): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = 'rgba(200,204,206,1)';
  ctx.lineWidth = Math.max(2, size * 0.045);
  const cells = 4;
  const c = size / cells;
  ctx.beginPath();
  for (let i = -cells; i <= cells * 2; i++) {
    ctx.moveTo(i * c, 0);
    ctx.lineTo(i * c + size, size);
    ctx.moveTo(i * c, size);
    ctx.lineTo(i * c + size, 0);
  }
  ctx.stroke();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
