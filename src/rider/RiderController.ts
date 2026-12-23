import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { TUNING } from '../config/tuning';
import { clamp, clamp01, damp, smoothstep } from '../core/math';
import type { BikeRig } from '../vehicle/MotorcycleFactory';
import type { Racer } from '../vehicle/Racer';
import { BODY, type RiderRig } from './RiderFactory';
import { basisQuat, solveTwoBone } from './ik';

const C = TUNING.combat;
const _v = new Vector3(), _w = new Vector3(), _pole = new Vector3(), _inv = new Matrix4(), _e = new Euler();
const _q = new Quaternion(), _qt = new Quaternion(), _up = new Vector3(), _fw = new Vector3();

export interface RiderInput {
  racer: Racer;
  /** Punhos no referencial do chassis (já com a direção aplicada). */
  gripL: Vector3; gripR: Vector3;
}

/** Animação 100% procedural: mistura poses por pesos e resolve braços e pernas por IK. */
export class RiderController {
  private crouch = 0.4; private brake = 0; private hang = 0; private stand = 0;
  private block = 0; private jerk = 0; private punch = 0; private kick = 0; private side = 1;
  private superman = 0; private whip = 0; private time = 0; private crash = 0;

  constructor(private readonly rig: RiderRig, private readonly bike: BikeRig) {
    rig.root.position.set(bike.seat[0], bike.seat[1] + 0.1, bike.seat[2]);
  }

  update(input: RiderInput, dt: number): void {
    const { racer: r } = input;
    this.time += dt;
    const v = Math.max(0, r.speed);
    const fast = smoothstep(38, 72, v) * (r.nitroOn ? 1 : 0.8);
    const D = (cur: number, to: number, k: number): number => damp(cur, to, k, dt);
    const idle = r.phase === 'idle' || r.phase === 'block';
    this.crouch = D(this.crouch, idle ? clamp(0.32 + fast * 0.68 + r.load * 0.08, 0, 1) : 0.28, 5);
    this.brake = D(this.brake, clamp01(-r.accelG / 22), 9);
    this.hang = D(this.hang, r.airborne ? 0 : clamp(r.lean / TUNING.physics.lean.max, -1, 1), 6);
    this.stand = D(this.stand, r.airborne ? 0.75 : clamp01(r.susp * 3), r.airborne ? 6 : 10);
    this.block = D(this.block, r.phase === 'block' ? 1 : 0, 18);
    this.jerk = D(this.jerk, r.phase === 'stagger' ? r.staggerSide * (1 - r.phaseT / C.stagger) : 0, 16);
    this.superman = D(this.superman, r.trick === 'superman' && r.trickT < TUNING.trick.list.superman.time * 0.8 ? 1 : 0, 10);
    this.whip = D(this.whip, r.trick === 'whip' || r.trick === 'spin' || r.trick === 'flip' ? 1 : 0, 8);
    this.crash = D(this.crash, r.crashed ? 1 : 0, r.crashed ? 14 : 30);

    // Curva do golpe: recua na antecipação (leitura clara) e estica na janela ativa.
    let ext = 0;
    if (r.phase === 'windup') ext = -smoothstep(0, C[r.attack].windup, r.phaseT) * 0.55;
    else if (r.phase === 'active') ext = -0.55 + 1.55 * smoothstep(0, C[r.attack].active * 0.55, r.phaseT);
    else if (r.phase === 'recover') ext = 1 - smoothstep(0, C[r.attack].recover, r.phaseT);
    const attacking = ext !== 0;
    if (attacking) this.side = r.attackSide;
    this.punch = attacking && r.attack === 'punch' ? ext : D(this.punch, 0, 20);
    this.kick = attacking && r.attack === 'kick' ? ext : D(this.kick, 0, 20);
    this.pose(input);
  }

  private pose({ racer: r, gripL, gripR }: RiderInput): void {
    const { rig, bike } = this;
    const c = this.crouch * (1 - this.brake * 0.6);
    const lean = this.hang;
    const buzz = Math.sin(this.time * 47) * 0.0015 * clamp01(r.speed / 40);
    const strikeLean = Math.max(0, Math.abs(this.punch) + Math.abs(this.kick)) * (this.punch + this.kick) * 0.18;
    // side = +1 é direita = -x.
    const sx = -this.side;

    rig.root.position.set(
      bike.seat[0] - lean * 0.085 - this.jerk * 0.06,
      bike.seat[1] + 0.09 + this.stand * 0.13 - c * 0.012 + buzz + this.superman * 0.2,
      bike.seat[2] - c * 0.05 - this.brake * -0.03 + this.superman * -0.12,
    );
    const pitch = 0.5 + c * 0.55 - this.brake * 0.2 - this.block * 0.12 + this.superman * 0.35 - this.stand * 0.1;
    // Rotação em z positiva inclina o tronco para -x (direita).
    const roll = lean * 0.2 + this.jerk * 0.5 + strikeLean * this.side - this.kick * this.side * 0.22;
    const yaw = -lean * 0.12 - this.punch * this.side * 0.4;
    rig.torso.quaternion.setFromEuler(_e.set(pitch, yaw, roll, 'YZX'));
    // A cabeça compensa a inclinação e olha para dentro da curva.
    rig.head.quaternion.setFromEuler(_e.set(-pitch * 0.8 + 0.05 + this.crash * 0.4, -lean * 0.42 - (Math.abs(this.punch) + Math.abs(this.kick)) * this.side * 0.45, -roll * 0.8 - lean * 0.28, 'YXZ'));
    rig.torso.updateMatrix();
    _inv.copy(rig.torso.matrix).invert();

    this.arm(1, gripL, sx > 0);
    this.arm(-1, gripR, sx < 0);
    this.leg(1, sx > 0, lean);
    this.leg(-1, sx < 0, lean);
  }

  private arm(s: 1 | -1, grip: Vector3, attacker: boolean): void {
    const { rig } = this;
    const upper = s > 0 ? rig.upperL : rig.upperR;
    const fore = s > 0 ? rig.foreL : rig.foreR;
    const hand = s > 0 ? rig.handL : rig.handR;
    // O pulso fica ligeiramente atrás e acima do punho.
    _v.copy(grip).sub(rig.root.position);
    _v.y += 0.022; _v.z -= 0.03;
    if (attacker && this.punch !== 0) {
      const p = this.punch;
      if (p < 0) _v.lerp(_w.set(s * 0.33, 0.36, -0.12), -p * 1.6);
      else _v.lerp(_w.set(s * 0.82, 0.36, 0.2), p);
    }
    if (this.block > 0.01) _v.lerp(_w.set(s * (s === -this.side ? 0.3 : 0.24), 0.52, 0.34), this.block * (s > 0 === this.side < 0 ? 1 : 0.0));
    if (this.crash > 0.01) _v.lerp(_w.set(s * (0.4 + 0.1 * Math.sin(this.time * 9)), 0.62 + 0.12 * Math.cos(this.time * 8 + s), 0.12), this.crash);
    _v.applyMatrix4(_inv);
    _pole.set(s * 0.95, -0.35, -0.45).transformDirection(_inv);
    solveTwoBone(upper, fore, BODY.upperArm, BODY.foreArm, _v, _pole);
    // Mão alinhada com o punho: eixo x horizontal, dedos para a frente.
    const free = attacker ? Math.min(1, Math.abs(this.punch) * 1.5) : this.block * (s > 0 === this.side < 0 ? 1 : 0);
    hand.quaternion.identity();
    if (free < 0.6 && this.crash < 0.5) {
      _q.copy(rig.torso.quaternion).multiply(upper.quaternion).multiply(fore.quaternion);
      basisQuat(_up.set(0, -0.1, 1), _fw.set(0, -1, -0.1), _qt);
      hand.quaternion.copy(_q.invert().multiply(_qt)).slerp(_q.identity(), free);
    }
  }

  private leg(s: 1 | -1, attacker: boolean, lean: number): void {
    const { rig, bike } = this;
    const thigh = s > 0 ? rig.thighL : rig.thighR;
    const shin = s > 0 ? rig.shinL : rig.shinR;
    const boot = s > 0 ? rig.bootL : rig.bootR;
    _v.set(s * (bike.peg[0] + 0.03), bike.peg[1] + 0.07, bike.peg[2] - 0.035).sub(rig.root.position);
    if (attacker && this.kick !== 0) {
      const k = this.kick;
      if (k < 0) _v.lerp(_w.set(s * 0.22, -0.12, 0.12), -k * 1.6);
      else _v.lerp(_w.set(s * 0.86, -0.04, 0.12), k);
    }
    if (this.superman > 0.01) _v.lerp(_w.set(s * 0.13, 0.12, -0.84), this.superman);
    if (this.whip > 0.01 && s > 0) _v.lerp(_w.set(0.5, -0.35, -0.2), this.whip * 0.4);
    if (this.crash > 0.01) _v.lerp(_w.set(s * 0.26, -0.5 + 0.14 * Math.sin(this.time * 10 + s * 2), 0.28 * s), this.crash);
    // Joelho interior abre para dentro da curva.
    const open = clamp01(-s * lean) * 1.15;
    _pole.set(s * (0.3 + open), 0.45, 1 - open * 0.45);
    if (this.superman > 0.4) _pole.set(s * 0.2, -1, 0.2);
    solveTwoBone(thigh, shin, BODY.thigh, BODY.shin, _v, _pole);
    _q.copy(thigh.quaternion).multiply(shin.quaternion);
    const free = attacker ? clamp01(Math.abs(this.kick)) : 0;
    basisQuat(_up.set(0, -1, 0.12), _fw.set(s * 0.14, 0.12, 1), _qt);
    boot.quaternion.copy(_q.invert().multiply(_qt)).slerp(_q.identity(), Math.max(free, this.superman * 0.7, this.crash));
  }
}
