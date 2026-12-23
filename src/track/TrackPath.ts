import { CatmullRomCurve3, Vector3 } from 'three';
import { clamp, lerp, mod } from '../core/math';

/** Referencial interpolado num ponto do trajeto. `r` é o versor horizontal para a direita. */
export interface Frame {
  s: number;
  x: number; y: number; z: number;
  tx: number; ty: number; tz: number;
  rx: number; rz: number;
  yaw: number;
  /** Curvatura com sinal (+ = curva à direita), em 1/m. */
  curv: number;
  /** Inclinação transversal: y desce `bank` por metro para a direita. */
  bank: number;
  limL: number; limR: number;
}
export const makeFrame = (): Frame => ({
  s: 0, x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 1, rx: -1, rz: 0, yaw: 0, curv: 0, bank: 0, limL: 0, limR: 0,
});
export interface Projection { index: number; s: number; d: number; dist2: number }

/**
 * Curva CatmullRom centrípeta reamostrada a comprimento de arco constante.
 * Toda a lógica (física, IA, meshes) usa estas tabelas: `s` é sempre em metros reais.
 */
export class TrackPath {
  readonly n: number;
  readonly ds: number;
  readonly length: number;
  readonly x: Float32Array; readonly y: Float32Array; readonly z: Float32Array;
  readonly tx: Float32Array; readonly ty: Float32Array; readonly tz: Float32Array;
  readonly rx: Float32Array; readonly rz: Float32Array;
  readonly curv: Float32Array; readonly bank: Float32Array;
  readonly limL: Float32Array; readonly limR: Float32Array;

  constructor(points: Vector3[], readonly closed: boolean, readonly halfWidth: number, limit: number, bankGain: number) {
    const curve = new CatmullRomCurve3(points, closed, 'centripetal');
    curve.arcLengthDivisions = points.length * 220;
    this.length = curve.getLength();
    const segs = Math.round(this.length / 3);
    this.ds = this.length / segs;
    this.n = closed ? segs : segs + 1;
    const pts = curve.getSpacedPoints(segs);
    const mk = (): Float32Array => new Float32Array(this.n);
    this.x = mk(); this.y = mk(); this.z = mk();
    this.tx = mk(); this.ty = mk(); this.tz = mk();
    this.rx = mk(); this.rz = mk();
    this.curv = mk(); this.bank = mk();
    this.limL = mk().fill(limit); this.limR = mk().fill(limit);
    for (let i = 0; i < this.n; i++) {
      const p = pts[i]!;
      this.x[i] = p.x; this.y[i] = p.y; this.z[i] = p.z;
    }
    for (let i = 0; i < this.n; i++) {
      const a = this.wrap(i - 1);
      const b = this.wrap(i + 1);
      const dx = this.x[b]! - this.x[a]!;
      const dy = this.y[b]! - this.y[a]!;
      const dz = this.z[b]! - this.z[a]!;
      const l = Math.hypot(dx, dy, dz) || 1;
      const h = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l; this.ty[i] = dy / l; this.tz[i] = dz / l;
      this.rx[i] = -dz / h; this.rz[i] = dx / h;
    }
    const raw = mk();
    for (let i = 0; i < this.n; i++) {
      const a = this.wrap(i - 2);
      const b = this.wrap(i + 2);
      const cross = this.tz[a]! * this.tx[b]! - this.tx[a]! * this.tz[b]!;
      const dot = this.tx[a]! * this.tx[b]! + this.tz[a]! * this.tz[b]!;
      const span = closed ? 4 : Math.max(1, b - a);
      raw[i] = -Math.atan2(cross, dot) / (span * this.ds);
    }
    this.smooth(raw, this.curv, 3);
    for (let i = 0; i < this.n; i++) raw[i] = clamp(this.curv[i]! * bankGain, -0.11, 0.11);
    this.smooth(raw, this.bank, 7);
  }

  private smooth(src: Float32Array, dst: Float32Array, r: number): void {
    for (let i = 0; i < this.n; i++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[this.wrap(i + k)]!;
      dst[i] = sum / (2 * r + 1);
    }
  }

  wrap(i: number): number {
    return this.closed ? mod(i, this.n) : clamp(i, 0, this.n - 1);
  }

  wrapS(s: number): number {
    return this.closed ? mod(s, this.length) : clamp(s, 0, this.length);
  }

  frameAt(s: number, out: Frame): Frame {
    const q = this.wrapS(s) / this.ds;
    const i0 = Math.min(Math.floor(q), this.n - 1);
    const t = q - i0;
    const i1 = this.wrap(i0 + 1);
    const L = (a: Float32Array): number => lerp(a[i0]!, a[i1]!, t);
    out.s = this.wrapS(s);
    out.x = L(this.x); out.y = L(this.y); out.z = L(this.z);
    out.tx = L(this.tx); out.ty = L(this.ty); out.tz = L(this.tz);
    const h = Math.hypot(out.tx, out.tz) || 1;
    out.rx = -out.tz / h; out.rz = out.tx / h;
    out.yaw = Math.atan2(out.tx, out.tz);
    out.curv = L(this.curv); out.bank = L(this.bank);
    out.limL = L(this.limL); out.limR = L(this.limR);
    return out;
  }

  curvAt(s: number): number {
    return this.curv[this.wrap(Math.round(this.wrapS(s) / this.ds))]!;
  }

  /** Ponto mais próximo do trajeto. `hint` < 0 procura em todo o trajeto. */
  project(x: number, z: number, hint: number, out: Projection): Projection {
    let best = 0;
    let bd = Infinity;
    const test = (i: number): void => {
      const dx = x - this.x[i]!;
      const dz = z - this.z[i]!;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    };
    if (hint < 0) for (let i = 0; i < this.n; i++) test(i);
    else for (let k = -10; k <= 10; k++) test(this.wrap(hint + k));
    // Refinação contínua ao longo da tangente horizontal.
    const h = Math.hypot(this.tx[best]!, this.tz[best]!);
    const ux = this.tx[best]! / h;
    const uz = this.tz[best]! / h;
    const dx = x - this.x[best]!;
    const dz = z - this.z[best]!;
    // Correção da curvatura: os arcos paralelos têm comprimento (1 - d*curv).
    const dRaw = dx * -uz + dz * ux;
    const along = ((dx * ux + dz * uz) * h) / Math.max(0.3, 1 - dRaw * this.curv[best]!);
    const s = best * this.ds + clamp(along, -this.ds, this.ds);
    out.index = best;
    out.s = this.wrapS(s);
    const q = out.s / this.ds;
    const i0 = Math.min(Math.floor(q), this.n - 1);
    const i1 = this.wrap(i0 + 1);
    const t = q - i0;
    const cx = lerp(this.x[i0]!, this.x[i1]!, t);
    const cz = lerp(this.z[i0]!, this.z[i1]!, t);
    const rx = lerp(this.rx[i0]!, this.rx[i1]!, t);
    const rz = lerp(this.rz[i0]!, this.rz[i1]!, t);
    out.d = (x - cx) * rx + (z - cz) * rz;
    out.dist2 = (x - cx) ** 2 + (z - cz) ** 2;
    return out;
  }
}
