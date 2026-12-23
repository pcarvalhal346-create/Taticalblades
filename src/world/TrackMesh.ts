import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, Vector3, type Material,
} from 'three';
import { clamp, clamp01, lerp, noise2, smoothstep } from '../core/math';
import { MeshBuilder, type Surf } from '../render/MeshBuilder';
import { asphaltTexture, cobbleTexture, dirtTexture } from '../render/textures';
import { rampProfile, type Track } from '../track/TrackGenerator';
import { makeFrame, type TrackPath } from '../track/TrackPath';

const CHUNK = 36;
/** Rasto de vértices para fitas ao longo da pista. */
class Strip {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; surf: number[] = []; idx: number[] = [];
  vert(p: Vector3, n: Vector3, u: number, v: number, c: Color, s: readonly [number, number, number] = [0.9, 0, 0]): void {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(u, v); this.col.push(c.r, c.g, c.b); this.surf.push(...s, 0);
  }
  /** Liga duas filas de `w` vértices. */
  row(w: number): void {
    const b = this.pos.length / 3 - w, a = b - w;
    for (let k = 0; k < w - 1; k++) this.idx.push(a + k, a + k + 1, b + k, a + k + 1, b + k + 1, b + k);
  }
  geo(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('aSurf', new BufferAttribute(new Float32Array(this.surf), 4));
    g.setIndex(this.idx);
    return g;
  }
}

const f = makeFrame();
const v = new Vector3();

export type BarrierStyle = 'wall' | 'rail' | 'bridge' | 'none' | 'stone';

export class TrackMesh {
  readonly group = new Group();
  readonly posts: { x: number; y: number; z: number; yaw: number }[] = [];
  private readonly mats: MeshStandardMaterial[];

  constructor(private readonly track: Track, private readonly surface: Material) {
    const mk = (map: ReturnType<typeof asphaltTexture>, rough: number): MeshStandardMaterial =>
      new MeshStandardMaterial({ map, roughness: rough, vertexColors: true });
    this.mats = [mk(asphaltTexture(track.def.halfWidth), 0.82), mk(cobbleTexture(), 0.7), mk(dirtTexture(), 0.95)];
    track.paths.forEach((p, k) => {
      const mat = k === 0 ? this.mats[0]! : this.mats[track.shortcuts[k - 1]!.surface === 'cobble' ? 1 : 2]!;
      this.road(p, k, mat);
      this.edges(p, k);
      for (const side of [-1, 1] as const) this.barrier(p, k, side);
    });
    this.ramps();
    this.finish();
  }

  private add(s: Strip, mat: Material, shadow = false): void {
    if (!s.idx.length) return;
    const m = new Mesh(s.geo(), mat);
    m.receiveShadow = true; m.castShadow = shadow;
    this.group.add(m);
  }

  private last(p: TrackPath): number { return p.closed ? p.n : p.n - 1; }

  private road(p: TrackPath, k: number, mat: Material): void {
    const hw = p.halfWidth, len = k === 0 ? 16 : 8;
    const tiles = Math.max(1, Math.round(p.length / len));
    const c = new Color(), up = new Vector3();
    for (let a = 0; a < this.last(p); a += CHUNK) {
      const s = new Strip();
      for (let i = a; i <= Math.min(a + CHUNK, this.last(p)); i++) {
        p.frameAt(i === p.n && p.closed ? p.length - 1e-3 : i * p.ds, f);
        const dark = this.shade(k, f.s);
        const patch = 0.96 + noise2(i * 0.13, k * 9) * 0.07;
        c.setScalar(dark * patch);
        up.set(-f.tx * f.ty, 1, -f.tz * f.ty).normalize();
        up.x += f.rx * f.bank; up.z += f.rz * f.bank; up.normalize();
        const cols = 6;
        for (let q = 0; q <= cols; q++) {
          const d = (q / cols * 2 - 1) * hw;
          // Os atalhos ficam ligeiramente abaixo da estrada nas bocas para não haver z-fighting.
          v.set(f.x + f.rx * d, f.y - d * f.bank - (k ? this.sink(v.set(f.x + f.rx * d, 0, f.z + f.rz * d)) : 0), f.z + f.rz * d);
          s.vert(v, up, q / cols, (i * p.ds / p.length) * tiles, c);
        }
        if (i > a) s.row(cols + 1);
      }
      this.add(s, mat);
    }
  }

  private sink(p: Vector3): number { return this.track.isOpenAt(1, p.x, p.z) || this.track.isOpenAt(2, p.x, p.z) ? 0.14 : 0; }

  /** Escurecimento artificial dentro dos túneis. */
  private shade(path: number, s: number): number {
    if (path) return 1;
    const sec = this.track.sectionAt(s);
    return sec === 'tunnel' ? 0.62 : sec === 'gallery' ? 0.8 : 1;
  }

  /** Bermas, corretores azul/branco e talude até ao terreno. */
  private edges(p: TrackPath, k: number): void {
    const up = new Vector3(0, 1, 0), c = new Color(), c2 = new Color();
    for (const side of [-1, 1] as const) {
      const lims = side < 0 ? p.limL : p.limR;
      for (let a = 0; a < this.last(p); a += CHUNK) {
        const s = new Strip(), kerb = new Strip();
        let prevK = false;
        for (let i = a; i <= Math.min(a + CHUNK, this.last(p)); i++) {
          const j = p.wrap(i);
          p.frameAt(i * p.ds >= p.length && p.closed ? 0 : i * p.ds, f);
          const lim = lims[j]!;
          const wide = lim - p.halfWidth > 3;
          const at = (d: number, dy: number): Vector3 => v.set(f.x + f.rx * d * side, f.y - d * side * f.bank + dy, f.z + f.rz * d * side);
          const dark = this.shade(k, f.s);
          c.set(k === 0 ? (wide ? 0xdcb77c : 0x9a9184) : k === 1 ? 0xb9ab92 : 0xa87a4a).multiplyScalar(dark);
          c2.set(k === 1 ? 0xb9ab92 : 0xb3854f);
          const open = this.track.isOpenAt(k, f.x + f.rx * lim * side, f.z + f.rz * lim * side, 0.5);
          const lower = k ? 0.16 : 0.015;
          const sec = k === 0 ? this.track.sectionAt(f.s) : null;
          const drop = open ? 0.3 : sec === 'bridge' ? 0.02 : 3.4;
          // Ordem dos vértices escolhida para a face ficar virada para cima em ambos os lados.
          const ring: [number, number, Color][] = [[p.halfWidth - 0.05, -lower, c], [lim, -lower - (wide ? 0.02 : 0), c], [lim + 0.7, -lower - 0.1, c2], [lim + (sec === 'bridge' || open ? 0.75 : 8), -drop, c2]];
          if (side < 0) ring.reverse();
          for (const [d, dy, cc] of ring) s.vert(at(d, dy), up, d, i, cc);
          if (i > a) s.row(4);
          // Corretores só em curva.
          const isK = k === 0 && Math.abs(p.curv[j]!) > 0.0052 && !sec;
          if (isK && prevK) {
            const tone = i % 2 ? 0xf6f2e6 : 0x1f4fae;
            c2.set(tone);
            for (const di of [i - 1, i]) {
              p.frameAt(di * p.ds, f);
              const kr: [number, number][] = [[p.halfWidth - 0.35, 0.01], [p.halfWidth + 0.1, 0.075], [p.halfWidth + 0.75, 0.02]];
              if (side < 0) kr.reverse();
              for (const [d, dy] of kr) kerb.vert(at(d, dy), up, 0, 0, c2, [0.55, 0, 0]);
            }
            kerb.row(3);
          }
          prevK = isK;
        }
        this.add(s, this.surface);
        this.add(kerb, this.surface);
      }
    }
  }

  private style(k: number, s: number, side: -1 | 1): BarrierStyle {
    if (k === 1) return 'stone';
    if (k === 2) return 'stone';
    const sec = this.track.sectionAt(s);
    if (sec === 'tunnel') return 'none';
    if (sec === 'bridge') return 'bridge';
    if (side < 0 && (s < 1340 || s > 2600)) return 'wall';
    return 'rail';
  }

  private barrier(p: TrackPath, k: number, side: -1 | 1): void {
    const lims = side < 0 ? p.limL : p.limR;
    const n = new Vector3(), c = new Color();
    // Perfis (deslocamento para fora, altura, cor, [rug, metal, emissão]).
    type Row = [number, number, number, [number, number, number]];
    const M: [number, number, number] = [0.6, 0, 0];
    const PROFILE: Record<BarrierStyle, Row[]> = {
      none: [],
      wall: [[0, -0.1, 0xf4eee0, M], [0, 0.62, 0xf4eee0, M], [0, 0.62, 0x1f5fc0, M], [-0.04, 0.8, 0x1f5fc0, M], [0.34, 0.8, 0x1f5fc0, M], [0.32, 0.62, 0x1f5fc0, M], [0.32, 0.62, 0xe6dcc6, M], [0.32, -0.6, 0xe6dcc6, M]],
      rail: [[0.1, 0.34, 0xc3c8cc, [0.35, 0.85, 0]], [0, 0.42, 0xc3c8cc, [0.35, 0.85, 0]], [0, 0.5, 0xc3c8cc, [0.35, 0.85, 0]], [0.09, 0.58, 0x9aa0a6, [0.35, 0.85, 0]], [0, 0.66, 0xc3c8cc, [0.35, 0.85, 0]], [0, 0.74, 0xc3c8cc, [0.35, 0.85, 0]], [0.1, 0.82, 0xc3c8cc, [0.35, 0.85, 0]]],
      bridge: [[0, -0.1, 0xe9e4d8, M], [0.1, 0.7, 0xe9e4d8, M], [0.1, 0.7, 0xf0432a, M], [0.1, 0.84, 0xf0432a, M], [0.36, 0.84, 0xf0432a, M], [0.36, -1.4, 0xd8d1c2, M]],
      stone: [[0, -0.2, 0xd9c49c, [0.95, 0, 0]], [0.03, 0.55, 0xd9c49c, [0.95, 0, 0]], [0.05, 0.62, 0xf0e2c0, [0.95, 0, 0]], [0.45, 0.62, 0xf0e2c0, [0.95, 0, 0]], [0.5, -0.8, 0xc4a878, [0.95, 0, 0]]],
    };
    for (let a = 0; a < this.last(p); a += CHUNK) {
      const s = new Strip();
      let prev: BarrierStyle = 'none';
      for (let i = a; i <= Math.min(a + CHUNK, this.last(p)); i++) {
        const j = p.wrap(i);
        p.frameAt(i * p.ds >= p.length && p.closed ? 0 : i * p.ds, f);
        const lim = lims[j]!;
        const x = f.x + f.rx * lim * side, z = f.z + f.rz * lim * side;
        let st = this.style(k, f.s, side);
        if (this.track.isOpenAt(k, x, z, -0.2)) st = 'none';
        const rows = PROFILE[st];
        if (st !== 'none') {
          const wob = st === 'stone' ? noise2(i * 0.7, side) * 0.07 : 0;
          const emit = (at: number): void => {
            for (let q = 0; q < rows.length; q++) {
              const [o, h, col, sf] = rows[q]!;
              const nx = rows[Math.min(q + 1, rows.length - 1)]!, pv = rows[Math.max(q - 1, 0)]!;
              const dy = nx[1] - pv[1], dx = nx[0] - pv[0];
              // Normal do perfil: roda a tangente (dx, dy) para o lado da estrada.
              const l = Math.hypot(dx, dy) || 1;
              const out = -dy / l, upn = dx / l;
              n.set(f.rx * side * out, upn, f.rz * side * out);
              const d = (lims[p.wrap(at)]! + o) * side;
              c.set(col);
              if (st === 'stone') c.multiplyScalar(0.92 + noise2(at * 1.3, q) * 0.12);
              if (st === 'wall' && at % 8 === 0) c.multiplyScalar(0.94);
              v.set(f.x + f.rx * d, f.y - d * f.bank + h + wob, f.z + f.rz * d);
              s.vert(v, n, 0, 0, c, sf);
            }
          };
          if (prev !== st && i > a) { p.frameAt((i - 1) * p.ds, f); emit(i - 1); p.frameAt(i * p.ds >= p.length && p.closed ? 0 : i * p.ds, f); prev = st; }
          emit(i);
          if (prev === st) {
            const w = rows.length;
            const b = s.pos.length / 3 - w, q0 = b - w;
            for (let q = 0; q < w - 1; q++) {
              if (side > 0) s.idx.push(q0 + q, q0 + q + 1, b + q, q0 + q + 1, b + q + 1, b + q);
              else s.idx.push(q0 + q, b + q, q0 + q + 1, q0 + q + 1, b + q, b + q + 1);
            }
          }
          if (st === 'rail' && i % 2 === 0) {
            const d = (lim + 0.14) * side;
            this.posts.push({ x: f.x + f.rx * d, y: f.y - d * f.bank, z: f.z + f.rz * d, yaw: f.yaw });
          }
        }
        prev = st;
      }
      this.add(s, this.surface, true);
    }
  }

  private ramps(): void {
    for (const r of this.track.def.ramps) {
      const p = this.track.paths[r.path]!;
      const s = new Strip();
      const c = new Color(), up = new Vector3(0, 1, 0), nrm = new Vector3();
      const hw = r.width / 2;
      const main = r.special ? 0xf0432a : 0x1f5fc0;
      const place = (u: number, d0: number, lift: number): void => {
        p.frameAt(r.s + u * r.length, f);
        const d = r.d + d0;
        v.set(f.x + f.rx * d, f.y - d * f.bank + lift, f.z + f.rz * d);
      };
      const height = (u: number): number => rampProfile(Math.max(u, 0.0001)) * r.height + 0.03;
      // Setas pintadas: cada faixa em V é geometria própria, por isso os limites são sempre nítidos.
      const BANDS = 9, POINT = 0.16, cols = [-1, -0.5, 0, 0.5, 1];
      for (let k = 0; k <= BANDS; k++) {
        const arrow = k % 2 === 1;
        c.set(arrow ? 0xffd23a : main);
        for (let i = 0; i <= 4; i++) {
          for (const q of cols) {
            const at = (e: number): number => clamp((e / BANDS) * (1 + POINT) - Math.abs(q) * POINT, 0, 1);
            const u = lerp(at(k), k === BANDS ? 1 : at(k + 1), i / 4);
            place(u, q * hw, height(u));
            s.vert(v, up, 0, 0, c, [0.5, 0.1, arrow ? 0.3 : 0.05]);
          }
          if (i) s.row(cols.length);
        }
      }
      // Flancos: nascem do asfalto com inclinação própria para a interseção com a estrada ser limpa.
      c.set(0xe8e0cf);
      const flare = (h: number): number => hw + Math.min(1, 0.12 + h * 0.7);
      for (const e of [-1, 1]) {
        for (let i = 0; i <= 16; i++) {
          const u = i / 16, h = height(u);
          p.frameAt(r.s + u * r.length, f);
          nrm.set(f.rx * e, 0.8, f.rz * e).normalize();
          const edge = (outer: boolean): void => { place(u, e * (outer ? flare(h) : hw), outer ? -0.2 : h); s.vert(v, nrm, 0, 0, c, [0.7, 0, 0]); };
          edge(e > 0 ? false : true); edge(e > 0 ? true : false);
          if (i) s.row(2);
        }
      }
      // Face traseira.
      const back = new Strip();
      c.set(0x8d877b);
      p.frameAt(r.s + r.length, f);
      nrm.set(f.tx, 0, f.tz);
      const foot = flare(r.height);
      for (const y of [1, 0]) for (const d0 of [-foot, -hw, hw, foot]) {
        const d = r.d + d0;
        const h = Math.abs(d0) > hw ? 0 : r.height + 0.03;
        v.set(f.x + f.rx * d, f.y - d * f.bank + (y ? h : -0.1), f.z + f.rz * d);
        back.vert(v, nrm, 0, 0, c, [0.8, 0, 0]);
      }
      back.row(4);
      this.add(s, this.surface, true); this.add(back, this.surface);
      // Balizas luminosas que anunciam a rampa.
      const b = new MeshBuilder();
      const glow: Surf = { color: r.special ? 0xff5a2a : 0x35c8ff, glow: 1.8 };
      for (const e of [-1, 1]) {
        p.frameAt(r.s + r.length * 0.98, f);
        const d = r.d + e * (hw + 0.25);
        const y = f.y - d * f.bank;
        b.bar([f.x + f.rx * d, y, f.z + f.rz * d], [f.x + f.rx * d, y + r.height + 0.7, f.z + f.rz * d], 0.06, { color: 0x20252f, metal: 0.4 });
        b.box([0.14, 0.7, 0.14], glow, [f.x + f.rx * d, y + r.height + 0.75, f.z + f.rz * d], [0, f.yaw, 0]);
      }
      this.group.add(new Mesh(b.build(), this.surface));
    }
  }

  /** Meta em xadrez pintada sobre o asfalto. */
  private finish(): void {
    const s = new Strip();
    const c = new Color(), up = new Vector3(0, 1, 0);
    const p = this.track.main, hw = p.halfWidth, cells = 18;
    for (let r = 0; r < 3; r++) for (let q = 0; q < cells; q++) {
      c.set((r + q) % 2 ? 0xf7f3e6 : 0x15171c);
      for (const [a, b] of [[0, 0], [0, 1], [1, 0], [1, 1]] as const) {
        p.frameAt((r + a) * 0.95, f);
        const d = -hw + ((q + b) / cells) * hw * 2;
        v.set(f.x + f.rx * d, f.y - d * f.bank + 0.02, f.z + f.rz * d);
        s.vert(v, up, 0, 0, c, [0.7, 0, 0]);
      }
      s.row(2);
    }
    this.add(s, this.surface);
  }
}

/** Fator 0..1 de "dentro de túnel" usado para baixar a luz do sol. */
export function tunnelFactor(track: Track, path: number, s: number): number {
  if (path) return 0;
  let k = 0;
  for (const sec of track.def.sections) {
    if (sec.kind !== 'tunnel') continue;
    k = Math.max(k, clamp01(smoothstep(sec.from - 4, sec.from + 18, s) * (1 - smoothstep(sec.to - 18, sec.to + 4, s))));
  }
  return k;
}
