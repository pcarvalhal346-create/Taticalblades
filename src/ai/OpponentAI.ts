import { Vector3 } from 'three';
import { TUNING } from '../config/tuning';
import { clamp, lerp, wrapAngle, wrapDelta } from '../core/math';
import type { CombatSystem } from '../combat/CombatSystem';
import { relative } from '../combat/CombatSystem';
import type { Track } from '../track/TrackGenerator';
import { TRAFFIC_SIZE, type TrafficSystem } from '../traffic/TrafficSystem';
import type { Racer } from '../vehicle/Racer';
import type { TrickSystem } from '../vehicle/TrickSystem';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';
import type { Personality } from './personalities';
import type { SpeedProfile } from './SpeedProfile';

export interface AiWorld {
  track: Track; racers: readonly Racer[]; traffic: TrafficSystem;
  physics: VehiclePhysics; combat: CombatSystem; tricks: TrickSystem; profile: SpeedProfile;
  rng: () => number;
  /** Road Rage: não há meta a cumprir, por isso os rivais abrandam ou aceleram para andar com o jogador. */
  pack: boolean;
}
const LANES = [-7.2, -5.4, -3.8, -2.1, -0.4, 1.4, 3.4, 5.2, 7.2];
const THINK = 0.1;

/**
 * Piloto automático que só escreve em `racer.controls`: está sujeito à mesma física,
 * colisões e limites do jogador (sem teletransporte nem velocidade artificial).
 */
export class OpponentAI {
  private think: number;
  private targetD = 0;
  private lane = 0;
  private slow = Infinity;
  private shortcut = -1;
  private wantRamp = true;
  private hunt = 0;
  private target: Racer | null = null;
  private blockT = 0;
  private stuck = 0;
  private readonly aim = new Vector3();

  constructor(readonly racer: Racer, readonly p: Personality, private readonly w: AiWorld) {
    this.think = w.rng() * THINK;
    this.targetD = racer.loc.d;
  }

  step(dt: number): void {
    const r = this.racer;
    const c = r.controls;
    if (r.crashed) { c.nitro = false; c.throttle = 0; c.brake = 0; return; }
    this.think -= dt;
    if (this.think <= 0) { this.think = THINK; this.decide(); }
    this.steer();
    this.pace(dt);
    if (r.airborne && r.airTime > 0.05 && !r.trick && this.wantRamp && this.w.tricks.airLeft(r) > 0.95) {
      c.attackLeft = r.id % 2 === 0; c.attackRight = r.id % 2 === 1;
    }
    this.blockT = Math.max(0, this.blockT - dt);
    c.block = this.blockT > 0 && !r.airborne;
  }

  private decide(): void {
    const r = this.racer;
    const { track, rng } = this.w;
    const { loc } = r;
    const v = Math.max(r.speed, 10);

    // Atalhos: decisão única ao aproximar-se da entrada.
    if (loc.path === 0) {
      for (let k = 0; k < track.shortcuts.length; k++) {
        const ahead = track.forwardDelta(loc.s, track.shortcuts[k]!.from);
        if (ahead > 110 && ahead < 110 + v * THINK * 1.5) {
          this.shortcut = rng() < this.p.daring * 0.55 ? k : -1;
        }
        if (this.shortcut === k && ahead < -45) this.shortcut = -1;
      }
    }

    const line = track.lines[loc.path]!;
    const path = track.paths[loc.path]!;
    const s2 = path.wrapS(loc.s + v * 0.5);
    let base = line[path.wrap(Math.round(s2 / path.ds))]! + (loc.path === 0 ? this.p.bias : 0);

    if (loc.path === 0) {
      for (const ramp of track.def.ramps) {
        if (ramp.path !== 0) continue;
        const d = track.forwardDelta(loc.s, ramp.s);
        if (d > 150 && d < 158) this.wantRamp = rng() < 0.35 + this.p.daring * 0.6;
        if (d > -ramp.length && d < 130 && this.wantRamp) base = ramp.d;
      }
    }
    this.combat();
    const prey = this.hunt > 0 ? this.prey() : null;
    if (prey !== null) base = prey;
    else this.target = null;
    this.hunt -= THINK;

    this.targetD = loc.path === 0 ? this.chooseLane(base) : clamp(base, -path.halfWidth * 0.6, path.halfWidth * 0.6);
  }

  /** Escolhe a posição lateral com menor custo tendo em conta trânsito e motos à frente. */
  private chooseLane(base: number): number {
    const r = this.racer;
    const { track, racers, traffic } = this.w;
    let best = base;
    let bestCost = Infinity;
    this.slow = Infinity;
    let bestSlow = Infinity;
    for (let i = -1; i < LANES.length; i++) {
      const d = i < 0 ? clamp(base, -7.4, 7.4) : LANES[i]!;
      let cost = Math.abs(d - base) * 0.55 + Math.abs(d - r.loc.d) * 0.3 + Math.abs(d - this.lane) * 0.12;
      let slow = Infinity;
      for (const t of traffic.vehicles) {
        const size = TRAFFIC_SIZE[t.kind];
        const ds = wrapDelta(t.s - r.loc.s, track.length);
        const rel = r.speed - t.speed * t.dir;
        if (ds < -size.hl - 2 || ds > Math.max(24, rel * 2.3 + size.hl)) continue;
        const lat = size.hw + 1.05;
        const eta = Math.max(0, ds - size.hl) / Math.max(rel, 1);
        if (Math.abs(d - t.d) < lat) { cost += 30 / (0.25 + eta); slow = Math.min(slow, t.dir > 0 ? t.speed + ds * 0.5 : ds * 0.4); }
        // Mudar de faixa sem atravessar um veículo que está ao lado.
        else if ((r.loc.d - t.d) * (d - t.d) < 0 && eta < 0.9) cost += 26;
      }
      for (const o of racers) {
        if (o === r || o.loc.path !== 0) continue;
        const ds = wrapDelta(o.loc.s - r.loc.s, track.length);
        if (ds < 0.5 || ds > 26) continue;
        const rel = r.speed - o.speed;
        if (Math.abs(d - o.loc.d) < 1.25 && (rel > 0.5 || ds < 5)) cost += o.crashed ? 8 : (5 * (26 - ds)) / 26 + 1.2;
      }
      if (cost < bestCost) { bestCost = cost; best = d; bestSlow = slow; }
    }
    this.slow = bestSlow;
    this.lane = best;
    return best;
  }

  private combat(): void {
    const r = this.racer;
    const { racers, rng, combat } = this.w;
    // Bloqueio: reage à antecipação visível do golpe, com probabilidade de falhar.
    for (const o of racers) {
      if (o === r || o.phase !== 'windup') continue;
      const q = relative(o, r);
      if (q.lat * o.attackSide > 0 && Math.abs(q.lat) < 3 && Math.abs(q.long) < 3 && rng() < this.p.guard * 0.5) this.blockT = 0.45;
    }
    if (!combat.canAct(r) || r.airborne) return;
    for (const side of [-1, 1] as const) {
      const t = combat.target(r, side, racers, TUNING.combat.kick.max - 0.1);
      if (!t) continue;
      const revenge = r.lastAttacker === t && r.lastAttackAge < 4 ? 0.25 : 0;
      if (rng() < this.p.aggression * 0.16 + revenge * this.p.aggression) {
        if (side < 0) r.controls.attackLeft = true;
        else r.controls.attackRight = true;
        return;
      }
    }
    const rest = (this.w.pack ? 1.2 : 2.6) / (0.2 + this.p.aggression);
    if (this.hunt < -rest && rng() < this.p.aggression * (this.w.pack ? 0.2 : 0.1)) this.hunt = 2.8;
  }

  /** Posição ao lado de um rival próximo, para procurar combate. */
  private prey(): number | null {
    const r = this.racer;
    this.target = null;
    let best = Infinity;
    for (const o of this.w.racers) {
      if (o === r || o.crashed || o.invulnerable > 0 || o.loc.path !== r.loc.path) continue;
      const ds = wrapDelta(o.loc.s - r.loc.s, this.w.track.length);
      if (ds < -7 || ds > 18) continue;
      // Em Road Rage o jogador é o alvo preferido, mas não o único.
      const k = Math.abs(ds) + Math.abs(o.loc.d - r.loc.d) - (this.w.pack && o.isPlayer ? 6 : 0);
      if (k < best) { best = k; this.target = o; }
    }
    const o = this.target as Racer | null;
    return o ? clamp(o.loc.d + (r.loc.d > o.loc.d ? 1.35 : -1.35), -7.5, 7.5) : null;
  }

  private steer(): void {
    const r = this.racer;
    const { track, physics } = this.w;
    const v = Math.max(r.speed, 6);
    const L = 7 + v * 0.36;
    const { loc } = r;
    if (loc.path > 0) {
      const p = track.paths[loc.path]!;
      const sc = track.shortcuts[loc.path - 1]!;
      const s = loc.s + L;
      if (s > p.length - 12) track.worldAt(0, sc.to + s - p.length, sc.entryD, this.aim);
      else track.worldAt(loc.path, s, this.targetD, this.aim);
    } else {
      const k = this.shortcut;
      const into = k >= 0 ? track.forwardDelta(track.shortcuts[k]!.from, loc.s) + L : -1;
      if (into > -20 && k >= 0) {
        const sc = track.shortcuts[k]!;
        if (into > 0) track.worldAt(k + 1, Math.min(into, sc.path.length), 0, this.aim);
        else track.worldAt(0, loc.s + L, lerp(this.targetD, sc.entryD, 0.8), this.aim);
      } else track.worldAt(0, loc.s + L, this.targetD, this.aim);
    }
    const want = Math.atan2(this.aim.x - r.x, this.aim.z - r.z);
    const vel = r.speed > 5 ? Math.atan2(r.vx, r.vz) : r.yaw;
    const err = wrapAngle(vel - want);
    const rate = (2 * v * Math.sin(clamp(err, -1.4, 1.4))) / L;
    r.controls.steer = clamp(rate / Math.max(0.12, physics.maxYawRate(r, r.stats.grip)), -1, 1);
  }

  private pace(dt: number): void {
    const r = this.racer;
    const c = r.controls;
    const { profile, track } = this.w;
    const v = r.speed;
    const skill = lerp(0.76, 1, this.p.skill);
    const here = (d: number): number => {
      if (r.loc.path === 0 && this.shortcut >= 0) {
        const into = track.forwardDelta(track.shortcuts[this.shortcut]!.from, r.loc.s) + d;
        if (into > 0) return profile.at(this.shortcut + 1, into);
      }
      return profile.at(r.loc.path, r.loc.s + d);
    };
    let want = Math.min(here(v * 0.12), here(v * 0.35)) * skill;
    if (this.slow < want) want = Math.max(this.slow, 12);
    const t = this.target;
    if (t) {
      // Lado a lado: acompanha a velocidade do alvo em vez de passar por ele sem o tocar.
      const ds = wrapDelta(t.loc.s - r.loc.s, track.length);
      if (ds < 1.2) want = Math.min(want, Math.max(20, t.speed + ds * 1.6));
    } else if (this.w.pack) {
      const p = this.w.racers[0]!;
      const gap = wrapDelta(track.lapDistance(r.loc.path, r.loc.s) - track.lapDistance(p.loc.path, p.loc.s), track.length);
      if (gap > 90 || gap < -140) want = Math.min(want, 34); // Espera que o jogador (re)apareça.
      else if (gap > 4) want = Math.min(want, Math.max(24, p.speed * 0.84));
    }
    const over = v - want;
    c.throttle = over > 0.5 ? 0 : 1;
    c.brake = over > 2 ? clamp(over / 8, 0.2, 1) : 0;
    const clear = this.slow === Infinity && here(v * 1.2) * skill > v + 9 && here(v * 2.2) * skill > v + 3;
    // Histerese: depois de ativado, só larga o nitro se houver mesmo uma curva ou obstáculo.
    if (r.nitroOn) c.nitro = here(v * 0.6) * skill > v - 4 && this.slow > v - 6;
    else c.nitro = clear && r.energy >= Math.max(20, this.p.nitroAt) && v > 28 && !r.airborne;
    this.stuck = v < 5 ? this.stuck + dt : 0;
    if (this.stuck > 2.5) { this.stuck = 0; c.reset = true; }
  }
}
