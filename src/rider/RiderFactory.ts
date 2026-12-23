import { BufferGeometry, CylinderGeometry, Group, Mesh, SphereGeometry, type Material } from 'three';
import type { PaintScheme } from '../config/paint';
import { MeshBuilder, limb, loft, trs, type Surf } from '../render/MeshBuilder';

export const BODY = {
  hipHalf: 0.085, shoulderHalf: 0.185, torso: 0.46, neck: 0.075,
  upperArm: 0.285, foreArm: 0.27, thigh: 0.42, shin: 0.42,
} as const;

export interface RiderRig {
  root: Group; torso: Group; head: Group;
  upperL: Group; upperR: Group; foreL: Group; foreR: Group; handL: Group; handR: Group;
  thighL: Group; thighR: Group; shinL: Group; shinR: Group; bootL: Group; bootR: Group;
  dispose(): void;
}

/** Personagem articulada: cada membro é um grupo com pivô na articulação e malha ao longo de +Y. */
export function createRider(paint: PaintScheme, material: Material): RiderRig {
  const suit: Surf = { color: paint.suit, rough: 0.58 };
  const stripe: Surf = { color: paint.body, rough: 0.45 };
  const light: Surf = { color: paint.accent, rough: 0.5 };
  const armor: Surf = { color: 0x111317, rough: 0.35, metal: 0.3 };
  const geos: BufferGeometry[] = [];
  const part = (parent: Group, x: number, y: number, z: number, build: (b: MeshBuilder) => void): Group => {
    const g = new Group();
    g.position.set(x, y, z);
    const b = new MeshBuilder();
    build(b);
    const geo = b.build();
    geos.push(geo);
    const m = new Mesh(geo, material);
    m.castShadow = true;
    g.add(m);
    parent.add(g);
    return g;
  };

  const root = new Group();
  // Bacia + tronco. No referencial do limb: "up" aponta para -z (costas) e "down" para +z (peito).
  const torso = part(root, 0, 0, 0, (b) => {
    b.add(limb([
      { z: -0.075, y: 0, w: 0.1, up: 0.085, down: 0.07, n: 2.6 },
      { z: 0.0, y: 0, w: 0.155, up: 0.125, down: 0.1, n: 2.6 },
      { z: 0.12, y: 0, w: 0.138, up: 0.1, down: 0.1, n: 2.5 },
      { z: 0.27, y: 0, w: 0.172, up: 0.125, down: 0.125, n: 2.6 },
      { z: 0.4, y: 0, w: 0.19, up: 0.125, down: 0.105, n: 2.7 },
      { z: 0.47, y: 0, w: 0.12, up: 0.08, down: 0.07, n: 2.4 },
      { z: 0.5, y: 0, w: 0.06, up: 0.055, down: 0.05, n: 2 },
    ], 18, 3), (c) => {
      const chev = c.y - Math.abs(c.x) * 0.9;
      if (c.z > 0 && chev > 0.2 && chev < 0.255) return light;
      if (Math.abs(c.x) > 0.115 && c.y > 0.02) return stripe;
      if (c.z < 0 && chev > 0.1 && chev < 0.17) return stripe;
      return suit;
    });
    // Bossa aerodinâmica e proteção dorsal.
    b.add(limb([
      { z: 0.2, y: 0.11, w: 0.03, up: 0.02, down: 0.03 }, { z: 0.3, y: 0.125, w: 0.062, up: 0.05, down: 0.04 },
      { z: 0.42, y: 0.115, w: 0.066, up: 0.065, down: 0.05 }, { z: 0.5, y: 0.09, w: 0.035, up: 0.03, down: 0.03 },
    ], 12, 3), stripe);
    for (let i = 0; i < 4; i++) b.box([0.07 - i * 0.004, 0.03, 0.014], armor, [0, 0.02 + i * 0.042, -0.108 + Math.abs(i - 1.5) * 0.003]);
    b.both(new SphereGeometry(0.075, 12, 8), light, trs([0.178, 0.405, 0], [0, 0, -0.5], [0.95, 0.72, 1]));
    b.add(new CylinderGeometry(0.148, 0.15, 0.028, 18), armor, trs([0, 0.045, 0], [0, 0, 0], [1, 1, 0.78]));
  });

  const head = part(torso, 0, BODY.torso + BODY.neck * 0.5, 0, (b) => {
    const hel: Surf = { color: paint.helmet, rough: 0.18, metal: 0.12 };
    const acc: Surf = { color: paint.body, rough: 0.2, metal: 0.12 };
    const visor: Surf = { color: 0x10151f, rough: 0.05, metal: 0.85 };
    b.add(new CylinderGeometry(0.052, 0.062, 0.09, 12), armor, trs([0, -0.01, 0]));
    // Casco: loft ao longo de z (de trás para a frente).
    b.add(loft([
      { z: -0.142, y: 0.128, w: 0.035, up: 0.03, down: 0.035, n: 2 },
      { z: -0.125, y: 0.13, w: 0.08, up: 0.075, down: 0.075, n: 2.1 },
      { z: -0.07, y: 0.13, w: 0.118, up: 0.118, down: 0.11, n: 2.2 },
      { z: 0.0, y: 0.125, w: 0.126, up: 0.133, down: 0.12, n: 2.3 },
      { z: 0.07, y: 0.115, w: 0.116, up: 0.122, down: 0.115, n: 2.3 },
      { z: 0.125, y: 0.095, w: 0.086, up: 0.09, down: 0.095, n: 2.4 },
      { z: 0.162, y: 0.06, w: 0.045, up: 0.045, down: 0.05, n: 2.3 },
    ], 26, 4), (c) => {
      if (c.z > 0.035 && c.y > 0.09 && c.y < 0.182 && c.z > 0.035 + Math.abs(c.x) * 0.1) return visor;
      if (Math.abs(c.x) < 0.028 && c.y > 0.15) return acc;
      if (c.y < 0.045 + c.z * 0.1) return armor;
      if (Math.abs(c.x) > 0.07 && Math.abs(c.y - 0.1 + c.z * 0.5) < 0.02 && c.z < 0.04) return acc;
      return hel;
    });
    b.box([0.055, 0.012, 0.02], armor, [0, 0.055, 0.166], [0.4, 0, 0]);
    // Aileron e entradas de ar.
    b.box([0.12, 0.014, 0.06], acc, [0, 0.222, -0.115], [0.55, 0, 0], [0.8, 0.8]);
    b.both(new CylinderGeometry(0.018, 0.02, 0.012, 10), armor, trs([0.122, 0.14, 0.03], [0, 0, Math.PI / 2]));
  });

  const arm = (s: 1 | -1): [Group, Group, Group] => {
    const upper = part(torso, s * BODY.shoulderHalf, 0.4, 0, (b) => {
      b.add(limb([
        { z: -0.02, y: 0, w: 0.045, up: 0.05, down: 0.05 }, { z: 0.05, y: 0, w: 0.062, up: 0.062, down: 0.06 },
        { z: 0.17, y: 0, w: 0.052, up: 0.055, down: 0.052 }, { z: BODY.upperArm + 0.01, y: 0, w: 0.042, up: 0.045, down: 0.045 },
      ]), (c) => (c.x * s > 0.022 ? stripe : suit));
      b.box([0.055, 0.075, 0.03], armor, [0, BODY.upperArm - 0.005, -0.046], [0, 0, 0], [0.8, 0.8]);
    });
    const fore = part(upper, 0, BODY.upperArm, 0, (b) => {
      b.add(limb([
        { z: -0.015, y: 0, w: 0.043, up: 0.045, down: 0.045 }, { z: 0.07, y: 0, w: 0.05, up: 0.05, down: 0.048 },
        { z: 0.2, y: 0, w: 0.036, up: 0.036, down: 0.036 }, { z: 0.215, y: 0, w: 0.046, up: 0.046, down: 0.044, n: 3 },
        { z: BODY.foreArm, y: 0, w: 0.038, up: 0.032, down: 0.032, n: 3 },
      ]), (c) => (c.y > 0.19 ? light : c.x * s > 0.02 ? stripe : suit));
    });
    const hand = part(fore, 0, BODY.foreArm, 0, (b) => {
      // Mão fechada em torno do punho (eixo x), com dedos e proteção de nós.
      b.box([0.082, 0.05, 0.036], armor, [0, 0.022, -0.012]);
      for (let i = 0; i < 4; i++) {
        const x = (i - 1.5) * 0.0205;
        b.box([0.018, 0.045, 0.02], { ...suit, color: 0x1a1c21 }, [x, 0.055, 0.004], [0.7, 0, 0]);
        b.box([0.018, 0.02, 0.036], { ...suit, color: 0x1a1c21 }, [x, 0.052, 0.032], [0.2, 0, 0]);
      }
      b.box([0.074, 0.022, 0.016], light, [0, 0.036, -0.033]);
      b.box([0.02, 0.045, 0.02], armor, [-s * 0.045, 0.02, 0.018], [0.5, 0, s * 0.4]);
    });
    return [upper, fore, hand];
  };
  const leg = (s: 1 | -1): [Group, Group, Group] => {
    const thigh = part(root, s * BODY.hipHalf, 0, 0, (b) => {
      b.add(limb([
        { z: -0.03, y: 0, w: 0.07, up: 0.085, down: 0.07 }, { z: 0.08, y: 0, w: 0.082, up: 0.088, down: 0.085 },
        { z: 0.28, y: 0, w: 0.066, up: 0.068, down: 0.072 }, { z: BODY.thigh + 0.02, y: 0, w: 0.052, up: 0.054, down: 0.056 },
      ], 12), (c) => (c.x * s > 0.035 && c.y > 0.05 ? stripe : suit));
    });
    const shin = part(thigh, 0, BODY.thigh, 0, (b) => {
      b.add(limb([
        { z: -0.02, y: 0, w: 0.052, up: 0.052, down: 0.056 }, { z: 0.08, y: 0.012, w: 0.056, up: 0.062, down: 0.052 },
        { z: 0.24, y: 0.004, w: 0.045, up: 0.046, down: 0.042 }, { z: 0.26, y: 0.002, w: 0.056, up: 0.056, down: 0.05, n: 2.8 },
        { z: BODY.shin, y: 0, w: 0.045, up: 0.05, down: 0.045, n: 2.8 },
      ], 12), (c) => (c.y > 0.245 ? armor : c.z > 0.03 && c.y < 0.1 ? light : suit));
      // Joelheira e slider.
      b.box([0.075, 0.12, 0.028], armor, [0, 0.0, 0.056], [0.06, 0, 0], [0.75, 0.8]);
      b.box([0.02, 0.06, 0.055], light, [s * 0.056, 0.0, 0.022], [0, 0, 0], [0.8, 0.8]);
    });
    const boot = part(shin, 0, BODY.shin, 0, (b) => {
      // A sola aponta para +Y local; o pé estende-se para +Z.
      b.add(loft([
        { z: -0.075, y: 0.02, w: 0.03, up: 0.03, down: 0.045, n: 2.8 }, { z: -0.04, y: 0.015, w: 0.042, up: 0.042, down: 0.06, n: 2.8 },
        { z: 0.05, y: 0.025, w: 0.044, up: 0.034, down: 0.04, n: 2.8 }, { z: 0.14, y: 0.035, w: 0.044, up: 0.024, down: 0.026, n: 2.8 },
        { z: 0.19, y: 0.04, w: 0.024, up: 0.014, down: 0.016, n: 2.4 },
      ], 14, 2), (c) => (c.y > 0.048 ? { color: 0x0b0b0d, rough: 0.95 } : c.z > 0.12 ? light : armor));
      b.box([0.012, 0.03, 0.1], stripe, [s * 0.043, 0.01, 0.0]);
    });
    return [thigh, shin, boot];
  };
  const [upperL, foreL, handL] = arm(1);
  const [upperR, foreR, handR] = arm(-1);
  const [thighL, shinL, bootL] = leg(1);
  const [thighR, shinR, bootR] = leg(-1);
  return {
    root, torso, head, upperL, upperR, foreL, foreR, handL, handR, thighL, thighR, shinL, shinR, bootL, bootR,
    dispose: () => geos.forEach((g) => g.dispose()),
  };
}
