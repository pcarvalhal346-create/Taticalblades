import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DoubleSide,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import type { AssetLibrary } from '../assets/AssetLibrary';
import { CharacterRig } from '../characters/CharacterRig';
import type { CharacterDef } from '../characters/roster';
import type { KartPhysics } from './KartPhysics';
import { damp, lerp } from '../utils/math';

/** Seat placement per kart chassis (kart space: +Z forward, metres). Tuned visually. */
export const KART_SEATS: Record<string, { z: number; y: number; scale: number }> = {
  kart_nitro_jack: { z: -0.32, y: 0.36, scale: 0.78 },
  kart_luna_volt: { z: -0.3, y: 0.36, scale: 0.78 },
  kart_rocco: { z: -0.25, y: 0.42, scale: 0.86 },
  kart_gizmo: { z: -0.3, y: 0.42, scale: 0.8 },
  kart_captain_fang: { z: -0.05, y: 0.5, scale: 0.8 },
  kart_vex: { z: 0.0, y: 0.72, scale: 0.8 },
  kart_blaze: { z: -0.2, y: 0.42, scale: 0.8 },
  kart_doom_kid: { z: -0.35, y: 0.33, scale: 0.8 },
};

interface WheelRef {
  node: Object3D;
  front: boolean;
  baseY: number;
  spinSign: number;
  side: number;
}

const up = new Vector3(0, 1, 0);
const tmpV = new Vector3();
const tmpQ = new Quaternion();
const tmpQ2 = new Quaternion();

let shadowTex: CanvasTexture | null = null;
function blobShadowTexture(): CanvasTexture {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  shadowTex = new CanvasTexture(c);
  return shadowTex;
}

/**
 * Visual kart: Meshy chassis + independently rotating/steering wheel nodes
 * (split from the Meshy mesh offline), seated rigged driver, shield/ghost
 * looks. Reads KartPhysics each frame with interpolation between fixed steps.
 */
export class KartVisual {
  readonly root = new Group();
  private readonly tilt = new Group();
  private readonly body: Object3D;
  private readonly wheels: WheelRef[] = [];
  readonly rig: CharacterRig | null;
  private readonly driver: Object3D;
  private readonly shield: Mesh;
  private readonly blob: Mesh;
  private readonly materials: Material[] = [];
  private readonly bodyMaterials: MeshStandardMaterial[] = [];
  private ghostOn = false;
  private shockOn = false;
  readonly exhaust: Vector3[] = [];
  readonly rearWheels: Vector3[] = [];
  private readonly upNow = new Vector3(0, 1, 0);
  private squash = 0;
  /** Previous / current physics state for interpolation. */
  private prev = { x: 0, y: 0, z: 0, h: 0 };
  private curr = { x: 0, y: 0, z: 0, h: 0 };

  constructor(readonly character: CharacterDef, assets: AssetLibrary, readonly isPlayer: boolean) {
    this.root.add(this.tilt);
    // chassis (materials cloned per kart so ghost/flash effects stay local)
    this.body = assets.instance(character.kartAsset);
    this.body.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.material = Array.isArray(m.material) ? m.material.map((x) => this.own(x)) : this.own(m.material);
      m.castShadow = true;
      if (!o.name.startsWith('wheel_') && !(o.parent?.name ?? '').startsWith('wheel_')) {
        for (const mm of Array.isArray(m.material) ? m.material : [m.material]) {
          const std = mm as MeshStandardMaterial;
          if (std.isMeshStandardMaterial) {
            std.userData.baseColor = std.color.clone();
            this.bodyMaterials.push(std);
          }
        }
      }
    });
    this.tilt.add(this.body);
    this.body.updateMatrixWorld(true);
    // wheels: nodes named wheel_* (from split-kart-wheels.mjs or the placeholder)
    const inv = this.tilt.matrixWorld.clone().invert();
    this.body.traverse((o) => {
      if (!o.name.startsWith('wheel_')) return;
      const wp = o.getWorldPosition(new Vector3()).applyMatrix4(inv);
      // axle = node's local Z; find which kart-space X sign it maps to for the spin direction
      const axle = new Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new Quaternion()));
      this.wheels.push({ node: o, front: wp.z > 0, baseY: o.position.y, spinSign: axle.x >= 0 ? 1 : -1, side: wp.x > 0 ? 1 : -1 });
      o.rotation.order = 'YZX';
      if (wp.z < 0) this.rearWheels.push(new Vector3(wp.x, 0.05, wp.z));
    });
    if (this.rearWheels.length === 0) this.rearWheels.push(new Vector3(-0.7, 0.05, -0.8), new Vector3(0.7, 0.05, -0.8));
    this.exhaust.push(new Vector3(-0.35, 0.45, -1.15), new Vector3(0.35, 0.45, -1.15));

    // driver
    const seat = KART_SEATS[character.kartAsset] ?? { z: -0.25, y: 0.4, scale: 0.8 };
    this.driver = assets.instance(character.characterAsset);
    this.driver.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map((x) => this.own(x)) : this.own(m.material);
    });
    this.driver.scale.multiplyScalar(seat.scale);
    const rig = new CharacterRig(this.driver);
    if (rig.valid) {
      rig.seat();
      this.rig = rig;
      // put the hips on the seat
      this.driver.position.set(0, seat.y - rig.hipsHeight * 1 + 0.05, seat.z);
    } else {
      this.rig = null;
      this.driver.position.set(0, seat.y - 0.35, seat.z);
    }
    this.tilt.add(this.driver);

    // shield bubble
    this.shield = new Mesh(
      new SphereGeometry(1.75, 24, 16),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
        uniforms: { color: { value: new Color('#6fb7ff') }, time: { value: 0 } },
        vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
        fragmentShader: `uniform vec3 color; uniform float time; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0-abs(dot(vN,vV)),2.5); float hex = 0.5+0.5*sin(time*6.0+vN.y*20.0); gl_FragColor = vec4(color*(f*1.6+0.08*hex), f*0.9+0.05); }`,
      }),
    );
    this.shield.position.y = 0.8;
    this.shield.visible = false;
    this.root.add(this.shield);

    // soft blob shadow (always on; real shadows add on top on medium/high)
    this.blob = new Mesh(new PlaneGeometry(2.6, 3.2), new MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false }));
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.position.y = 0.04;
    this.blob.renderOrder = 1;
    this.root.add(this.blob);
  }

  private own(m: Material): Material {
    const c = m.clone();
    this.materials.push(c);
    return c;
  }

  /** Garage paint job: tints the chassis (null restores the Meshy texture colours). */
  setPaint(tint: string | null): void {
    const c = new Color(tint ?? '#ffffff');
    for (const m of this.bodyMaterials) {
      const base = m.userData.baseColor as Color | undefined;
      if (base) m.color.copy(base).multiply(c);
    }
  }

  /** Snap interpolation state (after placing/respawning). */
  snap(k: KartPhysics): void {
    this.prev = { x: k.x, y: k.y, z: k.z, h: k.heading };
    this.curr = { ...this.prev };
  }

  /** Call after every fixed physics step. */
  pushState(k: KartPhysics): void {
    this.prev = this.curr;
    this.curr = { x: k.x, y: k.y, z: k.z, h: k.heading };
  }

  /** Per render frame. `alpha` = interpolation factor between the last two steps. */
  update(k: KartPhysics, dt: number, alpha: number, time: number): void {
    const p = this.prev;
    const c = this.curr;
    const x = lerp(p.x, c.x, alpha);
    const y = lerp(p.y, c.y, alpha);
    const z = lerp(p.z, c.z, alpha);
    let dh = c.h - p.h;
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    const h = p.h + dh * alpha;
    this.root.position.set(x, y, z);
    // orientation: heading about world up, then tilt to the (smoothed) ground normal
    this.upNow.set(k.nx, k.ny, k.nz).normalize();
    tmpQ.setFromUnitVectors(up, this.upNow);
    tmpQ2.setFromAxisAngle(up, h + k.spinAngle + k.driftVisualYaw);
    this.root.quaternion.copy(tmpQ).multiply(tmpQ2);
    // body roll/pitch/suspension squash + trick flip
    this.squash = damp(this.squash, k.suspension, 20, dt);
    this.tilt.rotation.set(k.bodyPitch + (k.trick ? -k.trickSpin : 0), 0, -k.bodyRoll, 'YXZ');
    this.tilt.position.y = -this.squash * 0.18 + (k.grounded ? 0 : 0.05);
    this.tilt.scale.set(1 + this.squash * 0.08, 1 - this.squash * 0.12, 1 + this.squash * 0.08);
    // wheels
    for (const w of this.wheels) {
      const steer = w.front ? k.steerVisual : 0;
      w.node.rotation.y = steer;
      w.node.rotation.z = k.wheelSpin * w.spinSign;
      const roll = k.bodyRoll * w.side * 0.25;
      w.node.position.y = w.baseY + (k.grounded ? roll : -0.04);
    }
    // driver
    this.rig?.update(dt, k.lastSteer, Math.min(1, Math.abs(k.speed) / 30), !k.grounded);
    // shield / ghost / invulnerable blink
    this.shield.visible = k.shieldTime > 0;
    if (this.shield.visible) {
      (this.shield.material as ShaderMaterial).uniforms.time!.value = time;
      this.shield.scale.setScalar(1 + Math.sin(time * 8) * 0.03);
    }
    const ghost = k.ghostTime > 0;
    if (ghost !== this.ghostOn) {
      this.ghostOn = ghost;
      for (const m of this.materials) {
        m.transparent = ghost;
        m.opacity = ghost ? 0.38 : 1;
        m.depthWrite = !ghost;
        m.needsUpdate = true;
      }
    }
    const blink = k.invulnTime > 0 && k.spinTime <= 0 && k.shieldTime <= 0 && !ghost;
    this.tilt.visible = !blink || Math.floor(time * 16) % 2 === 0;
    // electric shock tint (only touched on state changes)
    const shocked = k.shockTime > 0;
    if (shocked !== this.shockOn) {
      this.shockOn = shocked;
      for (const m of this.materials) {
        const std = m as MeshStandardMaterial;
        if (!std.isMeshStandardMaterial) continue;
        if (shocked) {
          std.userData.emissiveBase ??= std.emissive.clone();
          std.emissive.setRGB(0.4, 0.4, 0.05);
        } else if (std.userData.emissiveBase) std.emissive.copy(std.userData.emissiveBase as Color);
      }
    }
    this.blob.visible = k.grounded || y - k.y < 3;
  }

  /** Kart-space point → world (for particles). */
  toWorld(local: Vector3, out: Vector3): Vector3 {
    this.root.updateMatrixWorld();
    return out.copy(local).applyMatrix4(this.root.matrixWorld);
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
    this.shield.geometry.dispose();
    (this.shield.material as Material).dispose();
    this.blob.geometry.dispose();
    (this.blob.material as Material).dispose();
  }
}

export { tmpV as _tmpV };
