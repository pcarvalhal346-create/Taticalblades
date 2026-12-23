import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, ExtrudeGeometry, Matrix4, Quaternion,
  Shape, TubeGeometry, Vector3, Euler,
} from 'three';

export interface Surf {
  color: number;
  rough?: number; metal?: number; glow?: number;
  /** 0..1: quanto a cor da instância tinge este material. */
  mask?: number;
  flat?: boolean;
}
export type V3 = readonly [number, number, number];

const _v = new Vector3(), _a = new Vector3(), _b = new Vector3(), _c = new Vector3();
const _q = new Quaternion(), _m = new Matrix4(), _s = new Vector3();
const UP = new Vector3(0, 1, 0);
const _col = new Color();

export const trs = (p: V3, r: V3 = [0, 0, 0], s: V3 | number = 1): Matrix4 =>
  new Matrix4().compose(
    new Vector3(...p),
    new Quaternion().setFromEuler(new Euler(...r)),
    typeof s === 'number' ? new Vector3(s, s, s) : new Vector3(...s),
  );
export const MIRROR_X = new Matrix4().makeScale(-1, 1, 1);

interface Vtx { p: Vector3; n: Vector3 }
const mix = (a: Vtx, b: Vtx, t: number): Vtx => ({ p: a.p.clone().lerp(b.p, t), n: a.n.clone().lerp(b.n, t) });

/** Corta o triângulo exatamente na fronteira entre duas cores: grafismos nítidos sem texturas. */
function cutByPaint(t: Vtx[], paint: (c: Vector3) => Surf, emit: (t: Vtx[], m: Surf) => void, depth: number): void {
  const [a, b, c] = t as [Vtx, Vtx, Vtx];
  const ma = paint(a.p), mb = paint(b.p), mc = paint(c.p);
  const same = (x: Surf, y: Surf): boolean => x.color === y.color && x.rough === y.rough;
  if (same(ma, mb) && same(mb, mc)) {
    const mid: Vtx = mix(mix(a, b, 0.5), c, 1 / 3);
    if (depth > 0 || same(paint(mid.p), ma)) { emit(t, ma); return; }
    for (const q of [[a, b, mid], [b, c, mid], [c, a, mid]]) cutByPaint(q, paint, emit, depth + 1);
    return;
  }
  // Roda o triângulo para que o vértice isolado fique em primeiro lugar.
  const [o, u, w, mo] = same(mb, mc) ? [a, b, c, ma] : same(ma, mc) ? [b, c, a, mb] : [c, a, b, mc];
  const cross = (q: Vtx): Vtx => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; if (same(paint(mix(o, q, m).p), mo)) lo = m; else hi = m; }
    return mix(o, q, (lo + hi) / 2);
  };
  const p = cross(u), q = cross(w);
  emit([o, p, q], mo);
  if (depth < 2 && !same(paint(u.p), paint(w.p))) { cutByPaint([p, u, w], paint, emit, depth + 1); cutByPaint([p, w, q], paint, emit, depth + 1); return; }
  const mu = paint(u.p);
  emit([p, u, w], mu);
  emit([p, w, q], mu);
}

/** Acumula geometrias com materiais por vértice e devolve uma única BufferGeometry. */
export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly surf: number[] = [];

  get triangles(): number { return this.pos.length / 9; }

  /** `paint` permite escolher o material por triângulo em função da posição em espaço local. */
  add(geo: BufferGeometry, surf: Surf | ((c: Vector3) => Surf), matrix?: Matrix4): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const flip = matrix ? matrix.determinant() < 0 : false;
    const nm = matrix ? _m.copy(matrix).invert().transpose() : null;
    const emit = (v: Vtx[], m: Surf): void => {
      _col.set(m.color);
      let flat: Vector3 | null = null;
      if (m.flat) flat = new Vector3().subVectors(v[1]!.p, v[0]!.p).cross(_s.subVectors(v[2]!.p, v[0]!.p)).normalize();
      for (const k of flip ? [0, 2, 1] : [0, 1, 2]) {
        _v.copy(v[k]!.p);
        if (matrix) _v.applyMatrix4(matrix);
        this.pos.push(_v.x, _v.y, _v.z);
        _v.copy(flat ?? v[k]!.n);
        if (nm) _v.transformDirection(nm); else _v.normalize();
        this.nor.push(_v.x, _v.y, _v.z);
        this.col.push(_col.r, _col.g, _col.b);
        this.surf.push(m.rough ?? 0.6, m.metal ?? 0, m.glow ?? 0, m.mask ?? 0);
      }
    };
    for (let i = 0; i < p.count; i += 3) {
      const tri = [0, 1, 2].map((k) => ({ p: new Vector3().fromBufferAttribute(p, i + k), n: new Vector3().fromBufferAttribute(n, i + k) }));
      if (typeof surf === 'function') cutByPaint(tri, surf, emit, 0);
      else emit(tri, surf);
    }
    return this;
  }

  both(geo: BufferGeometry, surf: Surf | ((c: Vector3) => Surf), matrix = new Matrix4()): this {
    this.add(geo, surf, matrix);
    return this.add(geo, surf, new Matrix4().multiplyMatrices(MIRROR_X, matrix));
  }

  /** Paralelepípedo com topo e base de dimensões diferentes (cantos chanfrados visualmente). */
  box(size: V3, surf: Surf, p: V3, r: V3 = [0, 0, 0], taper: readonly [number, number] = [1, 1]): this {
    return this.add(taperBox(size, taper), { flat: true, ...surf }, trs(p, r));
  }

  bar(a: V3, b: V3, r0: number, surf: Surf, r1 = r0, seg = 8): this {
    _a.set(...a); _b.set(...b);
    const len = _a.distanceTo(_b);
    const g = new CylinderGeometry(r1, r0, len, seg);
    _q.setFromUnitVectors(UP, _c.subVectors(_b, _a).normalize());
    return this.add(g, surf, new Matrix4().compose(_v.addVectors(_a, _b).multiplyScalar(0.5).clone(), _q.clone(), new Vector3(1, 1, 1)));
  }

  /** Viga de secção retangular entre dois pontos. */
  beam(a: V3, b: V3, w: number, h: number, surf: Surf, endScale = 1): this {
    _a.set(...a); _b.set(...b);
    const len = _a.distanceTo(_b);
    const g = taperBox([w, len, h], [endScale, endScale]);
    const y = _b.clone().sub(_a).normalize();
    const x = new Vector3(1, 0, 0).addScaledVector(y, -y.x).normalize();
    const z = new Vector3().crossVectors(x, y);
    const m = new Matrix4().makeBasis(x, y, z).setPosition(_v.addVectors(_a, _b).multiplyScalar(0.5));
    return this.add(g, { flat: true, ...surf }, m);
  }

  tube(points: V3[], radius: number, surf: Surf, seg = 14, radial = 7): this {
    const c = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), false, 'centripetal');
    return this.add(new TubeGeometry(c, seg, radius, radial), surf);
  }

  /** Placa extrudida a partir de um contorno 2D em (z, y), com espessura em x. */
  plate(outline: readonly (readonly [number, number])[], x: number, thick: number, surf: Surf, bevel = 0.006, tilt: V3 = [0, 0, 0]): this {
    const sh = new Shape();
    outline.forEach(([z, y], i) => (i ? sh.lineTo(z, y) : sh.moveTo(z, y)));
    const g = new ExtrudeGeometry(sh, { depth: thick, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1 });
    // (x,y,z) da forma → (espessura em x, y, z em profundidade)
    const m = new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(0, 1, 0), new Vector3(-1, 0, 0)).setPosition(x + thick, 0, 0);
    return this.add(g, { flat: true, ...surf }, new Matrix4().multiplyMatrices(trs([0, 0, 0], tilt), m));
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('aSurf', new BufferAttribute(new Float32Array(this.surf), 4));
    g.computeBoundingSphere();
    return g;
  }
}

function taperBox(size: V3, taper: readonly [number, number]): BufferGeometry {
  const g = new BoxGeometry(...size);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * taper[0], p.getY(i), p.getZ(i) * taper[1]);
  return g;
}

export interface LoftSection {
  z: number; y: number;
  /** Meia-largura, altura acima e abaixo do centro. */
  w: number; up: number; down: number;
  /** Expoente da superelipse: 2 = elipse, 4 = quase retângulo arredondado. */
  n?: number; x?: number;
}
/** Superfície contínua que passa por secções superelípticas ao longo de z, com normais suaves e topos fechados. */
export function loft(sections: LoftSection[], ring = 16, smooth = 3): BufferGeometry {
  const secs: Required<LoftSection>[] = [];
  const S = sections.map((s) => ({ n: 2.4, x: 0, ...s }));
  const keys = ['z', 'y', 'w', 'up', 'down', 'n', 'x'] as const;
  for (let i = 0; i < S.length - 1; i++) {
    for (let k = 0; k < smooth; k++) {
      const t = k / smooth;
      const p0 = S[Math.max(0, i - 1)]!, p1 = S[i]!, p2 = S[i + 1]!, p3 = S[Math.min(S.length - 1, i + 2)]!;
      const o = {} as Required<LoftSection>;
      for (const key of keys) {
        const a = p0[key], b = p1[key], c = p2[key], d = p3[key];
        // Catmull-Rom com limite para não ultrapassar em larguras.
        const v = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
        o[key] = key === 'w' || key === 'up' || key === 'down' ? Math.max(0.0005, v) : v;
      }
      secs.push(o);
    }
  }
  secs.push(S[S.length - 1]!);
  const pos: number[] = [];
  const idx: number[] = [];
  for (const s of secs) {
    for (let j = 0; j < ring; j++) {
      const a = (j / ring) * Math.PI * 2;
      const c = Math.cos(a), sn = Math.sin(a);
      const e = 2 / s.n;
      pos.push(
        s.x + s.w * Math.sign(c) * Math.abs(c) ** e,
        s.y + (sn >= 0 ? s.up : s.down) * Math.sign(sn) * Math.abs(sn) ** e,
        s.z,
      );
    }
  }
  const up = S[S.length - 1]!.z > S[0]!.z;
  for (let i = 0; i < secs.length - 1; i++) {
    for (let j = 0; j < ring; j++) {
      const a = i * ring + j, b = i * ring + ((j + 1) % ring), c = a + ring, d = b + ring;
      if (up) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
  }
  const cap = (i: number, first: boolean): void => {
    const s = secs[i]!;
    const center = pos.length / 3;
    pos.push(s.x, s.y + (s.up - s.down) / 2, s.z);
    for (let j = 0; j < ring; j++) {
      const a = i * ring + j, b = i * ring + ((j + 1) % ring);
      if (first === up) idx.push(center, b, a); else idx.push(center, a, b);
    }
  };
  cap(0, true); cap(secs.length - 1, false);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Desativa a tampa interpolada e devolve um membro ao longo de +Y, a partir da origem. */
export function limb(sections: LoftSection[], ring = 10, smooth = 2): BufferGeometry {
  // z do loft → y; "cima" do loft (y) → -z ... rodar -90° em X leva +z a +y e +y a -z.
  return loft(sections, ring, smooth).rotateX(-Math.PI / 2);
}
