import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshBasicMaterial, Vector3 } from 'three';

import { smoothstep } from '../core/math';

const N = 30;

/** Fitas luminosas viradas para a câmara deixadas pelas motos durante o nitro. */
export class TrailSystem {
  readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly pts: Float32Array;
  private readonly power: Float32Array;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly acc: Float32Array;
  private readonly colors: Color[];
  private readonly a = new Vector3(); private readonly b = new Vector3(); private readonly c = new Vector3();

  constructor(private readonly count: number, colors: number[]) {
    this.colors = colors.map((c) => new Color(c));
    this.pts = new Float32Array(count * N * 3);
    this.power = new Float32Array(count * N);
    this.acc = new Float32Array(count);
    this.pos = new Float32Array(count * N * 6);
    this.col = new Float32Array(count * N * 6);
    const idx: number[] = [];
    for (let t = 0; t < count; t++) for (let i = 0; i < N - 1; i++) {
      const o = (t * N + i) * 2;
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('color', new BufferAttribute(this.col, 3));
    g.setIndex(idx);
    this.mesh = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }));
    this.mesh.frustumCulled = false;
  }

  /** `power` 0 desliga: a cauda existente recolhe até desaparecer. */
  push(i: number, p: Vector3, power: number, dt: number): void {
    const o = i * N;
    this.acc[i]! += dt;
    const shift = this.acc[i]! > 1 / 55;
    if (shift) {
      this.acc[i] = 0;
      this.pts.copyWithin((o + 1) * 3, o * 3, (o + N - 1) * 3);
      this.power.copyWithin(o + 1, o, o + N - 1);
    }
    this.pts[o * 3] = p.x; this.pts[o * 3 + 1] = p.y; this.pts[o * 3 + 2] = p.z;
    this.power[o] = power;
  }

  update(camera: Vector3): void {
    const { a, b, c } = this;
    let any = false;
    for (let t = 0; t < this.count; t++) for (let i = 0; i < N; i++) {
      const o = t * N + i, q = t * N + Math.min(i + 1, N - 1), q0 = t * N + Math.max(i - 1, 0);
      a.set(this.pts[o * 3]!, this.pts[o * 3 + 1]!, this.pts[o * 3 + 2]!);
      b.set(this.pts[q * 3]! - this.pts[q0 * 3]!, this.pts[q * 3 + 1]! - this.pts[q0 * 3 + 1]!, this.pts[q * 3 + 2]! - this.pts[q0 * 3 + 2]!);
      const gap = b.lengthSq() > 400;
      c.subVectors(camera, a);
      b.cross(c).normalize();
      const k = 1 - i / (N - 1);
      // Desvanece junto à câmara: visto de trás, o rasto não pode tapar a estrada.
      const pw = gap ? 0 : this.power[o]! * k * smoothstep(2.6, 5.4, c.length());
      if (pw > 0.001) any = true;
      const w = (0.04 + 0.09 * this.power[o]!) * (0.35 + 0.65 * k) * (pw > 0 ? 1 : 0);
      this.pos[o * 6] = a.x + b.x * w; this.pos[o * 6 + 1] = a.y + b.y * w; this.pos[o * 6 + 2] = a.z + b.z * w;
      this.pos[o * 6 + 3] = a.x - b.x * w; this.pos[o * 6 + 4] = a.y - b.y * w; this.pos[o * 6 + 5] = a.z - b.z * w;
      const col = this.colors[t]!;
      for (const e of [0, 3]) { this.col[o * 6 + e] = col.r * pw * 1.25; this.col[o * 6 + e + 1] = col.g * pw * 1.25; this.col[o * 6 + e + 2] = col.b * pw * 1.25; }
    }
    this.mesh.visible = any;
    this.mesh.geometry.getAttribute('position').needsUpdate = true;
    this.mesh.geometry.getAttribute('color').needsUpdate = true;
  }
}
