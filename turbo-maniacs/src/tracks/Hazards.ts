import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  RingGeometry,
  Vector3,
} from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { AssetLibrary } from '../assets/AssetLibrary';
import type { ParticleSystem } from '../effects/Particles';
import { GROUP_GROUND, GROUP_HAZARD, type PhysicsWorld } from '../physics/PhysicsWorld';
import { planksTexture } from '../rendering/textures';
import type { KartPhysics } from '../vehicles/KartPhysics';
import { createRng, mod } from '../utils/math';
import type { TrackLayout } from './TrackLayout';
import type { HazardDef, HazardKind } from './types';

/** Things the race session reacts to (sound, camera shake). */
export interface HazardEvent {
  type: 'stomp' | 'erupt' | 'impact' | 'bounce' | 'crumble' | 'hit';
  x: number;
  y: number;
  z: number;
  strength: number;
}

/** Circle used by the AI to steer around moving obstacles. */
export interface Obstacle {
  x: number;
  z: number;
  r: number;
  /** Track arc length of the obstacle (for quick look-ahead filtering). */
  s: number;
  active: boolean;
}

const v = new Vector3();
const KART_R = 0.75;

interface Hazard {
  readonly def: HazardDef;
  readonly obstacles: Obstacle[];
  update(t: number, dt: number): void;
  /** Proximity interaction with one kart. */
  interact(k: KartPhysics, events: HazardEvent[]): void;
  dispose(): void;
}

/**
 * Track hazards. Moving obstacles are kinematic: their pose is a pure function
 * of race time (deterministic, identical for every kart), and karts interact
 * with them through proximity spheres. Static bumpers also have a Rapier
 * collider so nothing can drive through them; the crumbling bridge toggles
 * real ground colliders.
 */
export class Hazards {
  readonly group = new Group();
  readonly events: HazardEvent[] = [];
  private readonly list: Hazard[] = [];
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    private readonly layout: TrackLayout,
    private readonly physics: PhysicsWorld,
    private readonly assets: AssetLibrary,
    private readonly particles: ParticleSystem,
  ) {
    for (const def of layout.def.hazards) {
      const h = this.create(def);
      if (h) this.list.push(h);
    }
  }

  get obstacles(): Obstacle[] {
    const out: Obstacle[] = [];
    for (const h of this.list) for (const o of h.obstacles) if (o.active) out.push(o);
    return out;
  }

  /** Fixed-step update: advance every hazard to race time t. */
  update(t: number, dt: number): void {
    for (const h of this.list) h.update(t, dt);
  }

  /** Apply hazard effects to a kart (ghost mode passes through everything but the bridge). */
  interact(k: KartPhysics): void {
    if (k.ghostTime > 0) return;
    for (const h of this.list) h.interact(k, this.events);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    for (const h of this.list) h.dispose();
    this.group.clear();
  }

  // ───────────────────────── factory ─────────────────────────

  private create(def: HazardDef): Hazard | null {
    const kind: HazardKind = def.kind;
    switch (kind) {
      case 'crab':
        return this.sweeper(def, 'env_crab', 1.15);
      case 'dino':
        return this.dino(def);
      case 'traffic':
        return this.traffic(def);
      case 'geyser':
        return this.geyser(def);
      case 'rock':
        return this.lavaRock(def);
      case 'bumper':
        return this.bumper(def);
      case 'snowball':
        return this.snowball(def);
      case 'crumble':
        return this.crumble(def);
      default:
        return null;
    }
  }

  private model(id: string, scale = 1): Object3D {
    const o = this.assets.instance(id);
    o.scale.multiplyScalar(scale);
    o.traverse((c) => {
      const m = c as Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    this.group.add(o);
    return o;
  }

  /** Crab-style: walks sideways back and forth across the road. */
  private sweeper(def: HazardDef, asset: string, radius: number): Hazard {
    const L = this.layout;
    const path = L.path;
    const s = L.s(def.at);
    const half = path.widthAt(s) / 2 - 1.2;
    const period = def.period ?? 6;
    const heading = path.headingAt(s);
    const obj = this.model(asset);
    const obs: Obstacle = { x: 0, z: 0, r: radius + 0.3, s, active: true };
    let y = 0;
    return {
      def,
      obstacles: [obs],
      update: (t) => {
        const ph = mod(t / period + (def.phase ?? 0), 1);
        // ease in/out with short pauses at the edges
        const lat = Math.sin(ph * Math.PI * 2) * half * 1.05;
        path.pointAt(s, Math.max(-half, Math.min(half, lat)), v, 0);
        obj.position.set(v.x, v.y + Math.abs(Math.sin(t * 9)) * 0.08, v.z);
        obj.rotation.y = heading + Math.sin(t * 5) * 0.12;
        obs.x = v.x;
        obs.z = v.z;
        y = v.y;
      },
      interact: (k, events) => {
        if (Math.abs(k.y - y) > 2.5) return;
        const dx = k.x - obs.x;
        const dz = k.z - obs.z;
        if (dx * dx + dz * dz < (radius + KART_R) ** 2) {
          if (k.spinOut(1.0, 3)) events.push({ type: 'hit', x: k.x, y: k.y, z: k.z, strength: 0.6 });
          push(k, dx, dz, 9);
        }
      },
      dispose: () => {},
    };
  }

  /** Long-necked dinosaur that lumbers across the road; ground shakes. */
  private dino(def: HazardDef): Hazard {
    const L = this.layout;
    const path = L.path;
    const s = L.s(def.at);
    const half = path.widthAt(s) / 2 + 9;
    const period = def.period ?? 14;
    const heading = path.headingAt(s);
    const obj = this.model('env_dinosaur');
    const body: Obstacle = { x: 0, z: 0, r: 2.4, s, active: true };
    const head: Obstacle = { x: 0, z: 0, r: 1.6, s, active: true };
    let y = 0;
    let lastStep = 0;
    return {
      def,
      obstacles: [body, head],
      update: (t) => {
        const ph = mod(t / period + (def.phase ?? 0), 1);
        // cross (0..0.4), rest off-road (0.4..0.5), cross back (0.5..0.9), rest
        let lat: number;
        let dir: number;
        if (ph < 0.4) { lat = -half + (ph / 0.4) * half * 2; dir = 1; }
        else if (ph < 0.5) { lat = half; dir = -1; }
        else if (ph < 0.9) { lat = half - ((ph - 0.5) / 0.4) * half * 2; dir = -1; }
        else { lat = -half; dir = 1; }
        const moving = ph < 0.4 || (ph >= 0.5 && ph < 0.9);
        path.pointAt(s, lat, v, 0);
        const ground = v.y;
        obj.position.set(v.x, ground + (moving ? Math.abs(Math.sin(t * 3.2)) * 0.15 : 0), v.z);
        // face the walking direction (path right vector)
        obj.rotation.y = heading - (dir * Math.PI) / 2;
        const fx = Math.sin(obj.rotation.y);
        const fz = Math.cos(obj.rotation.y);
        body.x = v.x - fx * 0.8;
        body.z = v.z - fz * 0.8;
        head.x = v.x + fx * 3.2;
        head.z = v.z + fz * 3.2;
        y = ground;
        if (moving && Math.floor(t * 1.6) !== lastStep) {
          lastStep = Math.floor(t * 1.6);
          this.events.push({ type: 'stomp', x: v.x, y: ground, z: v.z, strength: 1 });
        }
      },
      interact: (k, events) => {
        if (Math.abs(k.y - y) > 4) return;
        for (const o of [body, head]) {
          const dx = k.x - o.x;
          const dz = k.z - o.z;
          if (dx * dx + dz * dz < (o.r + KART_R) ** 2) {
            if (k.spinOut(1.4, 7)) events.push({ type: 'hit', x: k.x, y: k.y, z: k.z, strength: 1 });
            push(k, dx, dz, 12);
            return;
          }
        }
      },
      dispose: () => {},
    };
  }

  /** Hover cars cruising along the circuit in a fixed lane. */
  private traffic(def: HazardDef): Hazard {
    const L = this.layout;
    const path = L.path;
    const s0 = L.s(def.at);
    const lane = def.offset ?? 0;
    const speed = 15;
    const obj = this.model('env_hover_car');
    const front: Obstacle = { x: 0, z: 0, r: 1.2, s: s0, active: true };
    const back: Obstacle = { x: 0, z: 0, r: 1.2, s: s0, active: true };
    let y = 0;
    let s = s0;
    return {
      def,
      obstacles: [front, back],
      update: (t) => {
        s = mod(s0 + t * speed, path.length);
        const laneNow = Math.max(-path.widthAt(s) / 2 + 1.6, Math.min(path.widthAt(s) / 2 - 1.6, lane));
        path.pointAt(s, laneNow, v, 0);
        const h = path.headingAt(s);
        y = v.y + 0.55 + Math.sin(t * 2.5 + s0) * 0.12;
        obj.position.set(v.x, y, v.z);
        obj.rotation.y = h;
        front.x = v.x + Math.sin(h) * 0.9;
        front.z = v.z + Math.cos(h) * 0.9;
        back.x = v.x - Math.sin(h) * 0.9;
        back.z = v.z - Math.cos(h) * 0.9;
        front.s = back.s = s;
      },
      interact: (k, events) => {
        if (Math.abs(k.y - (y - 0.55)) > 2.5) return;
        for (const o of [front, back]) {
          const dx = k.x - o.x;
          const dz = k.z - o.z;
          if (dx * dx + dz * dz < (o.r + KART_R) ** 2) {
            const hard = Math.abs(k.speed - speed) > 12;
            if (hard && k.spinOut(0.7, 0)) events.push({ type: 'hit', x: k.x, y: k.y, z: k.z, strength: 0.6 });
            else events.push({ type: 'bounce', x: k.x, y: k.y, z: k.z, strength: 0.4 });
            push(k, dx, dz, 8);
            return;
          }
        }
      },
      dispose: () => {},
    };
  }

  /** Volcanic vent: bubbles as a warning, then erupts and launches karts. */
  private geyser(def: HazardDef): Hazard {
    const L = this.layout;
    const path = L.path;
    const s = L.s(def.at);
    const lat = def.offset ?? 0;
    const period = def.period ?? 5;
    path.pointAt(s, lat, v, 0);
    const px = v.x, py = v.y, pz = v.z;
    const vent = this.model('env_lava_vent', 0.8);
    vent.position.set(px, py - 0.35, pz);
    const colGeo = new CylinderGeometry(1.0, 1.6, 1, 14, 1, true);
    colGeo.translate(0, 0.5, 0);
    const colMat = new MeshBasicMaterial({ color: new Color('#ffb347'), transparent: true, opacity: 0.75, depthWrite: false });
    const column = new Mesh(colGeo, colMat);
    column.position.set(px, py, pz);
    column.visible = false;
    this.group.add(column);
    // warning ring on the road
    const ringGeo = new RingGeometry(1.9, 2.4, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new MeshBasicMaterial({ color: '#ff5a1f', transparent: true, opacity: 0, depthWrite: false });
    const ring = new Mesh(ringGeo, ringMat);
    ring.position.set(px, py + 0.08, pz);
    this.group.add(ring);
    this.disposables.push(colGeo, colMat, ringGeo, ringMat);
    const obs: Obstacle = { x: px, z: pz, r: 2.6, s, active: false };
    let erupting = false;
    let warned = false;
    return {
      def,
      obstacles: [obs],
      update: (t, dt) => {
        const ph = mod(t / period + (def.phase ?? 0), 1);
        const warn = ph > 0.55 && ph < 0.75;
        const erupt = ph >= 0.75 && ph < 0.95;
        if (erupt && !erupting) this.events.push({ type: 'erupt', x: px, y: py, z: pz, strength: 1 });
        erupting = erupt;
        obs.active = warn || erupt;
        ringMat.opacity = warn ? 0.35 + 0.35 * Math.sin(t * 20) : erupt ? 0.8 : 0.1;
        column.visible = erupt;
        if (erupt) {
          const k = (ph - 0.75) / 0.2;
          column.scale.set(1, 16 * Math.sin(k * Math.PI) + 0.5, 1);
          if (Math.random() < dt * 40) this.particles.glow.emit({ x: px, y: py + 1, z: pz, vy: 18, spread: 4, color: '#ffb347', size: 1.2, life: 0.9, gravity: 12, count: 2 });
          if (Math.random() < dt * 10) this.particles.smoke(px, py + 10, pz, '#4a3a34', 3, 2);
        } else if (warn) {
          if (Math.random() < dt * 14) this.particles.glow.emit({ x: px, y: py + 0.4, z: pz, vy: 3, spread: 2, color: '#ff7a1f', size: 0.6, life: 0.5, gravity: 4 });
          if (!warned) this.events.push({ type: 'impact', x: px, y: py, z: pz, strength: 0.15 });
        }
        warned = warn;
      },
      interact: (k, events) => {
        if (!erupting) return;
        const dx = k.x - px;
        const dz = k.z - pz;
        if (dx * dx + dz * dz < 2.6 * 2.6 && k.y < py + 3) {
          if (k.spinOut(0.9, 13)) events.push({ type: 'hit', x: k.x, y: k.y, z: k.z, strength: 0.8 });
        }
      },
      dispose: () => {},
    };
  }

  /** Lava bombs: a shadow marks where a boulder will land. */
  private lavaRock(def: HazardDef): Hazard {
    const L = this.layout;
    const path = L.path;
    const s = L.s(def.at);
    const period = def.period ?? 4;
    const fall = 1.6;
    const rock = this.model('env_volcanic_rock', 0.45);
    rock.visible = false;
    const markGeo = new RingGeometry(0.2, 3.2, 28);
    markGeo.rotateX(-Math.PI / 2);
    const markMat = new MeshBasicMaterial({ color: '#2a0a00', transparent: true, opacity: 0, depthWrite: false });
    const mark = new Mesh(markGeo, markMat);
    this.group.add(mark);
    this.disposables.push(markGeo, markMat);
    const rand = createRng(Math.floor(s * 13));
    const obs: Obstacle = { x: 0, z: 0, r: 3.2, s, active: false };
    let cycle = -1;
    let tx = 0, ty = 0, tz = 0;
    let landed = false;
    return {
      def,
      obstacles: [obs],
      update: (t) => {
        const ct = t / period + (def.phase ?? 0);
        const c = Math.floor(ct);
        const ph = (ct - c) * period; // seconds into this cycle
        if (c !== cycle) {
          cycle = c;
          const hw = path.widthAt(s) / 2 - 2;
          const ds = (rand() - 0.5) * 30;
          path.pointAt(s + ds, (rand() * 2 - 1) * hw, v, 0);
          tx = v.x; ty = v.y; tz = v.z;
          landed = false;
          obs.x = tx;
          obs.z = tz;
          obs.s = s + ds;
        }
        mark.position.set(tx, ty + 0.06, tz);
        if (ph < fall) {
          const k = ph / fall;
          rock.visible = k > 0.25;
          rock.position.set(tx, ty + (1 - k * k) * 45, tz);
          rock.rotation.set(t * 3, t * 2, 0);
          markMat.opacity = 0.15 + k * 0.55;
          mark.scale.setScalar(0.4 + k * 0.6);
          obs.active = true;
        } else if (ph < fall + 1.4) {
          if (!landed) {
            landed = true;
            this.events.push({ type: 'impact', x: tx, y: ty, z: tz, strength: 1 });
            this.particles.burst(tx, ty + 1, tz, '#ff7a1f', 40, 14, 0.9, 0.8);
            this.particles.smoke(tx, ty + 1, tz, '#3a2c28', 3.5, 1.6, 6);
          }
          rock.position.set(tx, ty + 0.6 - Math.max(0, ph - fall - 0.9) * 3, tz);
          markMat.opacity = 0;
          obs.r = 1.6;
        } else {
          rock.visible = false;
          obs.active = false;
          obs.r = 3.2;
        }
      },
      interact: (k, events) => {
        const dx = k.x - tx;
        const dz = k.z - tz;
        const d2 = dx * dx + dz * dz;
        if (Math.abs(k.y - ty) > 4) return;
        if (landed && rock.visible) {
          // shock at impact moment or bumping the resting boulder
          if (d2 < (obs.r + KART_R) ** 2) {
            if (k.spinOut(1.1, 6)) events.push({ type: 'hit', x: k.x, y: k.y, z: k.z, strength: 0.9 });
            push(k, dx, dz, 10);
          }
        }
      },
      dispose: () => {},
    };
  }

  /** Candy pinball bumper: bounces karts away. */
  private bumper(def: HazardDef): Hazard {
    const L = this.layout;
    const path = L.path;
    const s = L.s(def.at);
    path.pointAt(s, def.offset ?? 0, v, 0);
    const px = v.x, py = v.y, pz = v.z;
    const R = 1.5;
    const obj = this.model('env_gumdrop', 1.4);
    obj.position.set(px, py, pz);
    const baseScale = obj.scale.clone();
    const ringGeo = new CylinderGeometry(R + 0.25, R + 0.25, 0.3, 24, 1, true);
    const ringMat = new MeshStandardMaterial({ color: '#ffffff', emissive: new Color('#ff4fd8'), emissiveIntensity: 1.2 });
    const ring = new Mesh(ringGeo, ringMat);
    ring.position.set(px, py + 0.4, pz);
    this.group.add(ring);
    this.disposables.push(ringGeo, ringMat);
    const col = this.physics.addCylinder(px, py + 1, pz, R, 1, GROUP_HAZARD);
    this.physics.registerHazard(col, 1);
    const obs: Obstacle = { x: px, z: pz, r: R + 0.4, s, active: true };
    let pulse = 0;
    return {
      def,
      obstacles: [obs],
      update: (_t, dt) => {
        pulse = Math.max(0, pulse - dt * 4);
        const sc = 1 + pulse * 0.25;
        obj.scale.copy(baseScale).multiplyScalar(sc);
        ringMat.emissiveIntensity = 1.2 + pulse * 4;
      },
      interact: (k, events) => {
        if (Math.abs(k.y - py) > 3) return;
        const dx = k.x - px;
        const dz = k.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 < (R + KART_R + 0.25) ** 2) {
          const d = Math.sqrt(d2) || 1;
          const nx = dx / d;
          const nz = dz / d;
          const vn = k.vx * nx + k.vz * nz;
          if (vn < 4) {
            const out = Math.max(15, Math.hypot(k.vx, k.vz) * 0.9);
            k.vx += nx * (out - vn);
            k.vz += nz * (out - vn);
            k.slipTime = Math.max(k.slipTime, 0.35);
            pulse = 1;
            events.push({ type: 'bounce', x: px, y: py, z: pz, strength: 1 });
          }
        }
      },
      dispose: () => {},
    };
  }

  /** Giant snowballs roll down the circuit against the race direction. */
  private snowball(def: HazardDef): Hazard {
    const L = this.layout;
    const path = L.path;
    const s0 = L.s(def.at);
    const period = def.period ?? 5;
    const speed = 13;
    const R = 1.6;
    const obj = this.model('env_snowball', (R * 2) / 2.4);
    const obs: Obstacle = { x: 0, z: 0, r: R, s: s0, active: true };
    let y = 0;
    let roll = 0;
    return {
      def,
      obstacles: [obs],
      update: (t, dt) => {
        const ph = mod(t / period + (def.phase ?? 0), 1) * period;
        const s = mod(s0 - ph * speed, path.length);
        const hw = path.widthAt(s) / 2 - R - 0.5;
        const lat = Math.sin(t * 0.9 + s0) * hw * 0.7;
        path.pointAt(s, lat, v, 0);
        const grow = Math.min(1, ph / 0.35);
        y = v.y;
        obj.position.set(v.x, v.y + R * grow * 0.95, v.z);
        roll += dt * speed / R;
        obj.rotation.set(-roll, path.headingAt(s), 0, 'YXZ');
        obj.scale.setScalar(((R * 2) / 2.4) * Math.max(0.01, grow));
        obs.x = v.x;
        obs.z = v.z;
        obs.s = s;
        obs.active = grow > 0.5;
        if (Math.random() < dt * 12) this.particles.soft.emit({ x: v.x, y: v.y + 0.3, z: v.z, vy: 1.5, spread: 2, color: '#ffffff', size: 0.8, life: 0.7, gravity: 3 });
      },
      interact: (k, events) => {
        if (!obs.active || Math.abs(k.y - y) > 3) return;
        const dx = k.x - obs.x;
        const dz = k.z - obs.z;
        if (dx * dx + dz * dz < (R + KART_R) ** 2) {
          if (k.spinOut(1.2, 5)) events.push({ type: 'hit', x: k.x, y: k.y, z: k.z, strength: 0.9 });
          this.particles.soft.emit({ x: obs.x, y: y + 1, z: obs.z, spread: 6, color: '#ffffff', size: 1.2, life: 0.9, gravity: 6, count: 20 });
          push(k, dx, dz, 9);
        }
      },
      dispose: () => {},
    };
  }

  /**
   * Crumbling bridge: plank tiles in two lanes. Each step, one lane shakes,
   * falls into the lava and comes back; the other lane always stays solid.
   * Fallen tiles really remove their ground collider.
   */
  private crumble(def: HazardDef): Hazard {
    const L = this.layout;
    const path = L.path;
    const a = L.s(def.at);
    const span = def.span ?? 60;
    const period = def.period ?? 6;
    const tileLen = 7;
    const steps = Math.max(1, Math.floor(span / tileLen));
    const mat = new MeshStandardMaterial({ map: planksTexture(), color: '#b08060', roughness: 0.85 });
    this.disposables.push(mat);
    interface Tile { mesh: Mesh; col: RAPIER.Collider; down: boolean; x: number; y: number; z: number; step: number; side: number; heading: number }
    const tiles: Tile[] = [];
    for (let i = 0; i < steps; i++) {
      const s = a + (i + 0.5) * (span / steps);
      const len = span / steps + 0.15;
      const hw = path.widthAt(s) / 2;
      const h = path.headingAt(s);
      for (const side of [-1, 1]) {
        const lat = (side * hw) / 2;
        path.pointAt(s, lat, v, 0);
        const geo = new BoxGeometry(hw - 0.1, 0.5, len);
        this.disposables.push(geo);
        const mesh = new Mesh(geo, mat);
        mesh.position.set(v.x, v.y - 0.25, v.z);
        mesh.rotation.y = h;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        const col = this.physics.addBox(v.x, v.y - 0.25 + 0.02, v.z, hw / 2, 0.25, len / 2, h, GROUP_GROUND, 'bridge');
        tiles.push({ mesh, col, down: false, x: v.x, y: v.y - 0.25, z: v.z, step: i, side, heading: h });
      }
    }
    return {
      def,
      obstacles: [],
      update: (t, dt) => {
        for (const tile of tiles) {
          const ct = t / period + tile.step * 0.13;
          const cyc = Math.floor(ct);
          const ph = ct - cyc;
          const fallingSide = (cyc + tile.step) % 2 === 0 ? -1 : 1;
          let down = false;
          let dy = 0;
          let shake = 0;
          if (tile.side === fallingSide) {
            if (ph > 0.5 && ph < 0.68) shake = 1;
            else if (ph >= 0.68 && ph < 0.94) { down = true; dy = -Math.min(12, (ph - 0.68) * period * 14); }
            else if (ph >= 0.94) dy = -(1 - (ph - 0.94) / 0.06) * 3;
          }
          if (down !== tile.down) {
            tile.down = down;
            this.physics.setGroundEnabled(tile.col, !down);
            if (down) {
              this.events.push({ type: 'crumble', x: tile.x, y: tile.y, z: tile.z, strength: 0.4 });
              this.particles.smoke(tile.x, tile.y, tile.z, '#5a4030', 2.5, 1.2, 4);
            }
          }
          tile.mesh.position.set(
            tile.x + (shake ? Math.sin(t * 60 + tile.step) * 0.06 : 0),
            tile.y + dy + (shake ? Math.sin(t * 47) * 0.05 : 0),
            tile.z,
          );
          tile.mesh.rotation.set(down ? dy * 0.02 * tile.side : 0, tile.heading, 0, 'YXZ');
          if (shake && Math.random() < dt * 6) this.particles.soft.emit({ x: tile.x, y: tile.y - 0.4, z: tile.z, vy: -2, spread: 2, color: '#6a5040', size: 0.5, life: 0.6, gravity: 9 });
        }
      },
      interact: () => {},
      dispose: () => {},
    };
  }
}

/** Shove a kart away from an obstacle centre. */
function push(k: KartPhysics, dx: number, dz: number, strength: number): void {
  const d = Math.hypot(dx, dz) || 1;
  const nx = dx / d;
  const nz = dz / d;
  const vn = k.vx * nx + k.vz * nz;
  if (vn < strength) {
    k.vx += nx * (strength - vn);
    k.vz += nz * (strength - vn);
  }
}
