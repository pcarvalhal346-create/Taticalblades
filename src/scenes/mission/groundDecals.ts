import { BufferGeometry, CanvasTexture, Float32BufferAttribute, Mesh, MeshBasicMaterial, MultiplyBlending, SRGBColorSpace } from 'three';
import type { Solid } from '../../game/mission/geometry';

/**
 * Procedural ground stains (oil, rust run-off, tyre scuffs): flat quads just
 * above the ground drawn with multiply blending, so they darken whatever
 * lighting the ground already has (baked lamp pools, moonlight, puddles)
 * instead of being lit on their own. One texture atlas generated at load
 * time, one draw call for the level.
 */

export interface Decal {
  x: number;
  z: number;
  size: number;
  angle: number;
  /** Atlas tile: 0 oil, 1 rust/dirt run-off, 2 tyre scuffs. */
  tile: 0 | 1 | 2;
  stretch?: number;
}

const TILES = 3;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Stain atlas: white = no change; darker = stain (multiply). */
export function createDecalAtlas(size = 256): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size * TILES;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const rand = rng(29);
  const blob = (cx: number, cy: number, r: number, rgb: string, alpha: number) => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(0.7, `rgba(${rgb},${alpha * 0.6})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  };
  const half = size / 2;
  // Oil: irregular dark pool with a darker rim and satellite drips.
  for (let i = 0; i < 26; i++) {
    const a = rand() * Math.PI * 2;
    const d = rand() ** 1.6 * size * 0.26;
    blob(half + Math.cos(a) * d, half + Math.sin(a) * d, size * (0.05 + rand() * 0.12), '34,32,30', 0.3 + rand() * 0.2);
  }
  ctx.strokeStyle = 'rgba(26,24,23,0.35)';
  ctx.lineWidth = size * 0.012;
  ctx.beginPath();
  for (let k = 0; k <= 40; k++) {
    const a = (k / 40) * Math.PI * 2;
    const r = size * (0.24 + 0.05 * Math.sin(a * 3 + 1) + 0.03 * Math.sin(a * 7));
    const x = half + Math.cos(a) * r;
    const y = half + Math.sin(a) * r;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  for (let i = 0; i < 10; i++) blob(half + (rand() - 0.5) * size * 0.8, half + (rand() - 0.5) * size * 0.8, size * (0.01 + rand() * 0.025), '30,28,27', 0.5);
  // Rust run-off: warm streaky stain fading out in one direction.
  const ox = size;
  for (let i = 0; i < 40; i++) {
    const t = rand();
    blob(ox + half + (rand() - 0.5) * size * 0.5 * (1 - t * 0.4), size * 0.15 + t * size * 0.7, size * (0.03 + rand() * 0.07) * (1 - t * 0.5), '104,64,40', 0.18 + 0.2 * (1 - t));
  }
  // Tyre scuffs: two parallel arcs of rubber.
  const tx = size * 2;
  ctx.lineCap = 'round';
  for (const off of [-0.16, 0.16]) {
    for (let k = 0; k < 6; k++) {
      ctx.strokeStyle = `rgba(24,24,24,${0.12 + rand() * 0.1})`;
      ctx.lineWidth = size * (0.05 + rand() * 0.03);
      ctx.beginPath();
      ctx.moveTo(tx + half + off * size + (rand() - 0.5) * 6, size * 0.05);
      ctx.quadraticCurveTo(tx + half + off * size + size * 0.12, half, tx + half + off * size + (rand() - 0.5) * 8, size * 0.95);
      ctx.stroke();
    }
  }
  // Fade every tile's border to white so quads never show an edge.
  for (let t = 0; t < TILES; t++) {
    const g = ctx.createRadialGradient(t * size + half, half, size * 0.38, t * size + half, half, size * 0.5);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,1)');
    ctx.fillStyle = g;
    ctx.fillRect(t * size, 0, size, size);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Places stains where they make sense: oil under trucks, run-off at
 * container doors and bins, scuffs at building doors, and a scatter on open
 * ground away from obstacles and water. Deterministic per level.
 */
export function placeDecals(obstacles: readonly (Solid & { kind: string })[], bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, seed = 5): Decal[] {
  const rand = rng(seed);
  const out: Decal[] = [];
  const blocked = (x: number, z: number, pad: number) => obstacles.some((o) => o.kind !== 'pole' && x > o.minX - pad && x < o.maxX + pad && z > o.minZ - pad && z < o.maxZ + pad);
  const water = (x: number, z: number) => obstacles.some((o) => o.kind === 'water' && x > o.minX - 1 && x < o.maxX + 1 && z > o.minZ - 1 && z < o.maxZ + 1);
  for (const o of obstacles) {
    const cx = (o.minX + o.maxX) / 2;
    const cz = (o.minZ + o.maxZ) / 2;
    const w = o.maxX - o.minX;
    const d = o.maxZ - o.minZ;
    if (o.kind === 'vehicle') {
      out.push({ x: cx, z: d >= w ? o.minZ - 0.6 : cz, size: 2.2, angle: rand() * 6.28, tile: 0 });
      out.push({ x: cx + (rand() - 0.5), z: cz + (rand() - 0.5), size: 1.6, angle: rand() * 6.28, tile: 0 });
      out.push({ x: d >= w ? cx : o.minX - 3, z: d >= w ? o.minZ - 3 : cz, size: 3.2, angle: d >= w ? 0 : Math.PI / 2, tile: 2, stretch: 1.6 });
    } else if (o.kind === 'container' && rand() < 0.6) {
      const alongX = w >= d;
      out.push({ x: alongX ? o.maxX + 0.7 : cx, z: alongX ? cz : o.maxZ + 0.7, size: 1.6, angle: alongX ? -Math.PI / 2 : 0, tile: 1, stretch: 1.3 });
    } else if (o.kind === 'bin') {
      out.push({ x: cx + (rand() - 0.5) * 0.4, z: cz + (rand() - 0.5) * 0.4, size: 2.0, angle: rand() * 6.28, tile: 1 });
    } else if (o.kind === 'building') {
      const alongX = w >= d;
      out.push({ x: alongX ? cx : o.maxX + 1.6, z: alongX ? o.maxZ + 1.6 : cz, size: 2.6, angle: alongX ? 0 : Math.PI / 2, tile: 2, stretch: 1.4 });
    }
  }
  // Scatter on open ground.
  for (let tries = 0, n = 0; tries < 400 && n < 16; tries++) {
    const x = bounds.minX + rand() * (bounds.maxX - bounds.minX);
    const z = bounds.minZ + rand() * (bounds.maxZ - bounds.minZ);
    if (blocked(x, z, 0.8) || water(x, z)) continue;
    out.push({ x, z, size: 1.2 + rand() * 1.8, angle: rand() * 6.28, tile: rand() < 0.6 ? 0 : 1 });
    n++;
  }
  return out.filter((dcl) => !water(dcl.x, dcl.z));
}

export function createDecalMesh(decals: readonly Decal[], atlas: CanvasTexture): Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  decals.forEach((d, i) => {
    const c = Math.cos(d.angle);
    const s = Math.sin(d.angle);
    const hx = d.size / 2;
    const hz = (d.size / 2) * (d.stretch ?? 1);
    // Tiny height steps so overlapping stains don't z-fight each other.
    const y = 0.012 + (i % 7) * 0.0006;
    const corners: Array<[number, number, number, number]> = [
      [-hx, -hz, 0, 0],
      [hx, -hz, 1, 0],
      [hx, hz, 1, 1],
      [-hx, hz, 0, 1],
    ];
    const base = pos.length / 3;
    for (const [lx, lz, u, v] of corners) {
      pos.push(d.x + lx * c - lz * s, y, d.z + lx * s + lz * c);
      uv.push((d.tile + 0.02 + u * 0.96) / TILES, 0.02 + v * 0.96);
    }
    idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const m = new MeshBasicMaterial({
    name: 'groundDecals',
    map: atlas,
    blending: MultiplyBlending,
    premultipliedAlpha: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
    fog: false,
  });
  const mesh = new Mesh(g, m);
  mesh.name = 'groundDecals';
  mesh.renderOrder = 1;
  return mesh;
}
