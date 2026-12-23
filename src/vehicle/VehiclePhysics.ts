import { TUNING } from '../config/tuning';
import type { EventBus } from '../core/EventBus';
import { approach, clamp, clamp01, damp, lerp, wrapAngle } from '../core/math';
import type { CrashCause, SimEvents } from '../core/simEvents';
import type { Track } from '../track/TrackGenerator';
import { makeFrame } from '../track/TrackPath';
import type { Racer } from './Racer';

const P = TUNING.physics;

/** Controlador arcade em espaço-mundo, com passo fixo. Jogador e rivais usam exatamente o mesmo código. */
export class VehiclePhysics {
  /** 0..1 — ajuda a manter a mota alinhada com a estrada quando não há direção. Só para o jogador. */
  playerAssist = 0.6;
  private readonly frame = makeFrame();

  constructor(private readonly track: Track, private readonly events: EventBus<SimEvents>) {}

  surface(r: Racer): { grip: number; vmax: number } {
    if (r.loc.path === 0) return this.track.surfaceAt(0, r.loc.d) === 'dirt' ? P.surface.runoff : P.surface.asphalt;
    return P.surface[this.track.surfaceAt(r.loc.path, r.loc.d)];
  }

  /** Velocidade angular máxima sustentável à velocidade atual (usada também pela IA). */
  maxYawRate(r: Racer, grip: number): number {
    const v = Math.max(r.speed, 0);
    const low = clamp01(v / 7);
    return Math.min(P.maxYawRate, (P.lateralAccel * grip) / Math.max(v, 6)) * low;
  }

  place(r: Racer, path: number, s: number, d: number, speed: number): void {
    const f = this.track.paths[path]!.frameAt(s, this.frame);
    r.loc.path = path; r.loc.index = Math.round(f.s / this.track.paths[path]!.ds); r.loc.s = f.s; r.loc.d = d;
    r.x = f.x + f.rx * d; r.z = f.z + f.rz * d;
    r.y = this.track.groundY(path, f.s, d);
    r.yaw = f.yaw; r.yawRate = 0;
    r.vx = Math.sin(f.yaw) * speed; r.vz = Math.cos(f.yaw) * speed; r.vy = 0;
    r.speed = speed; r.slip = 0; r.climb = 0; r.lean = 0; r.pitch = 0; r.steer = 0;
    r.airborne = false; r.airTime = 0; r.trick = null; r.drifting = false; r.driftTime = 0; r.wobble = 0;
  }

  crash(r: Racer, cause: CrashCause): void {
    if (r.crashed || r.invulnerable > 0 || r.finished) return;
    if (cause !== 'takedown' && r.shield > 0) {
      // O escudo absorve uma queda e transforma-a num abanão.
      r.shield = 0; r.wobble = 1; r.invulnerable = 1;
      r.vx *= 0.6; r.vz *= 0.6;
      this.events.emit('bump', { racer: r, other: null, impact: 14 });
      return;
    }
    r.crashT = P.crash.duration;
    r.crashSpin = r.slip >= 0 ? 1 : -1;
    r.crashes++;
    r.phase = 'idle'; r.drifting = false; r.trick = null; r.nitroLevel = -1;
    r.vy = Math.max(r.vy, 4.5); r.airborne = true; r.airTime = 0; r.airSpecial = false;
    this.events.emit('crash', { racer: r, cause });
  }

  respawn(r: Racer): void {
    // A faixa livre nunca tem trânsito, por isso é sempre um ponto de regresso seguro.
    const d = r.loc.path === 0 ? TUNING.traffic.lanes.free : 0;
    this.place(r, r.loc.path, r.loc.s, d, P.crash.respawnSpeed);
    r.crashT = 0; r.health = r.stats.health; r.invulnerable = P.crash.invulnerable;
    r.phase = 'idle'; r.cooldown = 0.6;
    this.events.emit('respawn', { racer: r });
  }

  step(r: Racer, dt: number): void {
    r.invulnerable = Math.max(0, r.invulnerable - dt);
    if (r.crashed) { this.stepCrash(r, dt); return; }
    const c = r.controls;
    if (c.reset) { c.reset = false; this.respawn(r); return; }

    const stagger = r.phase === 'stagger' ? 0.55 : 1;
    const want = clamp(c.steer, -1, 1) * stagger;
    const back = Math.abs(want) < Math.abs(r.steer) || want * r.steer < 0;
    const turnIn = lerp(P.steerRate, P.steerRateFast, clamp01(r.speed / P.vmax));
    r.steer = approach(r.steer, want, (back ? P.steerReturnRate : turnIn) * dt);

    const f = this.track.paths[r.loc.path]!.frameAt(r.loc.s, this.frame);
    const surf = this.surface(r);
    const grip = r.stats.grip * surf.grip;
    const v0 = r.speed;

    if (!r.airborne) this.drift(r, dt);

    // Direção: a taxa de guinada segue o pedido com inércia.
    let maxRate = this.maxYawRate(r, grip);
    if (r.drifting) maxRate *= P.drift.yawBonus;
    if (c.brake > 0.2) maxRate *= P.brakeTurnBonus;
    let rate = r.airborne ? r.steer * P.air.yawControl : r.steer * maxRate;
    if (r.isPlayer && this.playerAssist > 0 && !r.airborne && !r.drifting && r.speed > 8) {
      rate = this.assist(r, rate, maxRate, wrapAngle(f.yaw - r.yaw), f.curv);
    }
    r.yawRate = damp(r.yawRate, rate, P.yawResponse, dt);
    r.yaw = wrapAngle(r.yaw - r.yawRate * dt);

    if (r.airborne) this.air(r, f.curv, dt);
    else this.drive(r, surf.vmax, dt);

    r.x += r.vx * dt;
    r.z += r.vz * dt;
    this.track.locate(r.x, r.z, r.loc);
    this.barrier(r);
    this.vertical(r, dt);

    // Suspensão e pose visuais.
    r.accelG = damp(r.accelG, (r.speed - v0) / dt, 9, dt);
    r.suspVel += (-r.susp * 190 - r.suspVel * 15) * dt;
    r.susp = clamp(r.susp + r.suspVel * dt, -0.12, 0.2);
    r.wobble = Math.max(0, r.wobble - dt * 1.6);
    const latG = (r.yawRate * r.speed) / P.lateralAccel;
    const leanT = clamp(latG * 0.86 + r.steer * 0.16, -1.15, 1.15) * P.lean.max * (r.airborne ? 0.35 : r.drifting ? 0.82 : 1);
    r.lean = damp(r.lean, leanT, P.lean.response, dt);
    const slope = r.airborne ? Math.atan2(r.vy, Math.max(r.speed, 12)) * 0.55 : Math.atan2(r.climb, Math.max(r.speed, 6));
    const wheelie = !r.airborne && c.throttle > 0.7 && r.accelG > 9 ? clamp((r.accelG - 9) * 0.012, 0, r.nitroOn ? 0.24 : 0.14) : 0;
    r.pitch = damp(r.pitch, slope + wheelie - clamp01(-r.accelG / 40) * 0.09, r.airborne ? 4 : 11, dt);
    this.gearbox(r, dt);
    r.topSpeed = Math.max(r.topSpeed, r.speed);
  }

  /**
   * Ajuda de direção: acompanha a curvatura, realinha quando se larga a tecla e retira autoridade
   * quando a mota já aponta demasiado para fora. Nunca ultrapassa a aderência disponível.
   */
  private assist(r: Racer, rate: number, maxRate: number, roadErr: number, curv: number): number {
    const A = P.assist, k = this.playerAssist;
    // roadErr > 0: a mota aponta para a direita da estrada (yaw menor que o da estrada).
    const limit = Math.min(A.maxAngle, A.lateral / r.speed);
    const away = roadErr * Math.sign(rate);
    const fade = 1 - k * clamp01((away - limit * 0.35) / (limit * 0.65));
    const idle = 1 - clamp01(Math.abs(r.steer) * 1.6);
    const align = Math.abs(roadErr) < 0.95 ? -roadErr * A.align * k * idle : 0;
    return clamp(rate * fade + curv * r.speed * A.curveFollow * k + align, -maxRate, maxRate);
  }

  private drift(r: Racer, dt: number): void {
    const c = r.controls;
    const D = P.drift;
    if (!r.drifting) {
      if (c.drift && r.speed > D.minSpeed && Math.abs(r.steer) > 0.25) { r.drifting = true; r.driftTime = 0; }
    } else {
      r.driftTime += dt;
      if (!c.drift || r.speed < D.minSpeed * 0.8) {
        r.drifting = false;
        if (r.driftTime > 0.35) this.events.emit('drift', { racer: r, seconds: r.driftTime });
      }
    }
  }

  private drive(r: Racer, surfVmax: number, dt: number): void {
    const c = r.controls;
    const nitro = r.nitroOn ? TUNING.nitro.levels[r.nitroLevel]! : null;
    const base = r.stats.vmax / P.vmax;
    const top = (nitro ? nitro.vmax * lerp(1, base, 0.5) : r.stats.vmax) * surfVmax;
    const v = Math.max(0, r.speed);
    const thrust = r.stats.accel * lerp(P.launch.from, 1, clamp01(v / P.launch.full)) * (nitro ? lerp(1.2, nitro.accel, clamp01(v / P.launch.nitroFull)) : 1);
    const throttle = nitro ? 1 : c.throttle;
    r.load = damp(r.load, throttle, 10, dt);
    const sin = Math.sin(r.yaw), cos = Math.cos(r.yaw);
    // direita = (-cos, sin)
    let vF = r.vx * sin + r.vz * cos;
    let vR = -r.vx * cos + r.vz * sin;
    const before = Math.hypot(vF, vR);
    const gripRate = r.drifting ? P.drift.gripRate : P.gripRate;
    vR *= Math.exp(-gripRate * dt);
    if (r.drifting) vR = clamp(vR, -before * Math.sin(P.drift.maxSlip), before * Math.sin(P.drift.maxSlip));
    const lost = before - Math.hypot(vF, vR);
    if (vF > 1) vF += lost * (r.drifting ? P.drift.speedKeep : P.speedKeep);
    const ratio = vF / top;
    vF += (throttle * thrust - thrust * ratio * Math.abs(ratio) * (ratio > 1 ? 1.15 : throttle > 0 ? 1 : 0.35)) * dt;
    if (throttle < 0.05) vF -= P.coastDecel * dt * Math.sign(vF);
    if (r.drifting) vF -= P.drift.decel * dt;
    if (c.brake > 0) vF = vF > 0 ? Math.max(0, vF - r.stats.brake * c.brake * dt) : Math.max(-6, vF - 8 * c.brake * dt);
    vF -= P.gravity * P.slopeFactor * clamp(r.climb / Math.max(r.speed, 10), -0.3, 0.3) * dt;
    r.vx = sin * vF - cos * vR;
    r.vz = cos * vF + sin * vR;
    r.speed = vF;
    r.slip = vR;
  }

  private air(r: Racer, curv: number, dt: number): void {
    // No ar a trajetória acompanha suavemente a curvatura da estrada para aterrar sempre em pista.
    const turn = -(curv * r.speed * P.air.curveAssist + r.yawRate * 0.8) * dt;
    const cos = Math.cos(turn), sin = Math.sin(turn);
    const vx = r.vx * cos + r.vz * sin;
    r.vz = -r.vx * sin + r.vz * cos;
    r.vx = vx;
    r.yaw = wrapAngle(r.yaw - curv * r.speed * P.air.curveAssist * dt);
    r.speed = r.vx * Math.sin(r.yaw) + r.vz * Math.cos(r.yaw);
    r.slip = -r.vx * Math.cos(r.yaw) + r.vz * Math.sin(r.yaw);
    r.load = damp(r.load, 0.35 + r.controls.throttle * 0.4, 6, dt);
  }

  private vertical(r: Racer, dt: number): void {
    const g = this.track.groundY(r.loc.path, r.loc.s, r.loc.d);
    if (!r.airborne) {
      if (r.y - g > P.air.launchGap) {
        const ramp = this.track.rampAt(r.loc.path, r.loc.s - 4, r.loc.d);
        r.airborne = true; r.airTime = 0; r.launchY = r.y;
        r.airSpecial = ramp?.special ?? false;
        r.vy = clamp(r.climb, 0, P.air.maxLaunch);
        if (r.drifting) r.drifting = false;
        this.events.emit('jump', { racer: r, special: r.airSpecial });
      } else {
        const climb = (g - r.y) / dt;
        r.climb = damp(r.climb, clamp(climb, -30, 30), 45, dt);
        r.y = g;
      }
      return;
    }
    r.airTime += dt;
    r.vy -= P.gravity * dt;
    r.y += r.vy * dt;
    if (r.y > g || r.vy > 0) return;
    this.land(r, g);
  }

  private land(r: Racer, ground: number): void {
    const impact = -r.vy;
    r.y = ground; r.vy = 0; r.airborne = false; r.climb = 0;
    if (r.crashed) return;
    const trick = r.trick;
    const spec = trick ? TUNING.trick.list[trick] : null;
    const failed = spec !== null && r.trickT < spec.time * 0.82;
    r.suspVel += clamp(impact * 0.22, 0, 3.2);
    if (failed) {
      r.vx *= TUNING.trick.failSpeed; r.vz *= TUNING.trick.failSpeed; r.wobble = 1;
    } else if (spec) {
      const k = 1 + TUNING.trick.landBonusSpeed / Math.max(r.speed, 20);
      r.vx *= k; r.vz *= k; r.tricksLanded++;
    }
    r.trick = null;
    this.events.emit('land', { racer: r, airTime: r.airTime, impact, trick, failed });
  }

  private barrier(r: Racer): void {
    const path = this.track.paths[r.loc.path]!;
    const f = path.frameAt(r.loc.s, this.frame);
    const m = P.barrier.margin;
    const over = r.loc.d < 0 ? -r.loc.d - (f.limL - m) : r.loc.d - (f.limR - m);
    if (over <= 0) return;
    const side = r.loc.d < 0 ? -1 : 1;
    r.x -= f.rx * side * over;
    r.z -= f.rz * side * over;
    r.loc.d -= side * over;
    const nx = f.rx * side, nz = f.rz * side;
    const vn = r.vx * nx + r.vz * nz;
    if (vn <= 0) return;
    r.vx -= nx * vn * (1 + P.barrier.bounce);
    r.vz -= nz * vn * (1 + P.barrier.bounce);
    const keep = 1 - Math.min(0.42, vn * P.barrier.speedLoss);
    r.vx *= keep; r.vz *= keep;
    if (!r.crashed) {
      r.yaw = wrapAngle(r.yaw + wrapAngle(f.yaw - r.yaw) * P.barrier.align);
      if (vn > 1.5) {
        r.wobble = Math.max(r.wobble, clamp01(vn / 14));
        this.events.emit('barrier', { racer: r, impact: vn, side });
      }
      const recentlyHit = r.lastAttackAge < TUNING.combat.creditWindow;
      if (vn > P.barrier.crashNormal * (recentlyHit ? 0.45 : 1)) this.crash(r, 'barrier');
    }
  }

  private stepCrash(r: Racer, dt: number): void {
    const v = Math.hypot(r.vx, r.vz);
    const nv = Math.max(0, v - (r.airborne ? 5 : P.crash.slideDecel) * dt);
    if (v > 0.01) { r.vx *= nv / v; r.vz *= nv / v; }
    r.speed = nv; r.slip = 0; r.steer = 0; r.load = 0; r.lean = damp(r.lean, 0, 3, dt);
    r.x += r.vx * dt; r.z += r.vz * dt;
    this.track.locate(r.x, r.z, r.loc);
    this.barrier(r);
    this.vertical(r, dt);
    r.rpm = damp(r.rpm, 0.15, 4, dt);
    r.crashT -= dt;
    if (r.crashT <= 0) this.respawn(r);
  }

  private gearbox(r: Racer, dt: number): void {
    const g = P.gears;
    const v = Math.max(0, r.speed);
    if (r.gear < g.length - 1 && v > g[r.gear]!) {
      r.gear++; r.rpm = 0.55;
      this.events.emit('gear', { racer: r, up: true });
    } else if (r.gear > 1 && v < g[r.gear - 1]! - 5) {
      r.gear--;
      this.events.emit('gear', { racer: r, up: false });
    }
    const lo = g[r.gear - 1]! * 0.72;
    const hi = r.gear === g.length - 1 ? 97 : g[r.gear]!;
    r.rpm = damp(r.rpm, clamp(0.2 + 0.8 * ((v - lo) / (hi - lo)) + (r.drifting ? 0.12 : 0), 0.16, 1.05), 16, dt);
  }
}
