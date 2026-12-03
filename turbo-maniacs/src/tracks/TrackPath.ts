import { CatmullRomCurve3, Vector3 } from 'three';
import { clamp, lerp, mod } from '../utils/math';

export interface PathPointInput {
  x: number;
  y: number;
  z: number;
  w: number;
  bank: number; // radians
}

export interface Projection {
  index: number;
  /** Distance along the path (m). */
  s: number;
  /** Signed lateral offset (+ = right of centre). */
  lateral: number;
  /** Height above the centre line. */
  vertical: number;
  /** Squared planar distance to the centre line. */
  dist2: number;
}

const tmpA = new Vector3();
const tmpB = new Vector3();

/**
 * Arc-length sampled centre line with per-sample frames. Used by gameplay for
 * progress, AI steering, respawn and the minimap, and by the builder for meshes.
 * All data lives in typed arrays so per-frame queries allocate nothing.
 */
export class TrackPath {
  readonly count: number;
  readonly length: number;
  readonly spacing: number;
  readonly closed: boolean;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly tx: Float32Array;
  readonly ty: Float32Array;
  readonly tz: Float32Array;
  readonly rx: Float32Array;
  readonly ry: Float32Array;
  readonly rz: Float32Array;
  readonly ux: Float32Array;
  readonly uy: Float32Array;
  readonly uz: Float32Array;
  readonly width: Float32Array;
  /** Signed curvature (rad/m, + = turning right). */
  readonly curvature: Float32Array;

  private readonly cpLookup: Float32Array;
  private readonly cpCount: number;

  constructor(points: PathPointInput[], closed: boolean, spacing = 2, autoBank = 0) {
    if (points.length < (closed ? 3 : 2)) throw new Error('TrackPath needs more control points');
    this.closed = closed;
    const curve = new CatmullRomCurve3(
      points.map((p) => new Vector3(p.x, p.y, p.z)),
      closed,
      'centripetal',
    );
    const approxLen = curve.getLength();
    const n = Math.max(closed ? 16 : 4, Math.round(approxLen / spacing));
    const pts = curve.getSpacedPoints(closed ? n : n - 1);
    // getSpacedPoints(n) returns n+1 points; for closed curves the last equals the first.
    this.count = n;
    this.length = approxLen;
    this.spacing = approxLen / (closed ? n : n - 1);
    const alloc = () => new Float32Array(n);
    this.px = alloc(); this.py = alloc(); this.pz = alloc();
    this.tx = alloc(); this.ty = alloc(); this.tz = alloc();
    this.rx = alloc(); this.ry = alloc(); this.rz = alloc();
    this.ux = alloc(); this.uy = alloc(); this.uz = alloc();
    this.width = alloc();
    this.curvature = alloc();

    const cp = points.length;
    const bank = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = pts[i]!;
      this.px[i] = p.x; this.py[i] = p.y; this.pz[i] = p.z;
      // width / bank interpolated along the control polygon via the u→t mapping
      const u = i / (closed ? n : n - 1);
      const t = curve.getUtoTmapping(u, 0);
      const f = t * (closed ? cp : cp - 1);
      const i0 = Math.floor(f);
      const k = f - i0;
      const a = points[closed ? mod(i0, cp) : clamp(i0, 0, cp - 1)]!;
      const b = points[closed ? mod(i0 + 1, cp) : clamp(i0 + 1, 0, cp - 1)]!;
      const sm = k * k * (3 - 2 * k);
      this.width[i] = lerp(a.w, b.w, sm);
      bank[i] = lerp(a.bank, b.bank, sm);
    }
    // control-point parameter → arc length lookup (for authoring positions in cp units)
    const div = cp * 64;
    const lengths = curve.getLengths(div);
    const total = lengths[div]!;
    this.cpLookup = new Float32Array(div + 1);
    for (let i = 0; i <= div; i++) this.cpLookup[i] = (lengths[i]! / total) * approxLen;
    this.cpCount = cp;

    // tangents
    for (let i = 0; i < n; i++) {
      const prev = this.idx(i - 1);
      const next = this.idx(i + 1);
      tmpA.set(this.px[next]! - this.px[prev]!, this.py[next]! - this.py[prev]!, this.pz[next]! - this.pz[prev]!).normalize();
      this.tx[i] = tmpA.x; this.ty[i] = tmpA.y; this.tz[i] = tmpA.z;
    }
    // Signed curvature: change of planar heading per metre (smoothed).
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) { raw[i] = 0; continue; }
      const a = Math.atan2(this.tx[this.idx(i - 1)]!, this.tz[this.idx(i - 1)]!);
      const b = Math.atan2(this.tx[this.idx(i + 1)]!, this.tz[this.idx(i + 1)]!);
      let d = b - a;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      // heading measured from +z towards +x; turning right decreases it → negate for "+ = right"
      raw[i] = -d / (2 * this.spacing);
    }
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let wsum = 0;
      for (let k = -4; k <= 4; k++) {
        const j = closed ? this.idx(i + k) : clamp(i + k, 0, n - 1);
        const w = 5 - Math.abs(k);
        sum += raw[j]! * w;
        wsum += w;
      }
      this.curvature[i] = sum / wsum;
    }
    // frames (right/up) with explicit + automatic banking
    const up = new Vector3();
    for (let i = 0; i < n; i++) {
      tmpA.set(this.tx[i]!, this.ty[i]!, this.tz[i]!);
      tmpB.set(-tmpA.z, 0, tmpA.x).normalize();
      up.crossVectors(tmpB, tmpA).normalize();
      const bk = bank[i]! + clamp(this.curvature[i]! * autoBank, -0.28, 0.28);
      const c = Math.cos(bk);
      const sn = Math.sin(bk);
      this.rx[i] = tmpB.x * c - up.x * sn;
      this.ry[i] = tmpB.y * c - up.y * sn;
      this.rz[i] = tmpB.z * c - up.z * sn;
      this.ux[i] = tmpB.x * sn + up.x * c;
      this.uy[i] = tmpB.y * sn + up.y * c;
      this.uz[i] = tmpB.z * sn + up.z * c;
    }
  }

  /** Arc length (m) at a control-point parameter (e.g. 6.5 = halfway between points 6 and 7). */
  cpToS(cpParam: number): number {
    const div = this.cpLookup.length - 1;
    const f = (this.closed ? mod(cpParam, this.cpCount) : clamp(cpParam, 0, this.cpCount - 1)) / (this.closed ? this.cpCount : this.cpCount - 1);
    const x = f * div;
    const i = Math.floor(x);
    const k = x - i;
    return lerp(this.cpLookup[Math.min(i, div)]!, this.cpLookup[Math.min(i + 1, div)]!, k);
  }

  /** Lap fraction of a control-point parameter. */
  cpToFrac(cpParam: number): number {
    return this.cpToS(cpParam) / this.length;
  }

  idx(i: number): number {
    return this.closed ? mod(i, this.count) : clamp(i, 0, this.count - 1);
  }

  /** Distance along the path of a lap fraction. */
  fracToS(f: number): number {
    return mod(f, 1) * this.length;
  }

  indexAtS(s: number): number {
    const f = (this.closed ? mod(s, this.length) : clamp(s, 0, this.length)) / this.spacing;
    return this.idx(Math.round(f));
  }

  /** Interpolated world position at distance s and lateral offset. */
  pointAt(s: number, lateral: number, out: Vector3, vertical = 0): Vector3 {
    const L = this.length;
    const ss = this.closed ? mod(s, L) : clamp(s, 0, L);
    const f = ss / this.spacing;
    const i0 = Math.floor(f);
    const k = f - i0;
    const a = this.idx(i0);
    const b = this.idx(i0 + 1);
    const x = lerp(this.px[a]!, this.px[b]!, k) + lerp(this.rx[a]!, this.rx[b]!, k) * lateral + lerp(this.ux[a]!, this.ux[b]!, k) * vertical;
    const y = lerp(this.py[a]!, this.py[b]!, k) + lerp(this.ry[a]!, this.ry[b]!, k) * lateral + lerp(this.uy[a]!, this.uy[b]!, k) * vertical;
    const z = lerp(this.pz[a]!, this.pz[b]!, k) + lerp(this.rz[a]!, this.rz[b]!, k) * lateral + lerp(this.uz[a]!, this.uz[b]!, k) * vertical;
    return out.set(x, y, z);
  }

  tangentAt(s: number, out: Vector3): Vector3 {
    const i = this.indexAtS(s);
    return out.set(this.tx[i]!, this.ty[i]!, this.tz[i]!);
  }

  /** Heading (yaw, radians, atan2(x,z)) of the path at s. */
  headingAt(s: number): number {
    const i = this.indexAtS(s);
    return Math.atan2(this.tx[i]!, this.tz[i]!);
  }

  widthAt(s: number): number {
    return this.width[this.indexAtS(s)]!;
  }

  /** Index of the nearest sample. `hint` (previous index) enables a cheap local search. */
  nearestIndex(x: number, y: number, z: number, hint = -1, window = 40): number {
    let best = -1;
    let bestD = Infinity;
    if (hint >= 0) {
      for (let k = -window; k <= window; k++) {
        const i = this.idx(hint + k);
        const d = this.d2(i, x, y, z);
        if (d < bestD) { bestD = d; best = i; }
      }
      // accept the local result if it is plausibly on/near the road
      const w = this.width[best]!;
      if (bestD < (w * 2 + 25) * (w * 2 + 25)) return best;
    }
    for (let i = 0; i < this.count; i++) {
      const d = this.d2(i, x, y, z);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  private d2(i: number, x: number, y: number, z: number): number {
    const dx = this.px[i]! - x;
    const dy = (this.py[i]! - y) * 2; // vertical separation weighs more (stacked sections)
    const dz = this.pz[i]! - z;
    return dx * dx + dy * dy + dz * dz;
  }

  /** Project a world point onto the path. */
  project(x: number, y: number, z: number, hint: number, out: Projection): Projection {
    const i = this.nearestIndex(x, y, z, hint);
    // choose the segment (i-1,i) or (i,i+1) the point falls on
    const dx = x - this.px[i]!;
    const dy = y - this.py[i]!;
    const dz = z - this.pz[i]!;
    const along = dx * this.tx[i]! + dy * this.ty[i]! + dz * this.tz[i]!;
    let s = i * this.spacing + along;
    if (this.closed) s = mod(s, this.length);
    else s = clamp(s, 0, this.length);
    out.index = i;
    out.s = s;
    out.lateral = dx * this.rx[i]! + dy * this.ry[i]! + dz * this.rz[i]!;
    out.vertical = dx * this.ux[i]! + dy * this.uy[i]! + dz * this.uz[i]!;
    out.dist2 = dx * dx + dz * dz;
    return out;
  }

  /** Signed forward distance from a to b along a closed loop, in (-L/2, L/2]. */
  delta(sa: number, sb: number): number {
    if (!this.closed) return sb - sa;
    let d = mod(sb - sa, this.length);
    if (d > this.length / 2) d -= this.length;
    return d;
  }

  /** Bounds of the centre line (x/z) expanded by `pad`. */
  bounds(pad = 0): { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number } {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < this.count; i++) {
      minX = Math.min(minX, this.px[i]!); maxX = Math.max(maxX, this.px[i]!);
      minZ = Math.min(minZ, this.pz[i]!); maxZ = Math.max(maxZ, this.pz[i]!);
      minY = Math.min(minY, this.py[i]!); maxY = Math.max(maxY, this.py[i]!);
    }
    return { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad, minY, maxY };
  }
}

/** Is lap fraction f inside range r (handles wrap-around)? */
export function inRange(f: number, r: { from: number; to: number }): boolean {
  const x = mod(f, 1);
  return r.from <= r.to ? x >= r.from && x <= r.to : x >= r.from || x <= r.to;
}
