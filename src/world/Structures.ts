import { CanvasTexture as CanvasTex, Color, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion, Vector3, BufferGeometry, BufferAttribute, DoubleSide, type Material } from 'three';
import { fbm2, noise2 } from '../core/math';
import { MeshBuilder, trs, type Surf, type V3 } from '../render/MeshBuilder';
import { tileTexture } from '../render/textures';
import type { Track } from '../track/TrackGenerator';
import { makeFrame, type Frame } from '../track/TrackPath';

const CONCRETE: Surf = { color: 0xe6e0d2, rough: 0.8 };
const WHITE: Surf = { color: 0xf6f1e6, rough: 0.6 };
const RED: Surf = { color: 0xf0432a, rough: 0.45, metal: 0.1 };

/** Túnel, galeria da falésia, ponte atirantada e pórtico da meta. */
export class Structures {
  readonly group = new Group();
  private readonly f = makeFrame();
  private readonly v = new Vector3();

  constructor(private readonly track: Track, private readonly surface: Material) {
    for (const s of track.def.sections) {
      if (s.kind === 'tunnel') this.tunnel(s.from, s.to);
      else if (s.kind === 'gallery') this.gallery(s.from, s.to);
      else this.bridge(s.from, s.to);
    }
    this.gantry();
  }

  private mesh(b: MeshBuilder, cast = true): void {
    const m = new Mesh(b.build(), this.surface);
    m.castShadow = cast; m.receiveShadow = true;
    this.group.add(m);
  }
  private at(d: number, y: number, f: Frame = this.f): V3 {
    return [f.x + f.rx * d, f.y - Math.max(-12, Math.min(12, d)) * f.bank + y, f.z + f.rz * d];
  }

  private tunnel(from: number, to: number): void {
    const p = this.track.main, step = 6, n = Math.ceil((to - from) / step);
    const N = 14, W = 10.6, H = 7.6;
    const lining: number[] = [], lc: number[] = [], ls: number[] = [];
    const rock: number[] = [], rc: number[] = [], rs: number[] = [];
    const inner: Vector3[][] = [], outer: Vector3[][] = [];
    for (let i = 0; i <= n; i++) {
      p.frameAt(from + (i / n) * (to - from), this.f);
      const a: Vector3[] = [], o: Vector3[] = [];
      for (let k = 0; k <= N; k++) {
        const t = (k / N) * Math.PI;
        const x = -Math.cos(t), y = Math.sin(t);
        a.push(new Vector3(...this.at(Math.sign(x) * Math.abs(x) ** 0.5 * W, y ** 0.72 * H - 0.35 * (1 - y))));
        const end = Math.min(i, n - i) / n;
        const bulge = 1 + Math.min(1, end * 5) * 0.55;
        const nx = Math.cos(t) * -1;
        const rough = fbm2(i * 0.5 + 3, k * 0.6) * 5 * Math.min(1, end * 9 + 0.25);
        o.push(new Vector3(...this.at(nx * (26 + rough) * (1 + (bulge - 1) * 0.6), y * (13.5 * bulge + rough) - 9 * (1 - y) ** 2)));
      }
      inner.push(a); outer.push(o);
    }
    const cA = new Color(0xe8a45c), cB = new Color(0xf3cf94), cC = new Color(0xb8683a), grass = new Color(0x93a044), c = new Color();
    const push = (P: number[], C: number[], S: number[], t: Vector3[], col: Color, s: [number, number, number]): void => {
      for (const q of t) { P.push(q.x, q.y, q.z); C.push(col.r, col.g, col.b); S.push(...s, 0); }
    };
    for (let i = 0; i < n; i++) for (let k = 0; k < N; k++) {
      const [a, b, d, e] = [inner[i]![k]!, inner[i]![k + 1]!, inner[i + 1]![k]!, inner[i + 1]![k + 1]!];
      const band = k <= 1 || k >= N - 2;
      c.set(band ? 0xd9d6ca : i % 5 === 0 ? 0xf0a437 : 0x4c505c);
      const glow = i % 5 === 0 && !band ? 0.35 : 0.05;
      push(lining, lc, ls, [a, d, b, b, d, e], c, [0.55, 0.1, glow]);
      const [A, B, D, E] = [outer[i]![k]!, outer[i]![k + 1]!, outer[i + 1]![k]!, outer[i + 1]![k + 1]!];
      const top = Math.min(k, N - 1 - k) > 3;
      const strat = Math.sin(A.y * 1.15 + noise2(A.x * 0.03, A.z * 0.03) * 2.4);
      c.copy(top ? grass : strat > 0.3 ? cB : strat < -0.5 ? cC : cA);
      push(rock, rc, rs, [A, B, D], c, [0.95, 0, 0]);
      c.offsetHSL(0, 0, 0.02);
      push(rock, rc, rs, [B, E, D], c, [0.95, 0, 0]);
    }
    // Testas dos portais: coroa entre o arco interior e o perfil da rocha.
    for (const [i, flip] of [[0, false], [n, true]] as const) for (let k = 0; k < N; k++) {
      const a = inner[i]![k]!, b = inner[i]![k + 1]!, A = outer[i]![k]!, B = outer[i]![k + 1]!;
      const m1 = a.clone().lerp(A, 0.18), m2 = b.clone().lerp(B, 0.18);
      const q = (t: Vector3[], col: Color): void => push(rock, rc, rs, flip ? [t[0]!, t[2]!, t[1]!] : t, col, [0.9, 0, 0]);
      c.set(0xf6f1e6); q([a, b, m1], c); q([b, m2, m1], c);
      c.copy(k % 2 ? cA : cB); q([m1, m2, A], c); q([m2, B, A], c);
    }
    const mk = (P: number[], C: number[], S: number[], cast: boolean): void => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(C), 3));
      g.setAttribute('aSurf', new BufferAttribute(new Float32Array(S), 4));
      g.computeVertexNormals();
      const m = new Mesh(g, this.surface);
      m.castShadow = cast; m.receiveShadow = !cast;
      this.group.add(m);
    };
    mk(lining, lc, ls, false); mk(rock, rc, rs, true);
    // Lâmpadas e painéis de azulejo.
    const lamps = new MeshBuilder();
    const tiles: number[] = [], tuv: number[] = [];
    for (let s = from + 6; s < to - 4; s += 12) {
      p.frameAt(s, this.f);
      for (const d of [-4, 4]) lamps.box([0.35, 0.08, 4.2], { color: 0xffd9a0, glow: 3 }, this.at(d, 6.45), [0, this.f.yaw, 0]);
    }
    for (let i = 0; i < n; i++) for (const side of [-1, 1]) {
      const P: Vector3[] = [];
      for (const s of [i, i + 1]) {
        p.frameAt(from + (s / n) * (to - from), this.f);
        for (const y of [0.9, 2.9]) P.push(new Vector3(...this.at(side * 10.02, y)));
      }
      const order = side > 0 ? [0, 1, 2, 1, 3, 2] : [0, 2, 1, 1, 2, 3];
      for (const q of order) { const o = P[q]!; tiles.push(o.x, o.y, o.z); tuv.push((q > 1 ? 1 : 0) * 3 + i * 3, q % 2); }
    }
    const tg = new BufferGeometry();
    tg.setAttribute('position', new BufferAttribute(new Float32Array(tiles), 3));
    tg.setAttribute('uv', new BufferAttribute(new Float32Array(tuv), 2));
    tg.computeVertexNormals();
    const map = tileTexture();
    this.group.add(new Mesh(tg, new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.28, roughness: 0.22, side: DoubleSide })));
    this.mesh(lamps, false);
  }

  private gallery(from: number, to: number): void {
    const p = this.track.main, b = new MeshBuilder();
    const n = Math.round((to - from) / 6.5);
    let prev: { l: V3; r: V3 } | null = null;
    for (let i = 0; i <= n; i++) {
      p.frameAt(from + (i / n) * (to - from), this.f);
      const l = this.at(-10.9, 6.3), r = this.at(11.5, 7.1);
      b.beam(this.at(-10.9, -0.6), l, 0.9, 0.9, WHITE, 0.8);
      b.beam(this.at(11.4, -0.6), r, 0.9, 0.9, WHITE, 1);
      b.beam(l, r, 0.7, 0.55, WHITE);
      if (prev) {
        for (const t of [0, 1 / 3, 2 / 3]) {
          const mix = (A: V3, B: V3, k: number): V3 => [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k + 0.45, A[2] + (B[2] - A[2]) * k];
          const k = t + 1 / 6;
          b.beam(mix(prev.l, prev.r, k), mix(l, r, k), 7.9, 0.35, t === 0 ? { color: 0x1f5fc0, rough: 0.6 } : CONCRETE);
        }
      }
      prev = { l, r };
    }
    this.mesh(b);
  }

  private bridge(from: number, to: number): void {
    const p = this.track.main;
    const deck = new MeshBuilder();
    const n = Math.round((to - from) / 9);
    let prev: V3 | null = null;
    for (let i = 0; i <= n; i++) {
      p.frameAt(from + (i / n) * (to - from), this.f);
      const c = this.at(0, -0.95);
      if (prev) deck.beam(prev, c, 21, 1.1, CONCRETE);
      const c2: V3 = [c[0], c[1] - 1.1, c[2]];
      if (prev) deck.beam([prev[0], prev[1] - 1.1, prev[2]], c2, 9, 1.3, { ...CONCRETE, color: 0xc9c1af });
      prev = c;
      if (i % 5 === 2) {
        for (const d of [-4.5, 4.5]) {
          const t = this.at(d, -2.2);
          deck.bar([t[0], -14, t[2]], t, 1.5, CONCRETE, 1.1, 10);
        }
      }
    }
    this.mesh(deck);
    // Dois mastros em A com tirantes: marco visual da pista.
    const steel = new MeshBuilder();
    for (const s of [from + 105, to - 105]) {
      p.frameAt(s, this.f);
      const base = { ...this.f };
      const top = this.at(0, 44, base);
      for (const e of [-1, 1]) {
        const foot = this.at(e * 13.2, -14, base), knee = this.at(e * 12.2, 1, base);
        steel.beam(foot, knee, 2.4, 2.4, WHITE);
        steel.beam(knee, top, 2.2, 2.2, WHITE, 0.6);
      }
      steel.beam(this.at(-9.4, 13, base), this.at(9.4, 13, base), 1.1, 1.1, RED);
      steel.beam(top, [top[0], top[1] + 7, top[2]], 1.3, 1.3, RED, 0.4);
      for (let k = 1; k <= 7; k++) for (const dir of [-1, 1]) for (const e of [-1, 1]) {
        p.frameAt(s + dir * k * 13, this.f);
        steel.bar(this.at(e * 10.7, 0.6), [top[0], top[1] - 14 + k * 1.9, top[2]], 0.07, { color: 0xf2ede0, rough: 0.5 }, 0.07, 4);
      }
    }
    this.mesh(steel);
    // Candeeiros da ponte.
    const lamp = new MeshBuilder();
    lamp.bar([0, 0, 0], [0, 7, 0], 0.1, { color: 0x2a2f3a, metal: 0.4 }, 0.06, 6);
    lamp.bar([0, 7, 0], [1.6, 7.3, 0], 0.06, { color: 0x2a2f3a, metal: 0.4 }, 0.04, 5);
    lamp.box([0.7, 0.08, 0.25], { color: 0xffe2b0, glow: 2.2 }, [1.6, 7.25, 0]);
    const spots: Matrix4[] = [];
    for (let s = from + 20; s < to; s += 34) for (const e of [-1, 1]) {
      p.frameAt(s, this.f);
      spots.push(new Matrix4().compose(this.v.set(...this.at(e * 10.5, 0)).clone(), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.f.yaw + (e < 0 ? Math.PI : 0)), new Vector3(1, 1, 1)));
    }
    const im = new InstancedMesh(lamp.build(), this.surface, spots.length);
    spots.forEach((m, i) => im.setMatrixAt(i, m));
    im.computeBoundingSphere();
    this.group.add(im);
  }

  private gantry(): void {
    const b = new MeshBuilder();
    this.track.main.frameAt(2, this.f);
    const dark: Surf = { color: 0x20252f, rough: 0.5, metal: 0.4 };
    for (const e of [-1, 1]) {
      b.beam(this.at(e * 11.3, -1), this.at(e * 10.6, 7.2), 1.0, 1.0, RED, 0.75);
      b.beam(this.at(e * 12.6, -1), this.at(e * 10.9, 5.6), 0.35, 0.35, dark);
    }
    b.beam(this.at(-11.2, 7.4), this.at(11.2, 7.4), 0.5, 2.1, dark);
    b.beam(this.at(-11.6, 8.7), this.at(11.6, 8.7), 0.75, 0.25, RED);
    b.beam(this.at(-11.6, 6.2), this.at(11.6, 6.2), 0.75, 0.16, { color: 0xffc21a, glow: 0.8 });
    for (let i = 0; i < 9; i++) {
      const o = this.at(-8 + i * 2, 5.95);
      b.add(new CylinderGeometry(0.2, 0.2, 0.2, 10), { color: 0xffe9c4, glow: 1.6 }, trs(o));
    }
    this.mesh(b);
    // Letreiro.
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 96;
    const g = c.getContext('2d')!;
    g.fillStyle = '#20252f'; g.fillRect(0, 0, 1024, 96);
    g.fillStyle = '#f7f1e3'; g.font = 'italic 900 78px "Arial Narrow", "Roboto Condensed", Arial, sans-serif';
    g.textAlign = 'center'; g.fillText('ATLANTIC HIGHWAY', 512, 76, 980);
    const map = new CanvasTex(c);
    for (const e of [1, -1]) {
      const m = new Mesh(new PlaneGeometry(17, 1.6), new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.5 }));
      const o = this.at(0, 7.4);
      m.position.set(o[0] - this.f.tx * 0.3 * e, o[1], o[2] - this.f.tz * 0.3 * e);
      m.rotation.y = this.f.yaw + (e > 0 ? Math.PI : 0);
      this.group.add(m);
    }
  }
}
