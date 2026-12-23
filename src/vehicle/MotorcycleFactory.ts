import {
  BufferGeometry, CylinderGeometry, ExtrudeGeometry, LatheGeometry, Path, Shape, TorusGeometry, Vector2, Vector3,
} from 'three';
import type { PaintScheme } from '../config/paint';
import { MeshBuilder, loft, trs, type Surf, type V3 } from '../render/MeshBuilder';
import { VARIANTS, type BikeVariant, type VariantSpec } from './variants';

export const WHEEL_RADIUS = 0.315;

export interface BikeRig {
  /** Eixos e pontos de contacto no referencial da mota (origem no chão, +z para a frente, +x à esquerda). */
  frontAxle: V3; rearAxle: V3;
  steerPivot: V3;
  /** Punho esquerdo relativo ao pivô da direção; o direito é simétrico em x. */
  grip: V3;
  peg: V3; seat: V3; swingPivot: V3; exhaust: V3; tail: V3;
}
export interface BikeParts {
  rig: BikeRig;
  chassis: BufferGeometry; steer: BufferGeometry; swingarm: BufferGeometry;
  frontWheel: BufferGeometry; rearWheel: BufferGeometry;
  brakeLight: BufferGeometry;
  triangles: number;
}

const RUBBER: Surf = { color: 0x17171a, rough: 0.88 };
const DARK: Surf = { color: 0x1d2026, rough: 0.55, metal: 0.25 };
const CARBON: Surf = { color: 0x14161a, rough: 0.32, metal: 0.35 };
const ALLOY: Surf = { color: 0xaeb4bb, rough: 0.34, metal: 0.92 };
const STEEL: Surf = { color: 0x7d848c, rough: 0.38, metal: 0.9 };
const TITAN: Surf = { color: 0x9b7f66, rough: 0.3, metal: 0.95 };
const GOLD: Surf = { color: 0xd79a3a, rough: 0.28, metal: 0.95 };

/** Constrói motociclos completos a partir de um `VariantSpec` e de um esquema de cores. */
export class MotorcycleFactory {
  static create(variant: BikeVariant, paint: PaintScheme): BikeParts {
    return new MotorcycleFactory(VARIANTS[variant], paint).build();
  }

  private readonly body: Surf;
  private readonly accent: Surf;
  private readonly rims: Surf;
  private readonly rig: BikeRig;

  private constructor(private readonly v: VariantSpec, paint: PaintScheme) {
    this.body = { color: paint.body, rough: 0.24, metal: 0.28 };
    this.accent = { color: paint.accent, rough: 0.3, metal: 0.2 };
    this.rims = { color: paint.rims, rough: 0.3, metal: 0.65 };
    const zF = v.wheelbase / 2, zR = -v.wheelbase / 2;
    const pivot: V3 = [0, 0.86, zF - 0.235];
    this.rig = {
      frontAxle: [0, WHEEL_RADIUS, zF], rearAxle: [0, WHEEL_RADIUS, zR],
      steerPivot: pivot,
      grip: [v.barWidth, v.barHeight - pivot[1], v.fairing === 'full' ? -0.03 : -0.085],
      peg: [0.175, 0.37, -0.3], seat: [0, 0.83, -0.24],
      swingPivot: [0, 0.43, -0.17], exhaust: [-0.19, 0.5, zR + 0.12], tail: [0, 0.84 + v.tailLift, zR + 0.05],
    };
  }

  private build(): BikeParts {
    const chassis = new MeshBuilder();
    this.engine(chassis); this.frame(chassis); this.tank(chassis); this.tail(chassis);
    this.exhaust(chassis); this.fairings(chassis);
    const steer = new MeshBuilder();
    this.front(steer);
    const swing = new MeshBuilder();
    this.swingarm(swing);
    const fw = this.wheel(0.06, true), rw = this.wheel(this.v.rearTyre, false);
    const brake = new MeshBuilder();
    const [, ty, tz] = this.rig.tail;
    brake.box([0.15, 0.022, 0.03], { color: 0xff1a12, glow: 1, rough: 0.3 }, [0, ty - 0.012, tz - 0.03]);
    brake.both(new CylinderGeometry(0.004, 0.012, 0.07, 6), { color: 0xff1a12, glow: 1 }, trs([0.085, ty - 0.03, tz - 0.01], [0.6, 0, 0.6]));
    const all = [chassis, steer, swing, fw, rw];
    return {
      rig: this.rig, chassis: chassis.build(), steer: steer.build(), swingarm: swing.build(),
      frontWheel: fw.build(), rearWheel: rw.build(), brakeLight: brake.build(),
      triangles: all.reduce((n, b) => n + b.triangles, 0),
    };
  }

  /** Roda completa centrada na origem, eixo em x. */
  private wheel(half: number, front: boolean): MeshBuilder {
    const b = new MeshBuilder();
    const R = WHEEL_RADIUS, rimR = 0.222;
    const toX = trs([0, 0, 0], [0, 0, Math.PI / 2]);
    const tyre: Vector2[] = [];
    for (let i = 0; i <= 10; i++) {
      const a = (i / 10) * Math.PI;
      const c = Math.cos(a);
      tyre.push(new Vector2(rimR + (R - rimR) * Math.sin(a) ** 0.62, -half * Math.sign(c) * Math.abs(c) ** 0.85));
    }
    b.add(new LatheGeometry(tyre, 40), (c) => {
      // Sulcos: alternância subtil que torna visível a rotação do pneu.
      const ang = Math.atan2(c.x, c.z);
      const groove = Math.abs(c.y) > half * 0.25 && Math.sin(ang * 20 + c.y * 60) > 0.8;
      return groove ? { color: 0x08080a, rough: 1 } : RUBBER;
    }, toX);
    const rw = half * 0.82;
    const rim = [[rimR + 0.004, -rw], [rimR - 0.012, -rw * 0.96], [rimR - 0.03, -rw * 0.5], [rimR - 0.036, 0], [rimR - 0.03, rw * 0.5], [rimR - 0.012, rw * 0.96], [rimR + 0.004, rw]]
      .map(([x, y]) => new Vector2(x, y));
    b.add(new LatheGeometry(rim, 40), this.rims, toX);
    b.add(new LatheGeometry([...rim].reverse(), 40), this.rims, toX);
    // Fita de jante com três falhas, para a rotação se ler a alta velocidade.
    for (const side of [-1, 1]) {
      b.add(new TorusGeometry(rimR - 0.004, 0.004, 5, 40), (c) =>
        Math.sin(Math.atan2(c.y, c.x) * 3) > 0.75 ? DARK : this.accent, trs([side * rw, 0, 0], [0, Math.PI / 2, 0]));
    }
    const n = this.v.spokes;
    for (let i = 0; i < n; i++) {
      for (const twin of n <= 3 ? [-0.13, 0.13] : [-0.09, 0.09]) {
        const a = (i / n) * Math.PI * 2;
        const p0: V3 = [0, Math.cos(a) * 0.04, Math.sin(a) * 0.04];
        const p1: V3 = [0, Math.cos(a + twin) * (rimR - 0.03), Math.sin(a + twin) * (rimR - 0.03)];
        b.beam(p0, p1, rw * 0.9, n <= 3 ? 0.036 : 0.022, this.rims, 0.72);
      }
    }
    b.add(new CylinderGeometry(0.045, 0.045, rw * 2.3, 14), ALLOY, toX);
    b.add(new CylinderGeometry(0.018, 0.018, rw * 2 + 0.1, 8), STEEL, toX);
    const disc = this.disc(front ? 0.158 : 0.112);
    for (const side of front ? [-1, 1] : [-1]) {
      const x = side * (rw + 0.018);
      b.add(disc, { color: 0xc3c7cc, rough: 0.28, metal: 1, flat: true }, trs([x - 0.0025, 0, 0], [0, Math.PI / 2, 0]));
      b.add(new CylinderGeometry(0.07, 0.07, 0.012, 10), GOLD, trs([x, 0, 0], [0, 0, Math.PI / 2]));
    }
    if (!front) {
      b.add(new CylinderGeometry(0.105, 0.105, 0.008, 26), { ...STEEL, flat: true }, trs([rw + 0.03, 0, 0], [0, 0, Math.PI / 2]));
    }
    return b;
  }

  /** Disco ondulado e perfurado. */
  private disc(r: number): BufferGeometry {
    const sh = new Shape();
    const N = 48;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const q = r * (1 + 0.028 * Math.sin(a * 8));
      if (i) sh.lineTo(Math.cos(a) * q, Math.sin(a) * q); else sh.moveTo(q, 0);
    }
    const inner = new Path();
    inner.absarc(0, 0, r * 0.62, 0, Math.PI * 2, true);
    sh.holes.push(inner);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const h = new Path();
      h.absarc(Math.cos(a) * r * 0.81, Math.sin(a) * r * 0.81, r * 0.06, 0, Math.PI * 2, true);
      sh.holes.push(h);
    }
    return new ExtrudeGeometry(sh, { depth: 0.005, bevelEnabled: false, curveSegments: 6 });
  }

  private engine(b: MeshBuilder): void {
    const k = this.v.bulk;
    b.add(loft([
      { z: -0.2, y: 0.4, w: 0.1 * k, up: 0.08, down: 0.09, n: 4 },
      { z: -0.1, y: 0.4, w: 0.155 * k, up: 0.12, down: 0.13, n: 4.5 },
      { z: 0.1, y: 0.38, w: 0.165 * k, up: 0.12, down: 0.13, n: 4.5 },
      { z: 0.22, y: 0.37, w: 0.12 * k, up: 0.08, down: 0.1, n: 4 },
    ], 16, 2), { color: 0x3a3f47, rough: 0.45, metal: 0.75 });
    // Bloco inclinado com alhetas e tampa das válvulas.
    const tilt: V3 = [0.42, 0, 0];
    b.box([0.3 * k, 0.17, 0.17], { color: 0x2c3037, rough: 0.5, metal: 0.7 }, [0, 0.545, 0.12], tilt);
    for (let i = 0; i < 6; i++) {
      const h = 0.485 + i * 0.024;
      b.box([0.325 * k, 0.007, 0.195], STEEL, [0, h, 0.093 + i * 0.011], tilt);
    }
    b.box([0.31 * k, 0.075, 0.15], { color: 0x54331f, rough: 0.42, metal: 0.75 }, [0, 0.655, 0.168], tilt, [0.92, 0.7]);
    // Tampas laterais: embraiagem e alternador.
    for (const [s, z, r] of [[1, -0.04, 0.085], [-1, -0.07, 0.1], [-1, 0.12, 0.06], [1, 0.12, 0.055]] as const) {
      const x = s * 0.165 * k;
      b.add(new CylinderGeometry(r * 0.82, r, 0.045, 18), { ...ALLOY, color: 0x8b9199 }, trs([x + s * 0.012, 0.385, z], [0, 0, -s * Math.PI / 2]));
      b.add(new CylinderGeometry(r * 0.42, r * 0.5, 0.012, 14), this.accent, trs([x + s * 0.04, 0.385, z], [0, 0, -s * Math.PI / 2]));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        b.add(new CylinderGeometry(0.006, 0.006, 0.05, 5), STEEL, trs([x + s * 0.014, 0.385 + Math.cos(a) * r * 0.9, z + Math.sin(a) * r * 0.9], [0, 0, Math.PI / 2]));
      }
    }
    // Radiador com lamelas e mangueiras.
    b.box([0.3, 0.24, 0.035], DARK, [0, 0.6, 0.335], [-0.18, 0, 0]);
    for (let i = 0; i < 8; i++) b.box([0.27, 0.006, 0.01], STEEL, [0, 0.505 + i * 0.027, 0.336 + i * 0.005 + 0.012], [-0.18, 0, 0]);
    b.tube([[0.14, 0.52, 0.32], [0.17, 0.48, 0.22], [0.15, 0.46, 0.12]], 0.013, RUBBER, 8, 6);
    b.tube([[-0.14, 0.69, 0.31], [-0.17, 0.7, 0.24], [-0.13, 0.66, 0.16]], 0.013, RUBBER, 8, 6);
  }

  private frame(b: MeshBuilder): void {
    const paint = this.v.fairing === 'round' ? DARK : this.accent;
    for (const s of [1, -1]) {
      const head: V3 = [s * 0.05, 0.86, this.rig.steerPivot[2] + 0.015];
      const mid: V3 = [s * 0.172, 0.7, 0.1];
      const piv: V3 = [s * 0.15, 0.44, -0.17];
      b.beam(head, mid, 0.036, 0.085, paint, 0.95);
      b.beam(mid, piv, 0.036, 0.085, paint, 1.15);
      b.bar([s * 0.055, 0.78, 0.44], [s * 0.165, 0.56, 0.16], 0.014, paint);
      b.bar([s * 0.055, 0.78, 0.44], [s * 0.165, 0.66, 0.04], 0.012, paint);
      b.add(new CylinderGeometry(0.034, 0.034, 0.02, 14), ALLOY, trs([s * 0.172, 0.43, -0.17], [0, 0, Math.PI / 2]));
      // Subquadro.
      b.bar([s * 0.13, 0.66, -0.06], [s * 0.075, 0.8 + this.v.tailLift * 0.5, -0.5], 0.013, paint);
      b.bar([s * 0.14, 0.52, -0.17], [s * 0.075, 0.78 + this.v.tailLift * 0.5, -0.42], 0.012, paint);
      // Poisa-pés e pedais.
      const [px, py, pz] = this.rig.peg;
      b.plate([[pz - 0.05, py + 0.13], [pz + 0.09, py + 0.09], [pz + 0.02, py - 0.03], [pz - 0.03, py - 0.02]], s > 0 ? 0.13 : -0.14, 0.01, ALLOY, 0.002);
      b.bar([s * 0.13, py, pz], [s * (px + 0.06), py, pz], 0.013, DARK);
      b.bar([s * 0.15, py - 0.01, pz + 0.05], [s * 0.17, py - 0.02, pz + 0.19], 0.007, ALLOY);
    }
    b.add(new CylinderGeometry(0.04, 0.045, 0.16, 14), paint, trs([0, 0.86, this.rig.steerPivot[2]], [-0.4, 0, 0]));
    // Amortecedor traseiro com mola.
    b.bar([0, 0.4, -0.26], [0, 0.72, -0.2], 0.018, GOLD);
    for (let i = 0; i < 7; i++) b.add(new TorusGeometry(0.036, 0.007, 5, 12), this.body, trs([0, 0.47 + i * 0.03, -0.247 + i * 0.0056], [Math.PI / 2 - 0.18, 0, 0]));
    // Descanso lateral recolhido.
    b.bar([0.13, 0.3, -0.12], [0.15, 0.25, -0.36], 0.01, DARK);
  }

  private tank(b: MeshBuilder): void {
    const { tankWidth: w, tankHeight: h } = this.v;
    const shape = loft([
      { z: -0.17, y: h - 0.13, w: w * 0.42, up: 0.03, down: 0.05, n: 3 },
      { z: -0.1, y: h - 0.12, w: w * 0.55, up: 0.07, down: 0.08, n: 3 },
      { z: 0.03, y: h - 0.12, w: w * 0.8, up: 0.125, down: 0.09, n: 3.1 },
      { z: 0.16, y: h - 0.11, w, up: 0.155, down: 0.1, n: 2.8 },
      { z: 0.27, y: h - 0.1, w: w * 0.98, up: 0.14, down: 0.1, n: 2.7 },
      { z: 0.36, y: h - 0.08, w: w * 0.62, up: 0.09, down: 0.08, n: 2.8 },
      { z: 0.4, y: h - 0.07, w: w * 0.42, up: 0.05, down: 0.05, n: 3 },
    ], 22, 4);
    b.add(shape, (c) => {
      const stripe = Math.abs(c.x) < 0.045 - (c.z - 0.1) * 0.03 && c.y > h - 0.06;
      const slash = Math.abs(c.x) > w * 0.6 && c.y < h - 0.06 + (c.z - 0.1) * 0.4 && c.y > h - 0.105 + (c.z - 0.1) * 0.4;
      return stripe || slash ? this.accent : this.body;
    });
    b.add(new CylinderGeometry(0.036, 0.04, 0.012, 18), ALLOY, trs([0, h + 0.042, 0.2], [0.02, 0, 0]));
    b.add(new CylinderGeometry(0.02, 0.02, 0.016, 12), DARK, trs([0, h + 0.044, 0.2]));
    // Banco em dois níveis.
    b.add(loft([
      { z: -0.14, y: 0.79, w: 0.075, up: 0.025, down: 0.05, n: 3 },
      { z: -0.22, y: 0.785, w: 0.12, up: 0.035, down: 0.05, n: 3.4 },
      { z: -0.36, y: 0.79, w: 0.13, up: 0.045, down: 0.05, n: 3.4 },
      { z: -0.43, y: 0.81 + this.v.tailLift * 0.4, w: 0.105, up: 0.06, down: 0.05, n: 3 },
    ], 16, 3), { color: 0x191a1f, rough: 0.82 });
  }

  private tail(b: MeshBuilder): void {
    const { tailLift: t, tailLength: L } = this.v;
    const z0 = -0.32, z1 = z0 - L * 0.62;
    b.add(loft([
      { z: z0, y: 0.755, w: 0.125, up: 0.03, down: 0.045, n: 3 },
      { z: z0 - L * 0.18, y: 0.785 + t * 0.4, w: 0.12, up: 0.055, down: 0.05, n: 2.8 },
      { z: z0 - L * 0.38, y: 0.815 + t * 0.8, w: 0.095, up: 0.055, down: 0.045, n: 2.8 },
      { z: z1, y: 0.835 + t, w: 0.075, up: 0.024, down: 0.022, n: 3 },
    ], 18, 3), (c) => (c.y > 0.83 + t * 0.7 && Math.abs(c.x) < 0.05 ? this.accent : this.body));
    const zr = this.rig.rearAxle[2];
    // Suporte de matrícula.
    b.beam([0, 0.78 + t, z1 + 0.06], [0, 0.6, zr - 0.24], 0.03, 0.014, DARK);
    b.box([0.17, 0.11, 0.008], { color: 0xf4f1e6, rough: 0.5 }, [0, 0.62, zr - 0.25], [0.35, 0, 0]);
    b.box([0.018, 0.105, 0.01], { color: 0x2353b0, rough: 0.5 }, [0.075, 0.62, zr - 0.252], [0.35, 0, 0]);
    for (const s of [1, -1]) {
      b.bar([s * 0.03, 0.7, zr - 0.18], [s * 0.13, 0.7, zr - 0.2], 0.006, DARK);
      b.box([0.05, 0.02, 0.02], { color: 0xff8a1c, glow: 0.7 }, [s * 0.14, 0.7, zr - 0.2]);
    }
  }

  private exhaust(b: MeshBuilder): void {
    for (let i = 0; i < 4; i++) {
      const x = -0.105 + i * 0.07;
      b.tube([[x, 0.6, 0.23], [x * 1.05, 0.52, 0.335], [x, 0.36, 0.335], [x * 0.75, 0.235, 0.22], [x * 0.5, 0.21, 0.02]], 0.0175, TITAN, 14, 7);
    }
    b.add(loft([
      { z: 0.1, y: 0.215, w: 0.075, up: 0.028, down: 0.028 }, { z: -0.05, y: 0.215, w: 0.1, up: 0.05, down: 0.045, n: 3 },
      { z: -0.2, y: 0.235, w: 0.07, up: 0.04, down: 0.035, n: 3 },
    ], 12, 2), STEEL);
    const can = (x: number, from: V3, to: V3, r: number): void => {
      b.tube([[x * 0.5, 0.24, -0.18], [x * 0.9, 0.27, -0.27], from], 0.024, TITAN, 8, 8);
      b.bar(from, to, r, CARBON, r * 1.12, 12);
      const d = new Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]).normalize();
      const at = (k: number): V3 => [to[0] + d.x * k, to[1] + d.y * k, to[2] + d.z * k];
      b.bar(at(-0.02), at(0.03), r * 1.16, ALLOY, r * 0.82, 12);
      b.bar(at(0.026), at(0.034), r * 0.6, { color: 0x050505, rough: 1 }, r * 0.6, 12);
      b.bar(from, [from[0] + d.x * 0.03, from[1] + d.y * 0.03, from[2] + d.z * 0.03], r * 0.75, ALLOY, r * 1.05, 12);
    };
    const { exhaust } = this.v;
    if (exhaust === 'side') can(-0.17, [-0.19, 0.34, -0.36], [-0.215, 0.52, -0.72], 0.05);
    else if (exhaust === 'twin') { can(-0.17, [-0.19, 0.3, -0.34], [-0.21, 0.38, -0.8], 0.043); can(-0.2, [-0.2, 0.4, -0.34], [-0.215, 0.49, -0.78], 0.043); }
    else { can(-0.05, [-0.06, 0.74, -0.44], [-0.06, 0.8 + this.v.tailLift * 0.8, -0.72], 0.036); can(0.05, [0.06, 0.74, -0.44], [0.06, 0.8 + this.v.tailLift * 0.8, -0.72], 0.036); }
  }

  private fairings(b: MeshBuilder): void {
    const full = this.v.fairing === 'full';
    // Quilha inferior.
    b.add(loft([
      { z: 0.3, y: 0.24, w: 0.05, up: 0.03, down: 0.03, n: 3 },
      { z: 0.2, y: 0.22, w: 0.13, up: 0.06, down: 0.05, n: 3.4 },
      { z: -0.04, y: 0.2, w: 0.14, up: 0.05, down: 0.045, n: 3.6 },
      { z: -0.22, y: 0.2, w: 0.09, up: 0.03, down: 0.03, n: 3 },
    ], 16, 3), (c) => (c.y < 0.185 ? CARBON : c.z > 0.12 ? this.accent : this.body));
    if (full) {
      // Laterais integrais com entradas de ar.
      for (const s of [1, -1]) {
        const x = s > 0 ? 0.178 : -0.19;
        b.plate([[0.5, 0.86], [0.62, 0.78], [0.5, 0.6], [0.36, 0.4], [0.16, 0.24], [-0.1, 0.25], [-0.02, 0.4], [0.1, 0.52], [0.06, 0.66], [0.2, 0.78]], x, 0.012, this.body, 0.008);
        b.plate([[0.42, 0.66], [0.32, 0.5], [0.18, 0.42], [0.2, 0.52], [0.26, 0.62]], s > 0 ? 0.194 : -0.206, 0.012, CARBON, 0.004);
        b.plate([[0.54, 0.79], [0.5, 0.7], [0.22, 0.7], [0.26, 0.75]], s > 0 ? 0.194 : -0.206, 0.01, this.accent, 0.003);
      }
      // Carenagem frontal fixa ao quadro.
      b.add(loft([
        { z: 0.44, y: 0.87, w: 0.185, up: 0.1, down: 0.13, n: 3 },
        { z: 0.58, y: 0.85, w: 0.17, up: 0.085, down: 0.11, n: 2.8 },
        { z: 0.7, y: 0.82, w: 0.115, up: 0.05, down: 0.06, n: 2.6 },
        { z: 0.76, y: 0.8, w: 0.045, up: 0.018, down: 0.02, n: 2.4 },
      ], 20, 3), (c) => (Math.abs(c.x) < 0.035 ? this.accent : this.body));
      this.screen(b, [0, 0.95, 0.5], 0.16, 0.17);
      for (const s of [1, -1]) b.box([0.085, 0.02, 0.012], { color: 0xeaf6ff, glow: 2.6 }, [s * 0.085, 0.845, 0.668], [0.35, s * 0.62, s * -0.3]);
      b.box([0.05, 0.035, 0.02], { color: 0x08090b, rough: 1 }, [0, 0.775, 0.735]);
      return;
    }
    // Ombreiras do radiador.
    const big = this.v.fairing === 'round' ? 1.12 : 1;
    for (const s of [1, -1]) {
      const x = s > 0 ? 0.165 : -0.177;
      b.plate([[0.2, 0.82], [0.42 * big, 0.79], [0.47 * big, 0.66], [0.37, 0.47], [0.27, 0.44], [0.3, 0.6], [0.16, 0.7]], x, 0.012, this.body, 0.009);
      b.plate([[0.4 * big, 0.74], [0.42 * big, 0.66], [0.36, 0.53], [0.33, 0.56], [0.355, 0.67]], s > 0 ? 0.184 : -0.196, 0.008, CARBON, 0.003);
      b.plate([[0.22, 0.795], [0.36, 0.775], [0.34, 0.745], [0.2, 0.755]], s > 0 ? 0.184 : -0.194, 0.006, this.accent, 0.002);
      // Aletas aerodinâmicas.
      b.box([0.075, 0.008, 0.07], CARBON, [s * 0.222, 0.62, 0.385], [0.12, 0, s * -0.18]);
    }
  }

  private screen(b: MeshBuilder, p: V3, w: number, h: number): void {
    b.add(loft([
      { z: 0, y: 0, w, up: h * 0.75, down: 0.01, n: 2.2 }, { z: 0.1, y: -0.01, w: w * 0.8, up: h * 0.42, down: 0.01, n: 2.2 },
      { z: 0.19, y: -0.02, w: w * 0.4, up: h * 0.12, down: 0.01, n: 2.2 },
    ], 16, 2), { color: 0x0e1a26, rough: 0.08, metal: 0.6 }, trs(p));
  }

  /** Conjunto da direção, em coordenadas relativas ao pivô. */
  private front(b: MeshBuilder): void {
    const [, py, pz] = this.rig.steerPivot;
    const zA = this.rig.frontAxle[2] - pz;
    const yA = WHEEL_RADIUS - py;
    const at = (t: number): [number, number] => [yA + t * (0.09 - yA), zA + t * (-0.045 - zA)];
    for (const s of [1, -1]) {
      const x = s * 0.103;
      const [y0, z0] = at(0), [ym, zm] = at(0.46), [yt, zt] = at(1.04);
      b.bar([x, y0, z0], [x, ym + 0.02, zm], 0.0195, { color: 0xd5d8db, rough: 0.16, metal: 1 }, 0.0195, 12);
      b.bar([x, ym, zm], [x, yt, zt], 0.0275, GOLD, 0.0275, 12);
      b.box([0.045, 0.09, 0.05], ALLOY, [x, y0 + 0.02, z0 - 0.012], [-0.42, 0, 0], [0.8, 0.7]);
      // Pinça radial.
      b.box([0.034, 0.105, 0.05], this.v.fairing === 'round' ? this.body : { color: 0xc92a1a, rough: 0.35, metal: 0.4 }, [s * 0.088, y0 + 0.085, z0 - 0.105], [-0.7, 0, 0]);
      b.tube([[x, y0 + 0.13, z0 - 0.12], [x * 1.25, ym, zm - 0.06], [x * 0.8, yt - 0.04, zt - 0.02]], 0.005, RUBBER, 8, 5);
    }
    for (const t of [0.72, 1]) {
      const [y, z] = at(t);
      b.box([0.27, 0.035, 0.085], DARK, [0, y, z], [-0.42, 0, 0], [0.95, 0.9]);
    }
    // Guarda-lamas dianteiro.
    const f: V3[] = [];
    for (let i = 0; i <= 8; i++) { const a = -0.5 + (i / 8) * 1.75; f.push([0, yA + Math.cos(a) * 0.342, zA - Math.sin(a) * 0.342]); }
    for (let i = 0; i < f.length - 1; i++) b.beam(f[i]!, f[i + 1]!, 0.135 - Math.abs(i - 3) * 0.008, 0.008, i < 1 ? this.accent : this.body, 0.97);
    for (const s of [1, -1]) b.beam([s * 0.068, yA + 0.31, zA - 0.08], [s * 0.1, yA + 0.12, zA - 0.03], 0.008, 0.06, this.body, 0.5);

    const [gx, gy, gz] = this.rig.grip;
    for (const s of [1, -1]) {
      if (this.v.fairing === 'full') b.bar([s * 0.105, gy - 0.01, -0.03], [s * gx, gy, gz], 0.012, DARK);
      else b.tube([[0, gy - 0.015, -0.03], [s * 0.1, gy - 0.012, -0.03], [s * 0.19, gy + 0.01, -0.05], [s * gx * 0.8, gy + 0.004, gz + 0.02], [s * (gx + 0.02), gy, gz - 0.005]], 0.0125, DARK, 12, 8);
      const inX = gx - 0.055, outX = gx + 0.06;
      b.bar([s * inX, gy, gz + 0.002], [s * outX, gy - 0.002, gz - 0.008], 0.0185, RUBBER, 0.0185, 10);
      b.bar([s * outX, gy - 0.002, gz - 0.008], [s * (outX + 0.022), gy - 0.003, gz - 0.01], 0.016, this.accent, 0.013, 10);
      b.bar([s * (inX - 0.01), gy - 0.002, gz + 0.03], [s * (outX - 0.01), gy - 0.012, gz + 0.055], 0.0055, ALLOY);
      b.box([0.04, 0.035, 0.05], DARK, [s * (inX - 0.03), gy, gz + 0.015]);
      // Espelhos de extremidade.
      b.bar([s * (outX + 0.01), gy, gz], [s * (outX + 0.04), gy + 0.075, gz + 0.03], 0.005, DARK);
      b.box([0.085, 0.045, 0.014], CARBON, [s * (outX + 0.045), gy + 0.09, gz + 0.03], [0, 0, s * 0.18], [0.75, 1]);
      b.box([0.07, 0.034, 0.003], { color: 0xc8dbe6, rough: 0.03, metal: 1 }, [s * (outX + 0.045), gy + 0.09, gz + 0.022], [0, 0, s * 0.18], [0.75, 1]);
    }
    // Painel.
    b.box([0.15, 0.08, 0.02], DARK, [0, gy + 0.045, 0.045], [-0.75, 0, 0]);
    b.box([0.125, 0.058, 0.004], { color: 0x39d6e8, glow: 0.9, rough: 0.2 }, [0, gy + 0.053, 0.036], [-0.75, 0, 0]);
    if (this.v.fairing === 'mask') this.mask(b);
    else if (this.v.fairing === 'round') this.roundLamp(b);
  }

  /** Máscara angular com duas fendas de LED: a assinatura visual da Streetfighter. */
  private mask(b: MeshBuilder): void {
    b.add(loft([
      { z: 0.05, y: 0.02, w: 0.13, up: 0.12, down: 0.1, n: 2.5 },
      { z: 0.12, y: 0.01, w: 0.125, up: 0.09, down: 0.11, n: 2.4 },
      { z: 0.2, y: -0.02, w: 0.085, up: 0.05, down: 0.09, n: 2.3 },
      { z: 0.245, y: -0.055, w: 0.03, up: 0.02, down: 0.035, n: 2.2 },
    ], 18, 3), (c) => (Math.abs(c.x) < 0.02 && c.y > 0 ? this.accent : c.y < -0.06 ? CARBON : this.body));
    this.screen(b, [0, 0.1, 0.06], 0.1, 0.1);
    for (const s of [1, -1]) {
      b.box([0.09, 0.016, 0.014], { color: 0xeaf6ff, glow: 2.8 }, [s * 0.074, -0.006, 0.212], [0.3, s * 0.72, s * 0.34]);
      b.box([0.05, 0.03, 0.014], { color: 0xfff0d0, glow: 1.6 }, [s * 0.042, -0.06, 0.232], [0.2, s * 0.6, 0]);
      b.box([0.012, 0.055, 0.1], CARBON, [s * 0.128, -0.01, 0.1], [0, s * 0.12, 0], [1, 0.5]);
      b.box([0.045, 0.014, 0.018], { color: 0xff8a1c, glow: 0.7 }, [s * 0.16, -0.05, 0.06]);
    }
  }

  private roundLamp(b: MeshBuilder): void {
    b.add(loft([
      { z: 0.03, y: -0.01, w: 0.07, up: 0.07, down: 0.07, n: 2 }, { z: 0.09, y: -0.01, w: 0.105, up: 0.105, down: 0.105, n: 2 },
      { z: 0.16, y: -0.01, w: 0.108, up: 0.108, down: 0.108, n: 2 },
    ], 20, 3), DARK);
    b.add(new TorusGeometry(0.103, 0.011, 6, 24), ALLOY, trs([0, -0.01, 0.163]));
    b.add(new CylinderGeometry(0.096, 0.096, 0.01, 22), { color: 0xfff2d8, glow: 1.5, rough: 0.2 }, trs([0, -0.01, 0.16], [Math.PI / 2, 0, 0]));
    b.box([0.2, 0.012, 0.014], { color: 0xffffff, glow: 3 }, [0, -0.01, 0.17]);
    // Pala curta.
    b.box([0.2, 0.09, 0.02], this.body, [0, 0.125, 0.11], [-0.5, 0, 0], [0.7, 1]);
  }

  private swingarm(b: MeshBuilder): void {
    // Coordenadas relativas ao pivô do braço oscilante.
    const [, py, pz] = this.rig.swingPivot;
    const ay = WHEEL_RADIUS - py, az = this.rig.rearAxle[2] - pz;
    const x = this.v.rearTyre + 0.045;
    for (const s of [1, -1]) {
      b.beam([s * 0.1, 0, 0], [s * x, ay * 0.35, az * 0.45], 0.032, 0.085, ALLOY, 0.9);
      b.beam([s * x, ay * 0.35, az * 0.45], [s * x, ay, az - 0.05], 0.03, 0.075, ALLOY, 0.65);
      b.beam([s * x, 0.055, az * 0.32], [s * x, ay + 0.02, az * 0.9], 0.02, 0.028, ALLOY);
      b.add(new CylinderGeometry(0.03, 0.03, 0.02, 12), STEEL, trs([s * (x + 0.02), ay, az], [0, 0, Math.PI / 2]));
    }
    b.bar([-0.12, 0, 0], [0.12, 0, 0], 0.036, ALLOY, 0.036, 12);
    // Corrente.
    const cx = this.v.rearTyre * 0.82 + 0.034;
    b.beam([cx, 0.03, 0.02], [cx, ay + 0.1, az], 0.012, 0.014, { color: 0x4b4538, rough: 0.5, metal: 0.8 });
    b.beam([cx, -0.045, 0.02], [cx, ay - 0.1, az], 0.012, 0.014, { color: 0x4b4538, rough: 0.5, metal: 0.8 });
    b.beam([cx, 0.055, -0.02], [cx, ay + 0.125, az * 0.9], 0.03, 0.008, CARBON);
    // Guarda-lamas traseiro.
    let prev: V3 | null = null;
    for (let i = 0; i <= 6; i++) {
      const a = 1.35 - (i / 6) * 1.5;
      const p: V3 = [0, ay + Math.cos(a) * 0.35, az + Math.sin(a) * 0.35];
      if (prev) b.beam(prev, p, this.v.rearTyre * 2 + 0.02, 0.008, CARBON);
      prev = p;
    }
    b.box([0.035, 0.07, 0.05], { color: 0xc92a1a, rough: 0.4, metal: 0.4 }, [-x + 0.028, ay + 0.02, az + 0.12]);
  }
}
