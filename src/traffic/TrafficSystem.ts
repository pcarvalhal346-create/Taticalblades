import { TUNING } from '../config/tuning';
import { createRng, mod, wrapDelta } from '../core/math';
import type { EventBus } from '../core/EventBus';
import type { SimEvents } from '../core/simEvents';
import type { Track } from '../track/TrackGenerator';
import type { Racer } from '../vehicle/Racer';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';

export type TrafficKind = 'car' | 'van' | 'truck';
export const TRAFFIC_SIZE: Record<TrafficKind, { hl: number; hw: number; h: number }> = {
  car: { hl: 2.15, hw: 0.92, h: 1.45 },
  van: { hl: 2.7, hw: 1.02, h: 2.3 },
  truck: { hl: 4.6, hw: 1.25, h: 3.4 },
};
export interface TrafficVehicle {
  kind: TrafficKind; s: number; d: number; dir: 1 | -1; speed: number; color: number;
  /** Já contabilizado como "por um triz" pelo jogador nesta passagem. */
  passed: boolean;
}

const T = TUNING.traffic;
const COLORS = [0xf4efe2, 0xd8412f, 0x2c6fbb, 0xf2b632, 0x3c9d8a, 0x9aa4ad, 0x7a3b69];

/**
 * Trânsito civil previsível. Cada faixa tem velocidade única (nunca há ultrapassagens entre civis)
 * e a faixa d = -2,1 está sempre livre: existe sempre uma passagem, a qualquer velocidade.
 */
export class TrafficSystem {
  readonly vehicles: TrafficVehicle[] = [];

  constructor(private readonly track: Track, private readonly events: EventBus<SimEvents>, count: number, seed = 7) {
    const rng = createRng(seed);
    const usable = track.length - T.clearStart - 120;
    for (let i = 0; i < count; i++) {
      const lane = i % 3;
      const dir = lane === 2 ? -1 : 1;
      const s = T.clearStart + ((i + 0.5 + (rng() - 0.5) * 0.5) / count) * usable;
      const roll = rng();
      const kind: TrafficKind = lane === 1 && roll < 0.55 ? 'truck' : roll < 0.6 ? 'car' : 'van';
      this.vehicles.push({
        kind, s, dir,
        d: lane === 0 ? T.lanes.inner : lane === 1 ? T.lanes.outer : T.lanes.oncoming,
        speed: lane === 0 ? T.sameSpeedInner : lane === 1 ? T.sameSpeedOuter : T.oncomingSpeed,
        color: COLORS[Math.floor(rng() * COLORS.length)]!,
        passed: false,
      });
    }
  }

  step(racers: readonly Racer[], physics: VehiclePhysics, dt: number): void {
    for (const v of this.vehicles) {
      v.s = mod(v.s + v.speed * v.dir * dt, this.track.length);
      const size = TRAFFIC_SIZE[v.kind];
      for (const r of racers) {
        if (r.loc.path !== 0 || r.finished) continue;
        const ds = wrapDelta(r.loc.s - v.s, this.track.length);
        const reach = size.hl + 1;
        if (r.isPlayer) this.nearMiss(v, r, ds, size.hw);
        if (Math.abs(ds) > reach || r.crashed) continue;
        const dd = r.loc.d - v.d;
        const lat = size.hw + 0.38;
        if (Math.abs(dd) > lat) continue;
        const roof = this.track.groundY(0, r.loc.s, r.loc.d) + size.h * 0.8;
        if (r.y > roof) continue;
        this.collide(v, r, ds, dd, reach, lat, physics);
      }
    }
  }

  private collide(v: TrafficVehicle, r: Racer, ds: number, dd: number, reach: number, lat: number, physics: VehiclePhysics): void {
    const rel = r.speed - v.speed * v.dir;
    const penSide = lat - Math.abs(dd);
    const penLong = reach - Math.abs(ds);
    const rx = -Math.cos(r.yaw), rz = Math.sin(r.yaw);
    const side = dd >= 0 ? 1 : -1;
    // Raspão lateral: empurra para fora em vez de provocar queda.
    if (penSide < 0.42 || penSide < penLong * 0.35 && penSide < 0.6) {
      r.x += rx * side * penSide; r.z += rz * side * penSide;
      const vn = (r.vx * rx + r.vz * rz) * side;
      if (vn < 1.5) { const j = 1.5 - vn; r.vx += rx * side * j; r.vz += rz * side * j; }
      r.vx *= 0.985; r.vz *= 0.985;
      if (r.wobble < 0.3) { r.wobble = 0.6; this.events.emit('bump', { racer: r, other: null, impact: 6 }); }
      return;
    }
    if (rel > TUNING.physics.trafficCrashSpeed) {
      const lastHit = r.lastAttackAge < TUNING.combat.creditWindow ? r.lastAttacker : null;
      physics.crash(r, 'traffic');
      if (r.crashed) {
        if (lastHit) { lastHit.takedowns++; this.events.emit('takedown', { attacker: lastHit, target: r }); }
      }
      // Desvia o corpo para fora do veículo para não ficar preso nele.
      r.vx = r.vx * 0.45 + rx * side * 5; r.vz = r.vz * 0.45 + rz * side * 5;
      r.x += rx * side * penSide; r.z += rz * side * penSide;
      return;
    }
    const target = v.speed * v.dir * (ds < 0 ? 0.92 : 1.05);
    r.vx = Math.sin(r.yaw) * target; r.vz = Math.cos(r.yaw) * target;
    if (r.wobble < 0.2) { r.wobble = 0.5; this.events.emit('bump', { racer: r, other: null, impact: Math.abs(rel) }); }
  }

  private nearMiss(v: TrafficVehicle, r: Racer, ds: number, hw: number): void {
    if (ds < -12 || ds > 14) { v.passed = false; return; }
    if (v.passed || ds < 0 || r.crashed) return;
    v.passed = true;
    const gap = Math.abs(r.loc.d - v.d) - hw;
    if (gap < 1.35 && r.speed - v.speed * v.dir > 16) this.events.emit('nearMiss', { racer: r });
  }
}
