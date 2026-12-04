import { BufferGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, Matrix4, Uint16BufferAttribute, Vector3, type ColorRepresentation } from 'three';

/**
 * Builds one skinned, indexed mesh for a procedural character out of lofted
 * tubes (limbs, torso, clothing shells), shaped ellipsoids (head, hands) and
 * rigid detail parts (pouches, buckles). Every vertex carries up to four bone
 * weights, a linear colour and a material id; rings at joints blend their
 * weights so the surface bends smoothly instead of separating into parts.
 */

/** Material ids read by the character shader (roughness, metalness, micro detail). */
export const MAT = { cloth: 0, leather: 1, skin: 2, hard: 3, metal: 4, rubber: 5, knit: 6, hair: 7, eye: 8, nylon: 9, molle: 10 } as const;
export type MatId = (typeof MAT)[keyof typeof MAT];

export type Weights = ReadonlyArray<readonly [number, number]>;

export interface Ring {
  x: number;
  y: number;
  z: number;
  /** Half-width along x. */
  rx: number;
  /** Half-depth along z (or half-height along y for `axis: 'z'`). */
  rz: number;
  w: Weights;
  /** Extra depth toward −z (front) / +z (back), as a fraction of rz. */
  front?: number;
  back?: number;
  /** Superellipse exponent: 2 = ellipse, larger = boxier. */
  power?: number;
  color?: ColorRepresentation;
  mat?: MatId;
}

export interface LoftOptions {
  color: ColorRepresentation;
  mat: MatId;
  segments: number;
  /** Rings lie in the xz plane (vertical tube) or the xy plane (tube along z). */
  axis?: 'y' | 'z';
  capStart?: boolean;
  capEnd?: boolean;
  /** Open tube: only angles in [from, to] (radians, 0 = +x, π/2 = +z / +y). */
  arc?: [number, number];
}

const tmpColor = new Color();
const v0 = new Vector3();
const v1 = new Vector3();
const v2 = new Vector3();

export class BodyBuilder {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly mat: number[] = [];
  private readonly skinIndex: number[] = [];
  private readonly skinWeight: number[] = [];
  private readonly index: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  vertex(x: number, y: number, z: number, color: ColorRepresentation, mat: MatId, w: Weights): number {
    this.pos.push(x, y, z);
    tmpColor.set(color);
    this.col.push(tmpColor.r, tmpColor.g, tmpColor.b);
    this.mat.push(mat);
    const sorted = [...w].filter(([, k]) => k > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = sorted.reduce((s, [, k]) => s + k, 0) || 1;
    for (let i = 0; i < 4; i++) {
      this.skinIndex.push(sorted[i]?.[0] ?? 0);
      this.skinWeight.push(sorted[i] ? sorted[i][1] / total : 0);
    }
    return this.vertexCount - 1;
  }

  /** Triangle; winding is fixed later per part so normals face outward. */
  private tri(a: number, b: number, c: number): void {
    this.index.push(a, b, c);
  }

  /** Make the triangles appended since `start` face away from `center`. */
  private orient(start: number, center: (vi: number) => Vector3): void {
    const p = this.pos;
    for (let t = start; t < this.index.length; t += 3) {
      const [a, b, c] = [this.index[t], this.index[t + 1], this.index[t + 2]];
      v0.set(p[a * 3], p[a * 3 + 1], p[a * 3 + 2]);
      v1.set(p[b * 3], p[b * 3 + 1], p[b * 3 + 2]).sub(v0);
      v2.set(p[c * 3], p[c * 3 + 1], p[c * 3 + 2]).sub(v0);
      const n = v1.cross(v2);
      const out = v0.sub(center(a));
      if (n.dot(out) < 0) {
        this.index[t + 1] = c;
        this.index[t + 2] = b;
      }
    }
  }

  /** Tube through a list of cross-section rings. */
  loft(rings: readonly Ring[], o: LoftOptions): void {
    const seg = o.segments;
    const axisY = (o.axis ?? 'y') === 'y';
    const closed = !o.arc;
    const [a0, a1] = o.arc ?? [0, Math.PI * 2];
    const count = closed ? seg : seg + 1;
    const startTri = this.index.length;
    const centers: Vector3[] = [];
    const ringStart: number[] = [];
    const vertexRing = new Map<number, number>();
    rings.forEach((r, ri) => {
      ringStart.push(this.vertexCount);
      centers.push(new Vector3(r.x, r.y, r.z));
      const p = r.power ?? 2;
      for (let j = 0; j < count; j++) {
        const a = a0 + ((a1 - a0) * j) / seg;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const ec = Math.sign(c) * Math.abs(c) ** (2 / p);
        const es = Math.sign(s) * Math.abs(s) ** (2 / p);
        const depth = r.rz * (1 + (es < 0 ? (r.front ?? 0) : (r.back ?? 0)));
        const x = r.x + ec * r.rx;
        const vi = axisY
          ? this.vertex(x, r.y, r.z + es * depth, r.color ?? o.color, r.mat ?? o.mat, r.w)
          : this.vertex(x, r.y + es * depth, r.z, r.color ?? o.color, r.mat ?? o.mat, r.w);
        vertexRing.set(vi, ri);
      }
    });
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < (closed ? seg : seg); j++) {
        const jn = closed ? (j + 1) % seg : j + 1;
        const a = ringStart[i] + j;
        const b = ringStart[i] + jn;
        const c = ringStart[i + 1] + j;
        const d = ringStart[i + 1] + jn;
        this.tri(a, c, b);
        this.tri(b, c, d);
      }
    }
    const cap = (ri: number) => {
      const r = rings[ri];
      const center = this.vertex(r.x, r.y, r.z, r.color ?? o.color, r.mat ?? o.mat, r.w);
      vertexRing.set(center, ri);
      for (let j = 0; j < seg; j++) this.tri(center, ringStart[ri] + j, ringStart[ri] + ((j + 1) % seg));
    };
    if (closed && o.capStart) cap(0);
    if (closed && o.capEnd) cap(rings.length - 1);
    // Outward = away from the ring's centre line (for caps: along the tube).
    const capDir = (ri: number) => {
      const k = ri === 0 ? 1 : rings.length - 2;
      return centers[ri].clone().sub(centers[k]).normalize();
    };
    const capStartTri = this.index.length - (closed ? ((o.capStart ? seg : 0) + (o.capEnd ? seg : 0)) * 3 : 0);
    this.orient(startTri, (vi) => centers[vertexRing.get(vi) ?? 0]);
    // Caps: re-orient by the tube direction.
    if (closed && (o.capStart || o.capEnd)) {
      const p = this.pos;
      for (let t = capStartTri; t < this.index.length; t += 3) {
        const [a, b, c] = [this.index[t], this.index[t + 1], this.index[t + 2]];
        const ri = vertexRing.get(a) ?? 0;
        v0.set(p[a * 3], p[a * 3 + 1], p[a * 3 + 2]);
        v1.set(p[b * 3], p[b * 3 + 1], p[b * 3 + 2]).sub(v0);
        v2.set(p[c * 3], p[c * 3 + 1], p[c * 3 + 2]).sub(v0);
        if (v1.cross(v2).dot(capDir(ri)) < 0) {
          this.index[t + 1] = c;
          this.index[t + 2] = b;
        }
      }
    }
  }

  /**
   * Tube swept along a smooth path (Catmull-Rom through `points`) with a
   * radius per point, framed by parallel transport so it never twists.
   * `flatten` squashes the section along the path's binormal (fingers are
   * a little wider than deep). The end can close with a rounded cap.
   */
  sweep(
    points: readonly Vector3[],
    radii: readonly number[],
    o: { color: ColorRepresentation; mat: MatId; segments: number; samples: number; w: Weights | ((u: number) => Weights); flatten?: number; roundEnd?: boolean; capStart?: boolean },
  ): void {
    const curve = new CatmullRomCurve3(points.map((p) => p.clone()), false, 'centripetal');
    const n = o.samples;
    const frames = curve.computeFrenetFrames(n, false);
    const radiusAt = (u: number) => {
      const f = u * (radii.length - 1);
      const i = Math.min(radii.length - 2, Math.floor(f));
      const t = f - i;
      return radii[i] + (radii[i + 1] - radii[i]) * (t * t * (3 - 2 * t));
    };
    const startTri = this.index.length;
    const first = this.vertexCount;
    const centers: Vector3[] = [];
    const rows: number[] = [];
    // Skin weights may vary along the path (u = 0 start … 1 end): finger joints.
    const weightsAt = (u: number): Weights => (typeof o.w === 'function' ? o.w(u) : o.w);
    const ringAt = (center: Vector3, k: number, r: number, u = k / n) => {
      const w = weightsAt(u);
      rows.push(this.vertexCount);
      centers.push(center.clone());
      for (let j = 0; j < o.segments; j++) {
        const a = (j / o.segments) * Math.PI * 2;
        const c = Math.cos(a) * r;
        const s = Math.sin(a) * r * (o.flatten ?? 1);
        this.vertex(
          center.x + frames.normals[k].x * c + frames.binormals[k].x * s,
          center.y + frames.normals[k].y * c + frames.binormals[k].y * s,
          center.z + frames.normals[k].z * c + frames.binormals[k].z * s,
          o.color,
          o.mat,
          w,
        );
      }
    };
    for (let k = 0; k <= n; k++) ringAt(curve.getPointAt(k / n), k, radiusAt(k / n));
    let tipCenter: Vector3 | null = null;
    if (o.roundEnd) {
      // Rounded end: shrinking rings past the last point along the tangent.
      const end = curve.getPointAt(1);
      const t = frames.tangents[n];
      const r = radiusAt(1);
      for (const [f, s] of [[0.45, 0.9], [0.8, 0.6], [0.97, 0.25]] as const) ringAt(end.clone().addScaledVector(t, r * f), n, r * s, 1);
      tipCenter = end.clone().addScaledVector(t, r);
    }
    for (let i = 0; i < rows.length - 1; i++) {
      for (let j = 0; j < o.segments; j++) {
        const jn = (j + 1) % o.segments;
        this.tri(rows[i] + j, rows[i + 1] + j, rows[i] + jn);
        this.tri(rows[i] + jn, rows[i + 1] + j, rows[i + 1] + jn);
      }
    }
    const ringOf = (vi: number) => centers[Math.min(centers.length - 1, Math.floor((vi - first) / o.segments))];
    this.orient(startTri, ringOf);
    const capTri = this.index.length;
    if (tipCenter) {
      const last = rows[rows.length - 1];
      const tip = this.vertex(tipCenter.x, tipCenter.y, tipCenter.z, o.color, o.mat, weightsAt(1));
      for (let j = 0; j < o.segments; j++) this.tri(tip, last + j, last + ((j + 1) % o.segments));
      const back = curve.getPointAt(1);
      this.orient(capTri, () => back);
    }
    if (o.capStart) {
      const s = this.index.length;
      const c0 = centers[0];
      const cv = this.vertex(c0.x, c0.y, c0.z, o.color, o.mat, weightsAt(0));
      for (let j = 0; j < o.segments; j++) this.tri(cv, rows[0] + j, rows[0] + ((j + 1) % o.segments));
      const inward = c0.clone().addScaledVector(frames.tangents[0], 0.01);
      this.orient(s, () => inward);
    }
  }

  /**
   * Shaped ellipsoid: `shape(u, v)` returns the unit-sphere point to use for
   * latitude u (1 top … −1 bottom) and longitude v (0…2π), already deformed.
   * `paint` chooses colour/material per vertex.
   */
  ellipsoid(
    center: Vector3,
    radii: Vector3,
    lat: number,
    lon: number,
    w: Weights,
    paint: (u: number, x: number, y: number, z: number) => { color: ColorRepresentation; mat: MatId },
    shape?: (u: number, dir: Vector3) => void,
    /** Latitude range kept (1 = top … −1 = bottom). */
    uRange: [number, number] = [1, -1],
  ): void {
    const startTri = this.index.length;
    const first = this.vertexCount;
    const dir = new Vector3();
    const theta0 = Math.acos(Math.max(-1, Math.min(1, uRange[0])));
    const theta1 = Math.acos(Math.max(-1, Math.min(1, uRange[1])));
    const topPole = uRange[0] >= 1;
    const bottomPole = uRange[1] <= -1;
    for (let i = 0; i <= lat; i++) {
      const th = theta0 + ((theta1 - theta0) * i) / lat;
      const u = Math.cos(th);
      for (let j = 0; j < lon; j++) {
        const ph = (j / lon) * Math.PI * 2;
        dir.set(Math.sin(th) * Math.cos(ph), u, Math.sin(th) * Math.sin(ph));
        shape?.(u, dir);
        const x = center.x + dir.x * radii.x;
        const y = center.y + dir.y * radii.y;
        const z = center.z + dir.z * radii.z;
        const p = paint(u, x, y, z);
        this.vertex(x, y, z, p.color, p.mat, w);
      }
    }
    for (let i = 0; i < lat; i++) {
      if ((i === 0 && topPole) || (i === lat - 1 && bottomPole)) {
        // Degenerate pole rows still triangulate fine as thin quads; keep them simple.
      }
      for (let j = 0; j < lon; j++) {
        const jn = (j + 1) % lon;
        const a = first + i * lon + j;
        const b = first + i * lon + jn;
        const c = first + (i + 1) * lon + j;
        const d = first + (i + 1) * lon + jn;
        this.tri(a, c, b);
        this.tri(b, c, d);
      }
    }
    this.orient(startTri, () => center);
  }

  /** Append an existing geometry (rigid detail), transformed, with fixed weights. */
  part(g: BufferGeometry, matrix: Matrix4, color: ColorRepresentation, mat: MatId, w: Weights): void {
    this.paintedPart(g, matrix, () => ({ color, mat }), w);
  }

  /** Like `part`, with colour and material chosen per vertex from its position before the matrix. */
  paintedPart(g: BufferGeometry, matrix: Matrix4, paint: (local: Vector3) => { color: ColorRepresentation; mat: MatId }, w: Weights): void {
    const base = this.vertexCount;
    const p = g.attributes.position;
    const v = new Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const c = paint(v);
      v.applyMatrix4(matrix);
      this.vertex(v.x, v.y, v.z, c.color, c.mat, w);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.index.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.index.push(base + i);
    g.dispose();
  }

  /**
   * @param o.cavity also bake per-vertex ambient occlusion (`aAo`, 1 = open):
   * creases where one surface comes close in front of another (under pouches,
   * armpits, between the legs, under the chin, inside boot collars) darken the
   * way soft sky light does. Computed once, on the CPU, at build time.
   */
  build(o: { cavity?: boolean } = {}): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMat', new Float32BufferAttribute(this.mat, 1));
    g.setAttribute('skinIndex', new Uint16BufferAttribute(this.skinIndex, 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(this.skinWeight, 4));
    g.setIndex(this.index);
    g.computeVertexNormals();
    if (o.cavity) g.setAttribute('aAo', new Float32BufferAttribute(bakeCavity(this.pos, g.attributes.normal.array as Float32Array), 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** Reach of the occlusion bake, m: about a hand's width. */
export const CAVITY_RADIUS = 0.065;
/** Occluders are thinned to one per cell of this size, m (an even sampling of the surface). */
const OCCLUDER_CELL = 0.014;

/**
 * Per-vertex ambient occlusion from nearby geometry (pure; positions and
 * normals as flat xyz arrays). The surface is sampled evenly (one occluder per
 * small cell). For each vertex, every sample within `CAVITY_RADIUS` in front
 * of its surface blocks part of the sky, weighted by how directly it faces it
 * and how close it is. Samples on the same smooth surface lie beside the
 * normal and barely count, so open and convex surfaces stay at 1 while
 * creases and covered spots go down (never below 0.35). Uniform grids keep
 * it near-linear in the vertex count.
 */
export function bakeCavity(pos: ArrayLike<number>, nrm: ArrayLike<number>, radius = CAVITY_RADIUS): Float32Array {
  const n = pos.length / 3;
  const out = new Float32Array(n);
  // Numeric cell keys (bodies span a few metres: ±512 cells is plenty).
  const id = (x: number, y: number, z: number) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
  // Thin the vertices to an even set of occluder samples.
  const seen = new Set<number>();
  const occ: number[] = [];
  for (let i = 0; i < n; i++) {
    const k = id(Math.floor(pos[i * 3] / OCCLUDER_CELL), Math.floor(pos[i * 3 + 1] / OCCLUDER_CELL), Math.floor(pos[i * 3 + 2] / OCCLUDER_CELL));
    if (seen.has(k)) continue;
    seen.add(k);
    occ.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  }
  const cell = radius;
  const grid = new Map<number, number[]>();
  for (let j = 0; j < occ.length; j += 3) {
    const k = id(Math.floor(occ[j] / cell), Math.floor(occ[j + 1] / cell), Math.floor(occ[j + 2] / cell));
    let list = grid.get(k);
    if (!list) grid.set(k, (list = []));
    list.push(occ[j], occ[j + 1], occ[j + 2]);
  }
  const r2 = radius * radius;
  for (let i = 0; i < n; i++) {
    const px = pos[i * 3];
    const py = pos[i * 3 + 1];
    const pz = pos[i * 3 + 2];
    const nx = nrm[i * 3];
    const ny = nrm[i * 3 + 1];
    const nz = nrm[i * 3 + 2];
    const cx = Math.floor(px / cell);
    const cy = Math.floor(py / cell);
    const cz = Math.floor(pz / cell);
    let blocked = 0;
    let total = 0;
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++) {
          const list = grid.get(id(cx + a, cy + b, cz + c));
          if (!list) continue;
          for (let j = 0; j < list.length; j += 3) {
            const dx = list[j] - px;
            const dy = list[j + 1] - py;
            const dz = list[j + 2] - pz;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > r2 || d2 < 1e-8) continue;
            const d = Math.sqrt(d2);
            const w = 1 - d / radius;
            total += w;
            const facing = (dx * nx + dy * ny + dz * nz) / d;
            if (facing > 0.1) blocked += w * facing;
          }
        }
    out[i] = total > 0 ? Math.max(0.35, 1 - 1.7 * (blocked / total)) : 1;
  }
  return out;
}
