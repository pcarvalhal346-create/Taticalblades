import { Color, CylinderGeometry, Group, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Material } from 'three';
import { MeshBuilder, loft, trs, type Surf } from '../render/MeshBuilder';
import type { Track } from '../track/TrackGenerator';
import { makeFrame } from '../track/TrackPath';
import type { TrafficKind, TrafficSystem } from '../traffic/TrafficSystem';

const PAINT: Surf = { color: 0xffffff, rough: 0.32, metal: 0.25, mask: 1 };
const GLASS: Surf = { color: 0x14202c, rough: 0.08, metal: 0.7 };
const TRIM: Surf = { color: 0x1b1d22, rough: 0.7 };

function wheels(b: MeshBuilder, zs: number[], x: number, r: number): void {
  for (const z of zs) {
    b.both(new CylinderGeometry(r, r, 0.26, 16), TRIM, trs([x, r, z], [0, 0, Math.PI / 2]));
    b.both(new CylinderGeometry(r * 0.6, r * 0.66, 0.28, 10), { color: 0xb9bec4, metal: 0.8, rough: 0.35, flat: true }, trs([x + 0.01, r, z], [0, 0, Math.PI / 2]));
  }
}
function lights(b: MeshBuilder, w: number, y: number, front: number, rear: number): void {
  for (const s of [1, -1]) {
    b.box([0.34, 0.14, 0.08], { color: 0xfff1d0, glow: 1.4 }, [s * w, y, front]);
    b.box([0.3, 0.14, 0.08], { color: 0xff2a1a, glow: 0.9 }, [s * w, y + 0.06, -rear]);
  }
}
const BUILD: Record<TrafficKind, () => BufferGeometry> = {
  car: () => {
    const b = new MeshBuilder();
    b.add(loft([
      { z: -2.12, y: 0.62, w: 0.78, up: 0.22, down: 0.24, n: 5 }, { z: -1.9, y: 0.64, w: 0.88, up: 0.32, down: 0.34, n: 5 },
      { z: 0.6, y: 0.62, w: 0.92, up: 0.32, down: 0.34, n: 5 }, { z: 1.7, y: 0.58, w: 0.88, up: 0.26, down: 0.3, n: 5 }, { z: 2.12, y: 0.52, w: 0.76, up: 0.14, down: 0.2, n: 4 },
    ], 20, 3), (c) => (c.y < 0.38 ? TRIM : PAINT));
    b.add(loft([
      { z: -1.75, y: 0.95, w: 0.7, up: 0.12, down: 0.1, n: 4 }, { z: -1.1, y: 0.95, w: 0.76, up: 0.46, down: 0.1, n: 4 },
      { z: -0.1, y: 0.95, w: 0.76, up: 0.5, down: 0.1, n: 4 }, { z: 0.95, y: 0.92, w: 0.72, up: 0.04, down: 0.1, n: 4 },
    ], 20, 3), (c) => (c.y > 1.37 && c.z > -1.4 && c.z < 0.35 ? PAINT : Math.abs(c.z + 0.35) < 0.05 && Math.abs(c.x) > 0.5 ? PAINT : GLASS));
    wheels(b, [-1.3, 1.32], 0.8, 0.33); lights(b, 0.62, 0.62, 2.03, 2.1);
    b.box([0.5, 0.12, 0.02], { color: 0xf4f1e6 }, [0, 0.5, -2.14]);
    b.both(new CylinderGeometry(0.09, 0.09, 0.12, 8), PAINT, trs([0.95, 0.98, 0.55], [Math.PI / 2, 0, 0]));
    return b.build();
  },
  van: () => {
    const b = new MeshBuilder();
    b.add(loft([
      { z: -2.66, y: 1.25, w: 0.96, up: 0.95, down: 0.85, n: 8 }, { z: 0.8, y: 1.25, w: 1.0, up: 0.98, down: 0.88, n: 8 },
      { z: 1.5, y: 1.05, w: 0.98, up: 0.75, down: 0.68, n: 7 }, { z: 2.2, y: 0.78, w: 0.94, up: 0.36, down: 0.4, n: 6 }, { z: 2.66, y: 0.68, w: 0.84, up: 0.2, down: 0.26, n: 5 },
    ], 24, 3), (c) => {
      if (c.y < 0.46) return TRIM;
      if (c.y > 1.32 && c.y < 1.98 && c.z > 0.15 && c.z < 1.75 && (Math.abs(c.x) > 0.8 ? c.z < 1.35 : c.z > 1.1)) return GLASS;
      if (Math.abs(c.x) > 0.8 && c.y > 0.9 && c.y < 1.08) return { ...PAINT, color: 0x2a3140, mask: 0 };
      return PAINT;
    });
    b.box([1.3, 0.55, 0.04], GLASS, [0, 1.6, -2.66]);
    wheels(b, [-1.7, 1.6], 0.9, 0.36); lights(b, 0.7, 0.8, 2.55, 2.64);
    // Porta-bagagens com pranchas.
    b.box([0.42, 0.07, 2.7], { color: 0xffc21a, rough: 0.35 }, [0.35, 2.34, -0.7]); b.box([0.42, 0.07, 2.5], { color: 0x35c8d8, rough: 0.35 }, [-0.3, 2.34, -0.8]);
    for (const z of [-1.7, 0.2]) b.box([1.5, 0.06, 0.08], TRIM, [0, 2.27, z]);
    return b.build();
  },
  truck: () => {
    const b = new MeshBuilder();
    b.box([2.4, 2.5, 6.3], { color: 0xf3eee0, rough: 0.6 }, [0, 2.15, -1.4]);
    b.box([2.44, 0.7, 6.34], { ...PAINT }, [0, 1.6, -1.4]);
    b.box([2.46, 0.12, 6.36], { color: 0xffc21a, rough: 0.5 }, [0, 2.05, -1.4]);
    b.box([2.3, 2.2, 0.06], { color: 0xd8d2c2, rough: 0.7 }, [0, 2.1, -4.58]); b.box([0.05, 2.2, 0.08], TRIM, [0, 2.1, -4.6]);
    b.add(loft([
      { z: 1.95, y: 1.65, w: 1.16, up: 1.2, down: 1.05, n: 9 }, { z: 3.3, y: 1.6, w: 1.16, up: 1.2, down: 1.02, n: 8 },
      { z: 4.2, y: 1.45, w: 1.12, up: 0.75, down: 0.9, n: 7 }, { z: 4.55, y: 1.0, w: 1.04, up: 0.45, down: 0.45, n: 6 },
    ], 24, 3), (c) => (c.y > 1.62 && c.y < 2.45 && (Math.abs(c.x) < 0.98 ? c.z > 3.4 : c.z > 2.5 && c.z < 3.7) ? GLASS : c.y < 0.75 ? TRIM : PAINT));
    b.box([2.1, 0.35, 8.6], TRIM, [0, 0.7, -0.2]);
    wheels(b, [-3.4, -2.3, 3.1], 1.02, 0.48); lights(b, 0.85, 0.95, 4.5, 4.58);
    for (let i = 0; i < 5; i++) b.box([0.12, 0.08, 0.1], { color: 0xffa02a, glow: 1.2 }, [-0.8 + i * 0.4, 2.86, 3.3]);
    return b.build();
  },
};

export class TrafficView {
  readonly group = new Group();
  private readonly meshes = new Map<TrafficKind, InstancedMesh>();
  private readonly f = makeFrame();
  private readonly m = new Matrix4(); private readonly q = new Quaternion(); private readonly p = new Vector3(); private readonly one = new Vector3(1, 1, 1);
  private readonly X = new Vector3(); private readonly Y = new Vector3(); private readonly Z = new Vector3();

  constructor(private readonly track: Track, private readonly traffic: TrafficSystem, material: Material) {
    const col = new Color();
    for (const kind of ['car', 'van', 'truck'] as const) {
      const list = traffic.vehicles.filter((v) => v.kind === kind);
      if (!list.length) continue;
      const im = new InstancedMesh(BUILD[kind](), material, list.length);
      list.forEach((v, i) => im.setColorAt(i, col.set(v.color)));
      im.castShadow = true; im.frustumCulled = false;
      this.meshes.set(kind, im);
      this.group.add(im);
    }
  }

  update(lead: number): void {
    const n = { car: 0, van: 0, truck: 0 };
    for (const v of this.traffic.vehicles) {
      const f = this.track.main.frameAt(v.s + v.speed * v.dir * lead, this.f);
      this.p.set(f.x + f.rx * v.d, f.y - v.d * f.bank, f.z + f.rz * v.d);
      // Base ortonormada com inclinação longitudinal e transversal da estrada.
      this.Z.set(f.tx * v.dir, f.ty * v.dir, f.tz * v.dir);
      this.X.set(-f.rx * v.dir, f.bank * v.dir, -f.rz * v.dir);
      this.Y.crossVectors(this.Z, this.X).normalize();
      this.X.crossVectors(this.Y, this.Z);
      this.q.setFromRotationMatrix(this.m.makeBasis(this.X, this.Y, this.Z));
      this.meshes.get(v.kind)!.setMatrixAt(n[v.kind]++, this.m.compose(this.p, this.q, this.one));
    }
    for (const im of this.meshes.values()) im.instanceMatrix.needsUpdate = true;
  }

  dispose(): void { for (const m of this.meshes.values()) { m.geometry.dispose(); m.dispose(); } this.group.removeFromParent(); }
}
