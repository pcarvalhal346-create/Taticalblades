import {
  CanvasTexture, Color, CylinderGeometry, Group, InstancedMesh, Matrix4, MeshBasicMaterial, OctahedronGeometry, PlaneGeometry, Quaternion,
  TorusGeometry, Vector3, type Camera, type Material,
} from 'three';
import { clamp01 } from '../core/math';
import { MeshBuilder, trs } from '../render/MeshBuilder';
import type { Simulation } from '../race/Simulation';

/** Power-ups, sombras de contacto e barras de resistência dos rivais, tudo instanciado. */
export class RaceMarkers {
  readonly group = new Group();
  private readonly nitro: InstancedMesh; private readonly shield: InstancedMesh;
  private readonly blobs: InstancedMesh;
  private readonly barBg: InstancedMesh; private readonly barFg: InstancedMesh;
  private readonly m = new Matrix4(); private readonly q = new Quaternion(); private readonly p = new Vector3(); private readonly s = new Vector3();
  private readonly up = new Vector3(0, 1, 0); private readonly right = new Vector3(); private readonly col = new Color();
  private readonly spots: Vector3[];

  constructor(private readonly sim: Simulation, surface: Material) {
    const defs = sim.track.def.pickups;
    this.spots = defs.map((d) => { const v = sim.track.worldAt(d.path, d.s, d.d, new Vector3()); v.y += 1.0; return v; });
    const n = new MeshBuilder();
    n.add(new CylinderGeometry(0.26, 0.26, 0.72, 6), { color: 0x35e0ff, glow: 1.5, flat: true });
    for (const y of [0.42, -0.42]) n.add(new CylinderGeometry(0.33, 0.33, 0.12, 6), { color: 0xf7f1e3, metal: 0.5, rough: 0.3, flat: true }, trs([0, y, 0]));
    n.add(new TorusGeometry(0.72, 0.045, 6, 24), { color: 0x35e0ff, glow: 1.8 });
    const s = new MeshBuilder();
    s.add(new OctahedronGeometry(0.42, 0), { color: 0xffc21a, glow: 1.1, flat: true }, trs([0, 0, 0], [0, 0, 0], [1, 1.25, 0.6]));
    s.add(new TorusGeometry(0.72, 0.07, 4, 6), { color: 0xf0432a, glow: 0.9, flat: true });
    this.nitro = new InstancedMesh(n.build(), surface, defs.length);
    this.shield = new InstancedMesh(s.build(), surface, defs.length);
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    gr.addColorStop(0, 'rgba(0,0,0,0.75)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.4)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const R = sim.racers.length;
    this.blobs = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new MeshBasicMaterial({ map: new CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), R);
    const flat = (): MeshBasicMaterial => new MeshBasicMaterial({ transparent: true, depthTest: true, fog: false });
    this.barBg = new InstancedMesh(new PlaneGeometry(1, 1), flat(), R);
    this.barFg = new InstancedMesh(new PlaneGeometry(1, 1).translate(0.5, 0, 0), flat(), R);
    this.barFg.renderOrder = 2; this.barBg.renderOrder = 1;
    for (const im of [this.nitro, this.shield, this.blobs, this.barBg, this.barFg]) { im.frustumCulled = false; this.group.add(im); }
    for (let i = 0; i < R; i++) { this.barBg.setColorAt(i, this.col.set(0x14161c)); this.barFg.setColorAt(i, this.col.set(0xffffff)); }
  }

  update(camera: Camera, time: number, showBars: boolean): void {
    const { sim, m, q, p, s } = this;
    const defs = sim.track.def.pickups;
    q.setFromAxisAngle(this.up, time * 2.2);
    let a = 0, b = 0;
    defs.forEach((d, i) => {
      if (sim.pickups.timers[i]! > 0) return;
      p.copy(this.spots[i]!); p.y += Math.sin(time * 3 + i) * 0.12;
      m.compose(p, q, s.setScalar(1.15));
      if (d.kind === 'nitro') this.nitro.setMatrixAt(a++, m); else this.shield.setMatrixAt(b++, m);
    });
    this.nitro.count = a; this.shield.count = b;
    this.nitro.instanceMatrix.needsUpdate = this.shield.instanceMatrix.needsUpdate = true;

    let bars = 0;
    this.right.setFromMatrixColumn(camera.matrixWorld, 0);
    sim.racers.forEach((r, i) => {
      const g = sim.track.groundY(r.loc.path, r.loc.s, r.loc.d);
      const k = Math.max(0.25, 1 - (r.y - g) * 0.12);
      q.setFromAxisAngle(this.up, r.yaw);
      this.blobs.setMatrixAt(i, m.compose(p.set(r.x, g + 0.05, r.z), q, s.set(1.1 * k, 1, 2.7 * k)));
      const d2 = camera.position.distanceToSquared(p);
      if (r.isPlayer || !showBars || r.crashed || d2 > 45 * 45) return;
      const w = 1.1;
      p.set(r.x, r.y + 2.05, r.z);
      this.barBg.setMatrixAt(bars, m.compose(p, camera.quaternion, s.set(w + 0.08, 0.15, 1)));
      p.addScaledVector(this.right, -w / 2);
      const h = clamp01(r.health / r.stats.health);
      this.barFg.setMatrixAt(bars, m.compose(p, camera.quaternion, s.set(Math.max(0.001, w * h), 0.08, 1)));
      this.barFg.setColorAt(bars, this.col.set(r.phase === 'block' ? 0x6ad4ff : h > 0.5 ? 0xf7f1e3 : h > 0.25 ? 0xffc21a : 0xf0432a));
      bars++;
    });
    this.blobs.instanceMatrix.needsUpdate = true;
    this.barBg.count = this.barFg.count = bars;
    this.barBg.instanceMatrix.needsUpdate = this.barFg.instanceMatrix.needsUpdate = true;
    if (this.barFg.instanceColor) this.barFg.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    for (const im of [this.nitro, this.shield, this.blobs, this.barBg, this.barFg]) { im.geometry.dispose(); im.dispose(); }
    this.group.removeFromParent();
  }
}
