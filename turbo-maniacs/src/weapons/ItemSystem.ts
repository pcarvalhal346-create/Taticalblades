import {
  AdditiveBlending,
  BufferGeometry,
  CircleGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  RingGeometry,
  Vector3,
} from 'three';
import type { AssetLibrary } from '../assets/AssetLibrary';
import type { ParticleSystem } from '../effects/Particles';
import type { Racer } from '../game-modes/Racer';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { ItemSpot } from '../tracks/TrackBuilder';
import type { TrackLayout } from '../tracks/TrackLayout';
import { mod } from '../utils/math';
import { ITEMS, rollItem, type ItemId } from './itemTable';

export type ItemEventType =
  | 'pickup' | 'capsule' | 'use' | 'hit' | 'explosion' | 'zap' | 'shockwave' | 'blocked' | 'slime' | 'oil' | 'rocket' | 'throw' | 'shield' | 'ghost' | 'magnet' | 'turbo' | 'got';

export interface ItemEvent {
  type: ItemEventType;
  racer: number;
  /** Racer that was hit (for 'hit'). */
  target: number;
  x: number;
  y: number;
  z: number;
  item: ItemId | null;
}

const v = new Vector3();
const ROLL_TIME = 1.1;
const BOX_RESPAWN = 2.6;
const CAPSULE_RESPAWN = 7;

interface Box { spot: ItemSpot; obj: Object3D; active: boolean; timer: number; phase: number }
interface Capsule { spot: ItemSpot; obj: Object3D; x: number; y: number; z: number; active: boolean; timer: number }

interface Rocket { kind: 'rocket'; owner: number; target: number; obj: Object3D; s: number; lateral: number; x: number; y: number; z: number; life: number; homing: boolean; hint: number }
interface Trap { kind: 'slime' | 'oil'; owner: number; obj: Object3D; x: number; y: number; z: number; r: number; life: number; safe: number }
interface Bomb { kind: 'bomb'; owner: number; obj: Object3D; x: number; y: number; z: number; vx: number; vy: number; vz: number; fuse: number; landed: boolean }
interface Ring { kind: 'ring'; mesh: Mesh; life: number; max: number; r: number }
interface Bolt { kind: 'bolt'; line: Line; life: number }

type Entity = Rocket | Trap | Bomb | Ring | Bolt;

/**
 * Item boxes, nitro capsules and every power-up behaviour. Runs inside the
 * fixed simulation step; visuals are updated in the same pass.
 */
export class ItemSystem {
  readonly group = new Group();
  readonly events: ItemEvent[] = [];
  private readonly boxes: Box[] = [];
  private readonly capsules: Capsule[] = [];
  private entities: Entity[] = [];
  private readonly ringGeo = new RingGeometry(0.85, 1, 48);
  private readonly ringMat = new MeshBasicMaterial({ color: '#53d8ff', transparent: true, blending: AdditiveBlending, depthWrite: false });
  private readonly oilGeo = new CircleGeometry(1, 20);
  private readonly oilMat = new MeshStandardMaterial({ color: '#15151f', roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.92 });
  private readonly boltMat = new LineBasicMaterial({ color: '#fff7a0', transparent: true, blending: AdditiveBlending });

  constructor(
    private readonly layout: TrackLayout,
    private readonly physics: PhysicsWorld,
    private readonly assets: AssetLibrary,
    private readonly particles: ParticleSystem,
    itemSpots: ItemSpot[],
    capsuleSpots: ItemSpot[],
    private readonly rand: () => number,
  ) {
    this.ringGeo.rotateX(-Math.PI / 2);
    this.oilGeo.rotateX(-Math.PI / 2);
    for (const spot of itemSpots) {
      const obj = assets.instance('item_box');
      obj.position.set(spot.x, spot.y + 1.1, spot.z);
      this.group.add(obj);
      this.boxes.push({ spot, obj, active: true, timer: 0, phase: this.rand() * 6 });
    }
    for (const spot of capsuleSpots) {
      const obj = assets.instance('item_nitro_capsule');
      obj.position.set(spot.x, spot.y + 0.8, spot.z);
      this.group.add(obj);
      this.capsules.push({ spot, obj, x: spot.x, y: spot.y + 0.8, z: spot.z, active: true, timer: 0 });
    }
  }

  get boxCount(): number {
    return this.boxes.length;
  }

  /** Active item boxes (for the AI). */
  activeBoxes(): ItemSpot[] {
    return this.boxes.filter((b) => b.active).map((b) => b.spot);
  }

  activeCapsules(): { x: number; z: number }[] {
    return this.capsules.filter((c) => c.active);
  }

  /** Dangerous things on the road (for AI avoidance). */
  dangers(out: { x: number; z: number; r: number }[]): void {
    for (const e of this.entities) {
      if (e.kind === 'slime' || e.kind === 'oil') out.push({ x: e.x, z: e.z, r: e.r + 0.4 });
      else if (e.kind === 'bomb') out.push({ x: e.x, z: e.z, r: 6 });
    }
  }

  /** Is there a rocket chasing this racer? */
  incoming(racerId: number): boolean {
    return this.entities.some((e) => e.kind === 'rocket' && e.target === racerId);
  }

  private emit(type: ItemEventType, racer: number, x: number, y: number, z: number, item: ItemId | null = null, target = -1): void {
    this.events.push({ type, racer, target, x, y, z, item });
  }

  // ───────────────────────── per step ─────────────────────────

  update(dt: number, time: number, racers: Racer[]): void {
    // boxes & capsules
    for (const b of this.boxes) {
      if (!b.active) {
        b.timer -= dt;
        if (b.timer <= 0) b.active = true;
        const grow = b.active ? 0 : Math.max(0, 1 - b.timer / 0.4);
        b.obj.visible = b.active || b.timer < 0.4;
        b.obj.scale.setScalar(b.active ? 1 : grow);
      } else {
        b.obj.scale.setScalar(1);
        b.obj.visible = true;
      }
      b.obj.rotation.set(Math.sin(time * 1.3 + b.phase) * 0.3, time * 1.6 + b.phase, 0);
      b.obj.position.y = b.spot.y + 1.1 + Math.sin(time * 2.4 + b.phase) * 0.15;
    }
    for (const c of this.capsules) {
      if (!c.active) {
        c.timer -= dt;
        if (c.timer <= 0) {
          c.active = true;
          c.x = c.spot.x; c.y = c.spot.y + 0.8; c.z = c.spot.z;
        }
      }
      c.obj.visible = c.active;
      c.obj.position.set(c.x, c.y + Math.sin(time * 3 + c.spot.x) * 0.12, c.z);
      c.obj.rotation.y = time * 2.2;
    }

    for (const r of racers) {
      const k = r.kart;
      // roulette
      if (r.rolling > 0) {
        r.rolling -= dt;
        if (r.rolling <= 0) {
          r.rolling = 0;
          r.item = r.rollResult;
          r.rollResult = null;
          this.emit('got', r.id, k.x, k.y, k.z, r.item);
        }
      }
      r.magnetTime = Math.max(0, r.magnetTime - dt);
      // oil spray
      if (r.oilTime > 0) {
        r.oilTime -= dt;
        if (Math.floor((r.oilTime + dt) * 8) !== Math.floor(r.oilTime * 8)) this.dropTrap('oil', r, 2.6 + this.rand() * 0.8, 1.5);
      }
      if (r.respawn > 0) continue;
      // box pickup
      for (const b of this.boxes) {
        if (!b.active) continue;
        const dx = k.x - b.spot.x;
        const dz = k.z - b.spot.z;
        if (dx * dx + dz * dz < 2.1 * 2.1 && Math.abs(k.y + 0.8 - b.obj.position.y) < 2.5) {
          b.active = false;
          b.timer = BOX_RESPAWN;
          this.particles.burst(b.spot.x, b.spot.y + 1.1, b.spot.z, '#ffd24a', 18, 9, 0.5, 0.5);
          this.particles.burst(b.spot.x, b.spot.y + 1.1, b.spot.z, '#5ad1ff', 10, 7, 0.4, 0.5);
          if (!r.item && r.rolling <= 0) {
            r.rolling = r.human >= 0 ? ROLL_TIME : 0.6;
            const exclude: ItemId[] = [];
            if (r.position === 1) exclude.push('thunder');
            r.rollResult = rollItem(r.position, racers.length, this.rand, exclude);
            this.emit('pickup', r.id, k.x, k.y, k.z);
          }
        }
      }
      // capsules (magnet pulls them in)
      for (const c of this.capsules) {
        if (!c.active) continue;
        const dx = k.x - c.x;
        const dz = k.z - c.z;
        const d2 = dx * dx + dz * dz;
        if (r.magnetTime > 0 && d2 < 50 * 50) {
          const d = Math.sqrt(d2) || 1;
          const sp = Math.min(d, 38 * dt);
          c.x += (dx / d) * sp;
          c.z += (dz / d) * sp;
          c.y += (k.y + 0.8 - c.y) * Math.min(1, dt * 4);
          if (this.rand() < dt * 30) this.particles.glow.emit({ x: c.x, y: c.y, z: c.z, color: '#ff4fd8', size: 0.4, life: 0.3, spread: 1 });
        }
        if (d2 < 1.9 * 1.9 && Math.abs(k.y + 0.8 - c.y) < 2.2) {
          c.active = false;
          c.timer = CAPSULE_RESPAWN;
          k.nitro = Math.min(1, k.nitro + 0.25);
          this.particles.burst(c.x, c.y, c.z, '#4af2ff', 14, 6, 0.45, 0.4);
          this.emit('capsule', r.id, c.x, c.y, c.z);
        }
      }
    }

    this.updateEntities(dt, racers);
  }

  // ───────────────────────── use ─────────────────────────

  /** Fire the racer's held item. `backward` = brake held (bomb drop). */
  use(r: Racer, racers: Racer[], backward: boolean): void {
    const item = r.item;
    if (!item || r.respawn > 0) return;
    r.item = null;
    r.itemsUsed++;
    const k = r.kart;
    const fx = Math.sin(k.heading);
    const fz = Math.cos(k.heading);
    this.emit('use', r.id, k.x, k.y, k.z, item);
    switch (item) {
      case 'rocket': {
        // target: the racer directly ahead in the standings (or straight down the track)
        const ahead = racers.find((o) => o.position === r.position - 1 && !o.finished);
        const obj = this.assets.instance('item_rocket_punch');
        this.group.add(obj);
        this.entities.push({
          kind: 'rocket', owner: r.id, target: ahead ? ahead.id : -1, obj,
          s: r.s, lateral: r.lateral, x: k.x + fx * 2, y: k.y + 0.8, z: k.z + fz * 2,
          life: 9, homing: false, hint: r.projHint,
        });
        this.emit('rocket', r.id, k.x, k.y, k.z, item);
        break;
      }
      case 'slime':
        this.dropTrap('slime', r, 2.8, 1.5);
        this.emit('slime', r.id, k.x, k.y, k.z, item);
        break;
      case 'oil':
        r.oilTime = 1.6;
        this.emit('oil', r.id, k.x, k.y, k.z, item);
        break;
      case 'shockwave': {
        const mesh = new Mesh(this.ringGeo, this.ringMat.clone());
        mesh.position.set(k.x, k.y + 0.6, k.z);
        this.group.add(mesh);
        this.entities.push({ kind: 'ring', mesh, life: 0.55, max: 0.55, r: 15 });
        for (const o of racers) {
          if (o === r || o.respawn > 0) continue;
          const dx = o.kart.x - k.x;
          const dz = o.kart.z - k.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < 15 * 15 && Math.abs(o.kart.y - k.y) < 5) {
            const d = Math.sqrt(d2) || 1;
            if (o.kart.spinOut(0.8, 5)) {
              o.kart.vx += (dx / d) * 14;
              o.kart.vz += (dz / d) * 14;
              o.kart.stunTime = 0.3;
              o.hitsTaken++;
              this.emit('hit', r.id, o.kart.x, o.kart.y, o.kart.z, item, o.id);
            } else this.emit('blocked', r.id, o.kart.x, o.kart.y, o.kart.z, item, o.id);
          }
        }
        this.particles.burst(k.x, k.y + 0.8, k.z, '#53d8ff', 60, 22, 0.7, 0.6);
        this.emit('shockwave', r.id, k.x, k.y, k.z, item);
        break;
      }
      case 'turbo':
        k.boost('item', 1.7, 1.55);
        this.emit('turbo', r.id, k.x, k.y, k.z, item);
        break;
      case 'shield':
        k.shieldTime = 9;
        this.emit('shield', r.id, k.x, k.y, k.z, item);
        break;
      case 'magnet':
        r.magnetTime = 5;
        k.nitro = Math.min(1, k.nitro + 0.1);
        this.emit('magnet', r.id, k.x, k.y, k.z, item);
        break;
      case 'ghost':
        k.ghostTime = 4.5;
        this.emit('ghost', r.id, k.x, k.y, k.z, item);
        break;
      case 'thunder': {
        for (const o of racers) {
          if (o.position >= r.position || o.finished || o.respawn > 0) continue;
          const ok = o.kart.ghostTime <= 0 && o.kart.shieldTime <= 0;
          if (o.kart.shieldTime > 0) {
            o.kart.shieldTime = 0;
            o.kart.invulnTime = 0.5;
          }
          this.bolt(o.kart.x, o.kart.y, o.kart.z);
          if (ok) {
            o.kart.shockTime = 3.2;
            o.kart.stunTime = 0.35;
            o.item = null;
            o.rolling = 0;
            o.rollResult = null;
            o.hitsTaken++;
            this.emit('hit', r.id, o.kart.x, o.kart.y, o.kart.z, item, o.id);
          } else this.emit('blocked', r.id, o.kart.x, o.kart.y, o.kart.z, item, o.id);
        }
        this.emit('zap', r.id, k.x, k.y, k.z, item);
        break;
      }
      case 'bomb': {
        const obj = this.assets.instance('item_chaos_bomb');
        this.group.add(obj);
        const vF = Math.max(0, k.speed);
        if (backward) {
          this.entities.push({ kind: 'bomb', owner: r.id, obj, x: k.x - fx * 2.5, y: k.y + 1, z: k.z - fz * 2.5, vx: -fx * 4, vy: 3, vz: -fz * 4, fuse: 2.2, landed: false });
        } else {
          this.entities.push({ kind: 'bomb', owner: r.id, obj, x: k.x + fx * 2, y: k.y + 1.4, z: k.z + fz * 2, vx: fx * (vF + 20), vy: 10, vz: fz * (vF + 20), fuse: 3, landed: false });
        }
        this.emit('throw', r.id, k.x, k.y, k.z, item);
        break;
      }
    }
  }

  private dropTrap(kind: 'slime' | 'oil', r: Racer, back: number, safe: number): void {
    const k = r.kart;
    const fx = Math.sin(k.heading);
    const fz = Math.cos(k.heading);
    const x = k.x - fx * back + (kind === 'oil' ? (this.rand() - 0.5) * 1.5 : 0);
    const z = k.z - fz * back + (kind === 'oil' ? (this.rand() - 0.5) * 1.5 : 0);
    const gy = this.physics.groundHeightBelow(x, k.y + 2, z, 8);
    const y = gy ?? k.y;
    let obj: Object3D;
    if (kind === 'slime') {
      obj = this.assets.instance('item_slime_trap');
    } else {
      const m = new Mesh(this.oilGeo, this.oilMat);
      m.scale.setScalar(1.3 + this.rand() * 0.5);
      m.renderOrder = 2;
      obj = m;
    }
    obj.position.set(x, y + 0.06, z);
    obj.rotation.y = this.rand() * Math.PI * 2;
    this.group.add(obj);
    this.entities.push({ kind, owner: r.id, obj, x, y, z, r: kind === 'slime' ? 1.3 : 1.5, life: kind === 'slime' ? 45 : 22, safe });
    // cap the number of traps on the circuit
    const traps = this.entities.filter((e) => e.kind === 'slime' || e.kind === 'oil');
    if (traps.length > 40) this.removeEntity(traps[0]!);
  }

  private bolt(x: number, y: number, z: number): void {
    const pts: number[] = [];
    let px = x, py = y + 40, pz = z;
    for (let i = 0; i <= 10; i++) {
      pts.push(px, py, pz);
      py -= 4;
      px = x + (this.rand() - 0.5) * 3 * (1 - i / 10);
      pz = z + (this.rand() - 0.5) * 3 * (1 - i / 10);
    }
    pts.push(x, y + 0.6, z);
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pts, 3));
    const line = new Line(g, this.boltMat.clone());
    this.group.add(line);
    this.entities.push({ kind: 'bolt', line, life: 0.35 });
    for (let i = 0; i < pts.length; i += 6) this.particles.glow.emit({ x: pts[i]!, y: pts[i + 1]!, z: pts[i + 2]!, color: '#fff7a0', size: 1.4, life: 0.3, spread: 1 });
    this.particles.burst(x, y + 1, z, '#ffe94a', 20, 10, 0.6, 0.5);
  }

  private explode(x: number, y: number, z: number, owner: number, racers: Racer[]): void {
    this.particles.burst(x, y + 1, z, '#ff7b2a', 70, 20, 1.1, 0.8);
    this.particles.burst(x, y + 1, z, '#ffe080', 30, 12, 0.7, 0.5);
    this.particles.smoke(x, y + 1.5, z, '#3a3030', 4, 1.8, 8);
    const mesh = new Mesh(this.ringGeo, this.ringMat.clone());
    (mesh.material as MeshBasicMaterial).color = new Color('#ff9a3a');
    mesh.position.set(x, y + 0.5, z);
    this.group.add(mesh);
    this.entities.push({ kind: 'ring', mesh, life: 0.45, max: 0.45, r: 8 });
    this.emit('explosion', owner, x, y, z, 'bomb');
    for (const o of racers) {
      if (o.respawn > 0) continue;
      const dx = o.kart.x - x;
      const dz = o.kart.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 7.5 * 7.5 && Math.abs(o.kart.y - y) < 5) {
        if (o.kart.spinOut(1.4, 9)) {
          o.hitsTaken++;
          this.emit('hit', owner, o.kart.x, o.kart.y, o.kart.z, 'bomb', o.id);
        } else this.emit('blocked', owner, o.kart.x, o.kart.y, o.kart.z, 'bomb', o.id);
      }
    }
  }

  private updateEntities(dt: number, racers: Racer[]): void {
    const path = this.layout.path;
    const remove: Entity[] = [];
    for (const e of this.entities) {
      switch (e.kind) {
        case 'rocket': {
          e.life -= dt;
          const tgt = e.target >= 0 ? racers[e.target] : undefined;
          const speed = 58;
          if (tgt && !tgt.finished) {
            const dx = tgt.kart.x - e.x;
            const dz = tgt.kart.z - e.z;
            const d = Math.hypot(dx, dz);
            if (d < 26) e.homing = true;
          }
          if (e.homing && tgt) {
            const dx = tgt.kart.x - e.x;
            const dy = tgt.kart.y + 0.7 - e.y;
            const dz = tgt.kart.z - e.z;
            const d = Math.hypot(dx, dy, dz) || 1;
            e.x += (dx / d) * speed * dt;
            e.y += (dy / d) * speed * dt;
            e.z += (dz / d) * speed * dt;
            e.obj.rotation.set(0, Math.atan2(dx, dz), 0);
          } else {
            // follow the circuit centre line, drifting back to the middle
            e.s = mod(e.s + speed * dt, path.length);
            e.lateral *= Math.exp(-dt * 1.5);
            path.pointAt(e.s, e.lateral, v, 1.0);
            e.obj.rotation.set(0, path.headingAt(e.s), 0);
            e.x = v.x; e.y = v.y; e.z = v.z;
          }
          e.obj.position.set(e.x, e.y, e.z);
          if (this.rand() < 0.8) this.particles.glow.emit({ x: e.x, y: e.y, z: e.z, color: '#ff7a3a', size: 0.7, life: 0.35, spread: 0.8 });
          // collision with any kart but the owner (early life)
          let hit = false;
          for (const o of racers) {
            if (o.respawn > 0 || (o.id === e.owner && e.life > 8)) continue;
            const dx = o.kart.x - e.x;
            const dy = o.kart.y + 0.6 - e.y;
            const dz = o.kart.z - e.z;
            if (dx * dx + dy * dy + dz * dz < 1.9 * 1.9) {
              if (o.kart.spinOut(1.2, 6)) {
                o.hitsTaken++;
                this.emit('hit', e.owner, o.kart.x, o.kart.y, o.kart.z, 'rocket', o.id);
              } else this.emit('blocked', e.owner, o.kart.x, o.kart.y, o.kart.z, 'rocket', o.id);
              this.particles.burst(e.x, e.y, e.z, '#ff5a3a', 40, 14, 0.8, 0.6);
              this.emit('explosion', e.owner, e.x, e.y, e.z, 'rocket');
              hit = true;
              break;
            }
          }
          if (hit || e.life <= 0) remove.push(e);
          break;
        }
        case 'slime':
        case 'oil': {
          e.life -= dt;
          e.safe -= dt;
          if (e.kind === 'oil' && e.life < 2) (e.obj as Mesh).scale.setScalar(Math.max(0.01, e.life / 2) * 1.5);
          if (e.life <= 0) { remove.push(e); break; }
          for (const o of racers) {
            if (o.respawn > 0 || o.kart.ghostTime > 0 || (o.id === e.owner && e.safe > 0)) continue;
            const dx = o.kart.x - e.x;
            const dz = o.kart.z - e.z;
            if (dx * dx + dz * dz < (e.r + 0.6) ** 2 && Math.abs(o.kart.y - e.y) < 1.5 && o.kart.grounded) {
              if (e.kind === 'slime') {
                if (o.kart.spinOut(1.1, 0)) {
                  o.hitsTaken++;
                  this.emit('hit', e.owner, o.kart.x, o.kart.y, o.kart.z, 'slime', o.id);
                } else this.emit('blocked', e.owner, o.kart.x, o.kart.y, o.kart.z, 'slime', o.id);
                this.particles.soft.emit({ x: e.x, y: e.y + 0.5, z: e.z, spread: 6, color: '#5bff4a', size: 0.8, life: 0.7, gravity: 8, count: 20 });
                remove.push(e);
                break;
              } else if (o.kart.slipTime <= 0.1 && o.kart.invulnTime <= 0) {
                if (o.kart.shieldTime > 0) continue;
                o.kart.slipTime = 1.1;
                o.kart.drifting = false;
                this.emit('hit', e.owner, o.kart.x, o.kart.y, o.kart.z, 'oil', o.id);
              }
            }
          }
          break;
        }
        case 'bomb': {
          e.fuse -= dt;
          if (!e.landed) {
            e.vy -= 26 * dt;
            e.x += e.vx * dt;
            e.y += e.vy * dt;
            e.z += e.vz * dt;
            const g = this.physics.groundHeightBelow(e.x, e.y + 1.5, e.z, 3);
            if (g !== null && e.y <= g + 0.5 && e.vy < 0) {
              e.y = g + 0.5;
              e.landed = true;
              e.fuse = Math.min(e.fuse, 0.9);
            }
            e.obj.rotation.x += dt * 8;
          }
          e.obj.position.set(e.x, e.y, e.z);
          const blink = e.fuse < 1 && Math.floor(e.fuse * 12) % 2 === 0;
          e.obj.scale.setScalar(blink ? 1.15 : 1);
          let trigger = e.fuse <= 0 || e.y < -200;
          if (!trigger && e.landed) {
            for (const o of racers) {
              if (o.respawn > 0) continue;
              const dx = o.kart.x - e.x;
              const dz = o.kart.z - e.z;
              if (dx * dx + dz * dz < 2.2 * 2.2 && (o.id !== e.owner || e.fuse < 1.5)) trigger = true;
            }
          }
          if (trigger) {
            this.explode(e.x, e.y, e.z, e.owner, racers);
            remove.push(e);
          }
          break;
        }
        case 'ring': {
          e.life -= dt;
          const k = 1 - e.life / e.max;
          e.mesh.scale.setScalar(0.5 + k * e.r);
          (e.mesh.material as MeshBasicMaterial).opacity = Math.max(0, 1 - k);
          if (e.life <= 0) remove.push(e);
          break;
        }
        case 'bolt': {
          e.life -= dt;
          (e.line.material as LineBasicMaterial).opacity = Math.max(0, e.life / 0.35);
          if (e.life <= 0) remove.push(e);
          break;
        }
      }
    }
    for (const e of remove) this.removeEntity(e);
  }

  private removeEntity(e: Entity): void {
    const i = this.entities.indexOf(e);
    if (i >= 0) this.entities.splice(i, 1);
    if (e.kind === 'ring') {
      this.group.remove(e.mesh);
      (e.mesh.material as MeshBasicMaterial).dispose();
    } else if (e.kind === 'bolt') {
      this.group.remove(e.line);
      e.line.geometry.dispose();
      (e.line.material as LineBasicMaterial).dispose();
    } else {
      this.group.remove(e.obj);
    }
  }

  dispose(): void {
    for (const e of [...this.entities]) this.removeEntity(e);
    this.ringGeo.dispose();
    this.ringMat.dispose();
    this.oilGeo.dispose();
    this.oilMat.dispose();
    this.boltMat.dispose();
    this.group.clear();
  }
}

export { ITEMS };
