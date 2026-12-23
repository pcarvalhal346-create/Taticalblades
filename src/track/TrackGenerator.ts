import { Vector3 } from 'three';
import { clamp01, lerp, mod, smoothstep, wrapDelta } from '../core/math';
import { TrackPath, makeFrame, type Projection } from './TrackPath';
import type { RampDef, SectionKind, SurfaceKind, TrackDefinition } from './types';

export interface Shortcut { path: TrackPath; name: string; from: number; to: number; surface: SurfaceKind; entryD: number }
export interface TrackLocation { path: number; index: number; s: number; d: number }

const SKIRT = 1.1;

/** Pista completa: estrada principal, atalhos e consultas de superfície. Lógica pura, sem WebGL. */
export class Track {
  readonly main: TrackPath;
  readonly shortcuts: Shortcut[];
  readonly paths: TrackPath[];
  /** Linha de corrida (d alvo por amostra) por trajeto. */
  readonly lines: Float32Array[];
  private readonly tmp: Projection = { index: 0, s: 0, d: 0, dist2: 0 };
  private readonly frame = makeFrame();

  constructor(readonly def: TrackDefinition) {
    const limit = def.halfWidth + def.shoulder;
    this.main = new TrackPath(def.points.map((p) => new Vector3(...p)), true, def.halfWidth, limit, 6);
    for (const r of def.runoffs) {
      const arr = r.side < 0 ? this.main.limL : this.main.limR;
      for (let i = 0; i < this.main.n; i++) {
        const s = i * this.main.ds;
        const k = smoothstep(r.from, r.from + 25, s) * (1 - smoothstep(r.to - 25, r.to, s));
        arr[i] = Math.max(arr[i]!, limit + r.width * k);
      }
    }
    this.shortcuts = def.shortcuts.map((sc) => {
      const end = (s: number): Vector3[] =>
        [0, 26].map((k) => {
          const f = this.main.frameAt(s + (s === sc.from ? k : -k), this.frame);
          const d = sc.side * (def.halfWidth - 3.4 + (k ? 3.2 : 0));
          return new Vector3(f.x + f.rx * d, f.y - d * f.bank, f.z + f.rz * d);
        });
      const a = end(sc.from);
      const b = end(sc.to);
      const pts = [a[0]!, a[1]!, ...sc.points.map((p) => new Vector3(...p)), b[1]!, b[0]!];
      return {
        path: new TrackPath(pts, false, sc.halfWidth, sc.halfWidth + 0.9, 3),
        name: sc.name, from: sc.from, to: sc.to, surface: sc.surface,
        entryD: sc.side * (def.halfWidth - 3.4),
      };
    });
    this.paths = [this.main, ...this.shortcuts.map((s) => s.path)];
    this.lines = this.paths.map(racingLine);
  }

  get length(): number { return this.main.length; }

  /** Converte posição num trajeto em metros equivalentes da volta principal. */
  lapDistance(path: number, s: number): number {
    if (path === 0) return s;
    const sc = this.shortcuts[path - 1]!;
    return lerp(sc.from, sc.to, clamp01(s / sc.path.length));
  }

  sectionAt(s: number): SectionKind | null {
    for (const sec of this.def.sections) if (s >= sec.from && s <= sec.to) return sec.kind;
    return null;
  }

  surfaceAt(path: number, d: number): SurfaceKind {
    if (path > 0) return this.shortcuts[path - 1]!.surface;
    return Math.abs(d) > this.def.halfWidth + 0.6 ? 'dirt' : 'asphalt';
  }

  limits(path: number, s: number): [number, number] {
    const p = this.paths[path]!;
    const i = p.wrap(Math.round(s / p.ds));
    return [-p.limL[i]!, p.limR[i]!];
  }

  rampAt(path: number, s: number, d: number): RampDef | null {
    for (const r of this.def.ramps) {
      if (r.path !== path) continue;
      const u = wrapDelta(s - r.s, this.paths[path]!.closed ? this.length : 1e9);
      if (u >= 0 && u <= r.length && Math.abs(d - r.d) < r.width / 2 + SKIRT) return r;
    }
    return null;
  }

  private rampHeight(path: number, s: number, d: number): number {
    const r = this.rampAt(path, s, d);
    if (!r) return 0;
    const u = wrapDelta(s - r.s, this.paths[path]!.closed ? this.length : 1e9) / r.length;
    const side = clamp01((r.width / 2 + SKIRT - Math.abs(d - r.d)) / SKIRT);
    return rampProfile(u) * r.height * side;
  }

  groundY(path: number, s: number, d: number): number {
    const f = this.paths[path]!.frameAt(s, this.frame);
    return f.y - d * f.bank + this.rampHeight(path, s, d);
  }

  /**
   * Atualiza a localização de um corpo. O trajeto muda quando o corpo sai da faixa atual
   * e está dentro da outra: a zona conduzível é a união das duas fitas.
   */
  locate(x: number, z: number, loc: TrackLocation): TrackLocation {
    const cur = this.paths[loc.path]!;
    const p = cur.project(x, z, loc.index, this.tmp);
    loc.index = p.index; loc.s = p.s; loc.d = p.d;
    if (loc.path === 0) {
      const over = p.d < 0 ? -p.d - cur.limL[p.index]! : p.d - cur.limR[p.index]!;
      if (over > -1.2) {
        for (let k = 0; k < this.shortcuts.length; k++) {
          const sc = this.shortcuts[k]!;
          if (loc.s < sc.from - 20 || loc.s > sc.to + 20) continue;
          const q = sc.path.project(x, z, -1, this.tmp);
          if (q.s > 1 && q.s < sc.path.length - 1 && Math.abs(q.d) < sc.path.limL[0]!) {
            loc.path = k + 1; loc.index = q.index; loc.s = q.s; loc.d = q.d;
            return loc;
          }
        }
      }
      return loc;
    }
    const sc = this.shortcuts[loc.path - 1]!;
    if (loc.s < 60 || loc.s > sc.path.length - 60) {
      const nearEnd = loc.s > sc.path.length / 2;
      const hint = Math.round((nearEnd ? sc.to - (sc.path.length - loc.s) : sc.from + loc.s) / this.main.ds);
      const q = this.main.project(x, z, this.main.wrap(hint), this.tmp);
      const lim = q.d < 0 ? this.main.limL[q.index]! : this.main.limR[q.index]!;
      if (Math.abs(q.d) < lim - 1.4) {
        loc.path = 0; loc.index = q.index; loc.s = q.s; loc.d = q.d;
      }
    }
    return loc;
  }

  /** Verdadeiro se um ponto da berma cai dentro de outra fita (boca de atalho): aí não há barreira. */
  isOpenAt(path: number, x: number, z: number, margin = 0): boolean {
    for (let k = 0; k < this.paths.length; k++) {
      if (k === path || (path > 0 && k > 0)) continue;
      const o = this.paths[k]!;
      const q = o.project(x, z, -1, this.tmp);
      if (!o.closed && (q.s <= 0.5 || q.s >= o.length - 0.5)) continue;
      const lim = q.d < 0 ? o.limL[q.index]! : o.limR[q.index]!;
      if (Math.abs(q.d) < lim - margin && q.dist2 < (lim + 1) ** 2) return true;
    }
    return false;
  }

  worldAt(path: number, s: number, d: number, out: Vector3): Vector3 {
    const f = this.paths[path]!.frameAt(s, this.frame);
    return out.set(f.x + f.rx * d, f.y - d * f.bank, f.z + f.rz * d);
  }

  forwardDelta(from: number, to: number): number {
    return wrapDelta(mod(to, this.length) - mod(from, this.length), this.length);
  }
}

/** Perfil da rampa: entrada suave e saída com inclinação constante. */
export const rampProfile = (u: number): number => (u <= 0 || u > 1 ? 0 : u < 0.4 ? (u * u) / 0.64 : 0.25 + ((u - 0.4) / 0.6) * 0.75);

/** Linha de corrida por relaxação: aproxima cada ponto do segmento entre vizinhos, dentro da faixa útil. */
function racingLine(p: TrackPath): Float32Array {
  const step = 4;
  const m = Math.floor(p.n / step);
  const lim = p.halfWidth * 0.72;
  const d = new Float32Array(m);
  const at = (i: number): number => (p.closed ? mod(i, m) : Math.min(Math.max(i, 0), m - 1));
  for (let it = 0; it < 500; it++) {
    for (let i = 0; i < m; i++) {
      if (!p.closed && (i === 0 || i === m - 1)) continue;
      const a = at(i - 1), b = at(i + 1);
      const ia = a * step, ib = b * step, ii = i * step;
      const mx = (p.x[ia]! + p.rx[ia]! * d[a]! + p.x[ib]! + p.rx[ib]! * d[b]!) / 2;
      const mz = (p.z[ia]! + p.rz[ia]! * d[a]! + p.z[ib]! + p.rz[ib]! * d[b]!) / 2;
      const want = (mx - p.x[ii]!) * p.rx[ii]! + (mz - p.z[ii]!) * p.rz[ii]!;
      d[i] = Math.min(lim, Math.max(-lim, d[i]! + (want - d[i]!) * 0.8));
    }
  }
  const out = new Float32Array(p.n);
  for (let i = 0; i < p.n; i++) {
    const q = i / step;
    const i0 = Math.floor(q);
    out[i] = lerp(d[at(i0)]!, d[at(i0 + 1)]!, q - i0);
  }
  return out;
}
