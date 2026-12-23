import {
  BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Vector3, type Material, type Object3D,
} from 'three';
import type { PaintScheme } from '../config/paint';
import { TUNING } from '../config/tuning';
import { clamp01, damp, smoothstep, TAU } from '../core/math';
import { createRider, type RiderRig } from '../rider/RiderFactory';
import { RiderController } from '../rider/RiderController';
import { MotorcycleFactory, WHEEL_RADIUS, type BikeParts } from './MotorcycleFactory';
import { Racer } from './Racer';
import type { BikeVariant } from './variants';

const _q = new Quaternion(), _v = new Vector3();

/** Representação 3D de um piloto: junta mota e motociclista e lê o estado do Racer (nunca o altera). */
export class BikeView {
  readonly root = new Group();
  /** Pivô no centro de massa para inclinação, mortais e quedas. */
  private readonly tilt = new Group();
  private readonly chassis = new Group();
  private readonly steer = new Group();
  private readonly swing = new Group();
  private readonly frontWheel: Mesh;
  private readonly rearWheel: Mesh;
  private readonly brake: Mesh;
  private readonly detail = new Group();
  private far: Mesh | null = null;
  readonly parts: BikeParts;
  readonly rider: RiderRig;
  private readonly control: RiderController;
  private readonly brakeOn = new MeshBasicMaterial({ color: 0xff3a20, toneMapped: false });
  private readonly brakeOff = new MeshBasicMaterial({ color: 0x7d0d08 });
  private readonly steerAxis: Vector3;
  private spin = 0;
  private yawKick = 0;
  private crashRoll = 0;
  private smoothY = 0;
  private fresh = true;
  private clock = 0;
  private readonly gripL = new Vector3();
  private readonly gripR = new Vector3();
  /** Ponto do escape em espaço-mundo, para partículas e rastros. */
  readonly exhaustWorld = new Vector3();
  readonly tailWorld = new Vector3();

  constructor(variant: BikeVariant, readonly paint: PaintScheme, private readonly material: Material, private readonly lod = Infinity) {
    const p = (this.parts = MotorcycleFactory.create(variant, paint));
    const mesh = (g: BufferGeometry, parent: Object3D): Mesh => {
      const m = new Mesh(g, material);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    this.root.add(this.tilt);
    this.tilt.add(this.detail);
    this.detail.add(this.chassis);
    mesh(p.chassis, this.chassis);
    this.brake = new Mesh(p.brakeLight, this.brakeOff);
    this.chassis.add(this.brake);
    this.steer.position.set(...p.rig.steerPivot);
    mesh(p.steer, this.steer);
    this.chassis.add(this.steer);
    const fa = p.rig.frontAxle, sp = p.rig.steerPivot;
    this.steerAxis = new Vector3(0, sp[1] - fa[1], sp[2] - fa[2]).normalize();
    this.frontWheel = mesh(p.frontWheel, this.steer);
    this.frontWheel.position.set(0, fa[1] - sp[1], fa[2] - sp[2]);
    this.swing.position.set(...p.rig.swingPivot);
    mesh(p.swingarm, this.swing);
    this.chassis.add(this.swing);
    this.rearWheel = mesh(p.rearWheel, this.swing);
    this.rearWheel.position.set(0, p.rig.rearAxle[1] - p.rig.swingPivot[1], p.rig.rearAxle[2] - p.rig.swingPivot[2]);
    this.rider = createRider(paint, material);
    this.chassis.add(this.rider.root);
    this.control = new RiderController(this.rider, p.rig);
  }

  /** Congela a pose atual numa só malha para distâncias grandes (uma draw call). */
  bakeFar(): void {
    if (this.far) return;
    this.root.updateMatrixWorld(true);
    const inv = new Matrix4().copy(this.tilt.matrixWorld).invert();
    const geos: { g: BufferGeometry; m: Matrix4 }[] = [];
    const collect = (o: Object3D): void => {
      if (o instanceof Mesh && o !== this.brake) geos.push({ g: o.geometry as BufferGeometry, m: new Matrix4().multiplyMatrices(inv, o.matrixWorld) });
      for (const c of o.children) if (c !== this.rider.root) collect(c);
    };
    const count = (): number => geos.reduce((n, x) => n + x.g.getAttribute('position').count, 0);
    collect(this.detail);
    // O piloto entra no fim e fica inteiro: as curvas do capacete são feitas de triângulos pequenos.
    const riderFrom = count();
    collect(this.rider.root);
    const total = count();
    const out = new BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['aSurf', 4]] as const) {
      const arr = new Float32Array(total * size);
      let o = 0;
      for (const { g, m } of geos) {
        const src = (g.getAttribute(name) as BufferAttribute).clone();
        if (name === 'position') src.applyMatrix4(m);
        if (name === 'normal') src.transformDirection(m);
        arr.set(src.array as Float32Array, o);
        o += src.array.length;
      }
      out.setAttribute(name, new BufferAttribute(arr, size));
    }
    this.far = new Mesh(dropTinyTriangles(out, 0.0003 * Math.min(1, (this.lod / 75) ** 2), riderFrom), this.material);
    this.far.visible = false;
    this.tilt.add(this.far);
  }

  update(r: Racer, dt: number, cameraPos: Vector3 | null, visible = true, lead = 0): void {
    if (this.fresh) { this.smoothY = r.y; }
    // Filtra micro-desníveis da malha sem atrasar rampas nem saltos.
    this.smoothY = Math.abs(r.y - this.smoothY) > 0.8 || r.airborne ? r.y : damp(this.smoothY, r.y, 32, dt);
    this.root.position.set(r.x + r.vx * lead, this.smoothY + (r.airborne ? r.vy * lead : 0), r.z + r.vz * lead);
    this.root.visible = visible;
    const air = r.trick ? clamp01(r.trickT / TUNING.trick.list[r.trick].time) : 0;
    const ease = smoothstep(0, 1, air);
    const flip = r.trick === 'flip' ? -ease * TAU : 0;
    const spin = r.trick === 'spin' ? ease * TAU : 0;
    const whip = r.trick === 'whip' ? Math.sin(air * Math.PI) : 0;
    this.yawKick = damp(this.yawKick, r.drifting ? -Math.sign(r.steer || 1) * 0.16 * clamp01(Math.abs(r.slip) / 6) : 0, 7, dt);
    this.root.rotation.y = r.yaw + this.yawKick + spin + whip * 0.75;

    this.crashRoll = damp(this.crashRoll, r.crashed ? r.crashSpin * 1.32 : 0, r.crashed ? 9 : 40, dt);
    const wob = r.wobble * Math.sin(r.invulnerable * 40 + (this.clock += dt) * 34) * 0.11;
    // Mortais e whips rodam em torno do centro de massa; a inclinação roda sobre o pneu.
    const com = 0.75;
    const roll = r.lean + wob + this.crashRoll + whip * 0.9;
    this.tilt.rotation.set(-r.pitch + flip, 0, roll, 'ZXY');
    this.tilt.position.set(0, 0, 0);
    if (flip !== 0 || whip !== 0) {
      _v.set(0, com, 0).applyEuler(this.tilt.rotation);
      this.tilt.position.set(-_v.x, com - _v.y, -_v.z);
    } else if (r.pitch > 0.02 && !r.airborne) {
      // Cavalinho/subida: mantém a roda traseira no chão.
      this.tilt.position.y = 0;
    }
    if (r.crashed) this.tilt.position.y += 0.1;

    const susp = r.susp + (r.accelG < 0 ? -r.accelG * 0.0008 : 0);
    this.chassis.position.y = -susp;
    this.chassis.rotation.x = r.airborne ? 0 : (-r.accelG / 34) * 0.035;
    this.spin = (this.spin + ((r.crashed ? r.speed * 0.4 : r.speed) / WHEEL_RADIUS) * dt) % TAU;
    this.frontWheel.rotation.x = this.spin;
    this.rearWheel.rotation.x = this.spin;
    const { rig } = this.parts;
    this.frontWheel.position.y = rig.frontAxle[1] - rig.steerPivot[1] + susp;
    this.swing.rotation.x = -susp * 1.6;
    // Rotação positiva em torno do eixo vertical vira para +x (esquerda).
    const steerAng = r.crashed ? 0.5 * r.crashSpin : (-r.steer * 0.3) / (1 + Math.max(0, r.speed) * 0.05) + (r.drifting ? r.steer * 0.16 : 0) + wob * 0.5;
    this.steer.quaternion.setFromAxisAngle(this.steerAxis, steerAng);
    this.brake.material = r.controls.brake > 0.1 || r.crashed ? this.brakeOn : this.brakeOff;

    const [gx, gy, gz] = rig.grip;
    _q.copy(this.steer.quaternion);
    this.gripL.set(gx, gy, gz).applyQuaternion(_q).add(this.steer.position);
    this.gripR.set(-gx, gy, gz).applyQuaternion(_q).add(this.steer.position);

    const dist2 = cameraPos ? cameraPos.distanceToSquared(this.root.position) : 0;
    const isFar = dist2 > this.lod * this.lod && !r.crashed;
    if (isFar) this.bakeFar();
    this.detail.visible = !isFar;
    if (this.far) this.far.visible = isFar;
    if (!isFar) this.control.update({ racer: r, gripL: this.gripL, gripR: this.gripR }, this.fresh ? 1 : dt);
    this.fresh = false;

    if (r.crashed) this.tumble(r);
    this.root.updateMatrixWorld();
    this.exhaustWorld.set(...rig.exhaust).applyMatrix4(this.chassis.matrixWorld);
    this.tailWorld.set(...rig.tail).applyMatrix4(this.chassis.matrixWorld);
  }

  /** Queda estilizada: o piloto separa-se da mota, dá cambalhotas e desliza. */
  private tumble(r: Racer): void {
    const t = TUNING.physics.crash.duration - r.crashT;
    const { root } = this.rider;
    const arc = Math.max(0, 2.6 * t - 3.6 * t * t);
    const roll = Math.min(t, 1.15);
    root.rotation.set(roll * 6.4, 0, 0);
    _v.set(-r.crashSpin * Math.min(1.1, t * 1.5), 0.72 + arc - Math.min(0.4, t * 0.5), Math.min(2.4, t * 2.6));
    // A mota está deitada: compensa a sua rotação para a trajetória do piloto ser vertical.
    _v.applyAxisAngle(_v.clone().set(0, 0, 1), -this.tilt.rotation.z);
    root.position.copy(_v);
    root.updateMatrix();
  }

  /** Chamado quando o piloto volta à pista. */
  resetPose(): void {
    this.rider.root.rotation.set(0, 0, 0);
    this.crashRoll = 0;
    this.fresh = true;
  }

  dispose(): void {
    const p = this.parts;
    for (const g of [p.chassis, p.steer, p.swingarm, p.frontWheel, p.rearWheel, p.brakeLight]) g.dispose();
    this.far?.geometry.dispose();
    this.rider.dispose();
    this.brakeOn.dispose(); this.brakeOff.dispose();
    this.root.removeFromParent();
  }
}

/** LOD barato: a esta distância os triângulos com poucos cm² (parafusos, perfurações) não ocupam um pixel. */
function dropTinyTriangles(g: BufferGeometry, minArea: number, keepFrom: number): BufferGeometry {
  const p = g.getAttribute('position');
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const keep: number[] = [];
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a);
    if (i >= keepFrom || b.cross(c).length() / 2 > minArea) keep.push(i, i + 1, i + 2);
  }
  const out = new BufferGeometry();
  for (const name of Object.keys(g.attributes)) {
    const src = g.getAttribute(name) as BufferAttribute;
    const arr = new Float32Array(keep.length * src.itemSize);
    keep.forEach((v, k) => { for (let j = 0; j < src.itemSize; j++) arr[k * src.itemSize + j] = src.array[v * src.itemSize + j]!; });
    out.setAttribute(name, new BufferAttribute(arr, src.itemSize));
  }
  g.dispose();
  return out;
}
