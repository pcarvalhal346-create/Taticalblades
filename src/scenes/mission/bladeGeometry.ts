import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three';

/**
 * Viewmodel blade mesh with a ground cross-section instead of a flat slab:
 * the surface is full thickness along the spine and tapers to a thin edge
 * over a grind band next to every edge-side outline segment, with distal
 * taper toward the point. The grind line catches light, which is most of
 * what makes a blade read as steel rather than a cut-out.
 *
 * Purely a visual shape built from the knife's placeholder outline
 * (`KnifeShape.profile`): no real-world dimensions or geometry are implied.
 *
 * Output space: x along the blade (from the guard), y up, z = thickness.
 * UV = (x, y) in metres, so a brushed finish runs along the blade.
 * Vertex colour encodes the bevel (1 on the flat, slightly brighter on the
 * grind) so the material can tint the polished band without a texture.
 */

export interface BladeOptions {
  /** Half thickness at the spine (m). */
  halfThickness?: number;
  /** Width of the grind band measured from the edge (m). */
  grind?: number;
  /** Half thickness left at the edge (m), so the edge still catches a highlight. */
  edgeHalf?: number;
  /** Boundary resampling step (m). */
  step?: number;
  /** Midpoint subdivision levels for the faces. */
  subdivisions?: number;
}

export interface BladeGeometryData {
  positions: Float32Array;
  uvs: Float32Array;
  bevel: Float32Array;
  indices: Uint32Array;
}

type P = readonly [number, number];

/** Signed area (positive = counter-clockwise). */
export function polygonArea(poly: readonly P[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/**
 * Which outline segments are sharpened: those whose outward normal faces
 * down (the edge side) or forward toward the point. The spine, swedge and
 * the segment at the guard stay full thickness.
 */
export function edgeSegments(poly: readonly P[]): boolean[] {
  const ccw = polygonArea(poly) > 0;
  return poly.map(([x0, y0], i) => {
    const [x1, y1] = poly[(i + 1) % poly.length];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (ccw ? dy : -dy) / len;
    const ny = (ccw ? -dx : dx) / len;
    return ny < -0.25 || (nx > 0.8 && Math.min(x0, x1) > 0.02);
  });
}

function distToSegment(px: number, py: number, a: P, b: P): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2));
  return Math.hypot(px - (a[0] + dx * t), py - (a[1] + dy * t));
}

export function buildBladeData(profile: readonly P[], o: BladeOptions = {}): BladeGeometryData {
  const H = o.halfThickness ?? 0.0022;
  const G = o.grind ?? 0.0075;
  const E = o.edgeHalf ?? 0.00018;
  const step = o.step ?? 0.004;
  const levels = o.subdivisions ?? 3;
  const sharp = edgeSegments(profile);
  const xMax = Math.max(...profile.map((p) => p[0])) || 1;

  // Resample the outline so the walls and faces share a fine boundary.
  const ring: P[] = [];
  profile.forEach((a, i) => {
    const b = profile[(i + 1) % profile.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) ring.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  });

  /** Half thickness at a point: grind toward the nearest edge segment, distal taper. */
  const half = (x: number, y: number): [number, number] => {
    let d = Infinity;
    for (let i = 0; i < profile.length; i++) if (sharp[i]) d = Math.min(d, distToSegment(x, y, profile[i], profile[(i + 1) % profile.length]));
    const g = Math.min(1, d / G);
    const taper = 1 - 0.45 * Math.max(0, Math.min(1, x / xMax)) ** 1.5;
    return [E + (H * taper - E) * g, g];
  };

  // Faces: ear-cut the resampled outline, then midpoint-subdivide so the
  // grind has interior vertices to bend on.
  const contour = ring.map(([x, y]) => new Vector2(x, y));
  let tris = ShapeUtils.triangulateShape(contour, []).map((t) => t.map((i) => ring[i]) as [P, P, P]);
  for (let l = 0; l < levels; l++) {
    const next: [P, P, P][] = [];
    for (const [a, b, c] of tris) {
      const ab: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const bc: P = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
      const ca: P = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2];
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    tris = next;
  }

  const pos: number[] = [];
  const uv: number[] = [];
  const bev: number[] = [];
  const idx: number[] = [];
  const keyed = new Map<string, number>();
  const vert = (x: number, y: number, side: 1 | -1): number => {
    const k = `${x.toFixed(6)},${y.toFixed(6)},${side}`;
    const hit = keyed.get(k);
    if (hit !== undefined) return hit;
    const [h, g] = half(x, y);
    pos.push(x, y, h * side);
    uv.push(x, y);
    bev.push(g);
    keyed.set(k, pos.length / 3 - 1);
    return pos.length / 3 - 1;
  };
  const ccw = polygonArea(ring) > 0;
  for (const [a, b, c] of tris) {
    // Wind each face so its normal points out of the blade (+z / −z).
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    const up = area > 0;
    const f = [vert(a[0], a[1], 1), vert(b[0], b[1], 1), vert(c[0], c[1], 1)];
    const r = [vert(a[0], a[1], -1), vert(b[0], b[1], -1), vert(c[0], c[1], -1)];
    if (up) idx.push(f[0], f[1], f[2], r[0], r[2], r[1]);
    else idx.push(f[0], f[2], f[1], r[0], r[1], r[2]);
  }
  // Walls around the outline (a thin bevel at the edge, the flat of the spine elsewhere).
  // Separate vertices from the faces so the wall gets its own hard normals.
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const base = pos.length / 3;
    for (const [x, y] of [a, b]) {
      const [h, g] = half(x, y);
      pos.push(x, y, h, x, y, -h);
      uv.push(x, y, x, y);
      bev.push(g, g);
    }
    // base: a+, a−, b+, b−; outward depends on the outline's winding.
    if (ccw) idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    else idx.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
  }
  return { positions: new Float32Array(pos), uvs: new Float32Array(uv), bevel: new Float32Array(bev), indices: new Uint32Array(idx) };
}

/** Three.js geometry for the viewmodel blade (vertex colour = bevel tint). */
export function createBladeGeometry(profile: readonly P[], o: BladeOptions = {}): BufferGeometry {
  const d = buildBladeData(profile, o);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(d.positions, 3));
  g.setAttribute('uv', new Float32BufferAttribute(d.uvs, 2));
  const col = new Float32Array(d.bevel.length * 3);
  for (let i = 0; i < d.bevel.length; i++) {
    // Flat: 1.0; grind band slightly brighter (polished), edge brightest.
    const c = 1 + (1 - d.bevel[i]) * 0.22;
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = c;
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setIndex(Array.from(d.indices));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
