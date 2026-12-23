import {
  CircleGeometry, Color, CylinderGeometry, DirectionalLight, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, PointLight, RingGeometry,
  Scene, type MeshStandardMaterial as Std, type Texture,
} from 'three';
import type { PaintScheme } from '../config/paint';
import { clamp, damp } from '../core/math';
import { MeshBuilder, trs } from '../render/MeshBuilder';
import { tileTexture } from '../render/textures';
import { BikeView } from '../vehicle/BikeView';
import { Racer } from '../vehicle/Racer';
import { NO_UPGRADES, statsFromUpgrades } from '../vehicle/stats';

/** Garagem 3D: plataforma giratória com rotação e zoom por arrasto, roda do rato ou pinça. */
export class GarageSystem {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, 0.1, 60);
  private bike: BikeView | null = null;
  private readonly racer = new Racer(0, 'garagem', true, statsFromUpgrades(NO_UPGRADES));
  private readonly table = new Group();
  private yaw = -0.7; private pitch = 0.16; private dist = 5; private wantDist = 5;
  private spin = 0.25; private idle = 0;
  private paintKey = '';
  /** Deslocamento horizontal do enquadramento para deixar espaço aos painéis. */
  offset = 0; offsetY = 0;

  constructor(private readonly surface: Std, env: Texture) {
    const s = this.scene;
    s.background = new Color(0x1a3f7e);
    s.environment = env; s.environmentIntensity = 0.75;
    const map = tileTexture(); map.repeat.set(10, 3);
    const wall = new Mesh(new CylinderGeometry(9, 9, 6, 48, 1, true).scale(-1, 1, 1), new MeshStandardMaterial({ map, roughness: 0.35, color: 0x8fa3cc }));
    wall.position.y = 2.4;
    const floor = new Mesh(new CircleGeometry(9, 48).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: 0x39404f, roughness: 0.32, metalness: 0.25 }));
    floor.receiveShadow = true;
    const disc = new Mesh(new CylinderGeometry(1.65, 1.75, 0.14, 48), new MeshStandardMaterial({ color: 0xe9e2d2, roughness: 0.4 }));
    disc.position.y = 0.07; disc.receiveShadow = true;
    const ring = new Mesh(new RingGeometry(1.66, 1.74, 64).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: 0xffc21a, emissive: 0xffc21a, emissiveIntensity: 0.9 }));
    ring.position.y = 0.143;
    const b = new MeshBuilder();
    // Bancada, ferramentas e pneus empilhados.
    b.box([3.4, 0.12, 0.9], { color: 0xb98a56, rough: 0.7 }, [-4.6, 1, -4.4], [0, 0.8, 0]);
    b.box([3.1, 0.95, 0.7], { color: 0xf0432a, rough: 0.4, metal: 0.3 }, [-4.6, 0.47, -4.4], [0, 0.8, 0]);
    for (let i = 0; i < 4; i++) b.add(new CylinderGeometry(0.42, 0.42, 0.2, 20), { color: 0x17171a, rough: 0.9 }, trs([4.6 + (i % 2) * 0.05, 0.1 + i * 0.21, -4]));
    this.table.add(disc, ring);
    s.add(wall, floor, this.table, new Mesh(b.build(), surface));
    const key = new DirectionalLight(0xfff0d8, 3); key.position.set(3, 6, 4); key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = key.shadow.camera.bottom = -3; key.shadow.camera.right = key.shadow.camera.top = 3; key.shadow.normalBias = 0.02;
    const rim = new DirectionalLight(0x6fb4ff, 2.2); rim.position.set(-4, 3, -4);
    const warm = new PointLight(0xff8a4a, 14, 12); warm.position.set(-3, 2.4, 3);
    s.add(key, rim, warm);
  }

  setPaint(paint: PaintScheme): void {
    const k = JSON.stringify(paint);
    if (k === this.paintKey) return;
    this.paintKey = k;
    this.bike?.dispose();
    this.bike = new BikeView('streetfighter', { ...paint }, this.surface);
    this.bike.root.position.y = 0.14;
    this.table.add(this.bike.root);
  }

  drag(dx: number, dy: number): void { this.yaw -= dx * 0.008; this.pitch = clamp(this.pitch + dy * 0.005, -0.02, 0.9); this.idle = 0; this.spin = 0; }
  zoom(f: number): void { this.wantDist = clamp(this.wantDist * f, 2.8, 7); this.idle = 0; }

  update(dt: number, aspect: number): void {
    this.idle += dt;
    if (this.idle > 3) this.spin = damp(this.spin, 0.25, 1, dt);
    this.yaw += this.spin * dt;
    this.dist = damp(this.dist, this.wantDist * (aspect < 1 ? 1.85 : 1), 8, dt);
    this.racer.y = 0.14;
    this.bike?.update(this.racer, dt, null);
    const c = this.camera, cp = Math.cos(this.pitch);
    c.position.set(Math.sin(this.yaw) * cp * this.dist, 0.95 + Math.sin(this.pitch) * this.dist, Math.cos(this.yaw) * cp * this.dist);
    c.lookAt(0, 0.92, 0);
    c.aspect = aspect;
    c.setViewOffset(1000, 1000, this.offset * 1000, this.offsetY * 1000, 1000, 1000);
    c.updateProjectionMatrix();
  }
}
