import { TUNING } from '../config/tuning';
import type { EventBus } from '../core/EventBus';
import { clamp } from '../core/math';
import type { SimEvents } from '../core/simEvents';
import type { AttackKind, Racer } from '../vehicle/Racer';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';

const C = TUNING.combat;
const B = TUNING.physics.bike;

/** Posição de `b` relativa a `a` no referencial de `a`. */
export function relative(a: Racer, b: Racer): { long: number; lat: number; dy: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const s = Math.sin(a.yaw), c = Math.cos(a.yaw);
  return { long: dx * s + dz * c, lat: -dx * c + dz * s, dy: b.y - a.y };
}

/** Combate lateral: antecipação → janela ativa → recuperação. Nunca bloqueia a condução. */
export class CombatSystem {
  constructor(private readonly events: EventBus<SimEvents>, private readonly physics: VehiclePhysics) {}

  canAct(r: Racer): boolean {
    return !r.crashed && !r.finished && r.phase === 'idle' && r.cooldown <= 0;
  }

  /** Alvo mais próximo ao alcance do lado indicado. */
  target(r: Racer, side: -1 | 1, all: readonly Racer[], range: number = C.magnetRange): Racer | null {
    let best: Racer | null = null;
    let score = Infinity;
    for (const o of all) {
      if (o === r || o.crashed || o.invulnerable > 0) continue;
      const q = relative(r, o);
      const lat = q.lat * side;
      if (lat < 0.2 || lat > range || Math.abs(q.long) > C.reachLong + 1 || Math.abs(q.dy) > 1.4) continue;
      const k = lat + Math.abs(q.long);
      if (k < score) { score = k; best = o; }
    }
    return best;
  }

  attack(r: Racer, side: -1 | 1, all: readonly Racer[]): void {
    if (!this.canAct(r) || r.airborne) return;
    const t = this.target(r, side, all);
    const gap = t ? Math.abs(relative(r, t).lat) : 9;
    const finisher = r.chain >= 2;
    const kind: AttackKind = finisher || (gap > C.punch.max && gap < C.magnetRange) ? 'kick' : 'punch';
    r.phase = 'windup'; r.phaseT = 0; r.attack = kind; r.attackSide = side; r.attackHit = false;
    this.events.emit('attack', { racer: r, kind, side });
  }

  step(all: readonly Racer[], dt: number): void {
    for (const r of all) this.stepRacer(r, all, dt);
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) this.contact(all[i]!, all[j]!);
  }

  private stepRacer(r: Racer, all: readonly Racer[], dt: number): void {
    r.cooldown = Math.max(0, r.cooldown - dt);
    r.blockCooldown = Math.max(0, r.blockCooldown - dt);
    r.sinceHit += dt; r.lastAttackAge += dt; r.phaseT += dt;
    r.chainT = Math.max(0, r.chainT - dt);
    if (r.chainT <= 0) r.chain = 0;
    if (r.crashed) { r.controls.attackLeft = r.controls.attackRight = false; return; }
    if (r.sinceHit > C.regenDelay) r.health = Math.min(r.stats.health, r.health + C.regenRate * dt);
    // No ar, os botões de ataque são manobras (TrickSystem), mas um golpe já iniciado termina.
    if (!r.airborne) {
      if (r.controls.attackLeft) this.attack(r, -1, all);
      if (r.controls.attackRight) this.attack(r, 1, all);
      r.controls.attackLeft = r.controls.attackRight = false;
    }

    if (!r.airborne && r.phase === 'idle' && r.controls.block && r.blockCooldown <= 0) { r.phase = 'block'; r.phaseT = 0; }
    if (r.phase === 'block' && (!r.controls.block || r.phaseT > C.block.maxHold)) {
      r.phase = 'idle'; r.blockCooldown = C.block.cooldown;
    }
    if (r.phase === 'stagger' && r.phaseT > C.stagger) { r.phase = 'idle'; r.phaseT = 0; }
    if (r.phase !== 'windup' && r.phase !== 'active' && r.phase !== 'recover') return;

    const spec = C[r.attack];
    if (r.phase === 'windup') {
      this.magnet(r, all, dt);
      if (r.phaseT >= spec.windup) { r.phase = 'active'; r.phaseT = 0; }
    }
    if (r.phase === 'active') {
      if (!r.attackHit) this.strike(r, all);
      if (r.phaseT >= spec.active) { r.phase = 'recover'; r.phaseT = 0; }
    } else if (r.phase === 'recover' && r.phaseT >= spec.recover) {
      r.phase = 'idle'; r.phaseT = 0; r.cooldown = C.cooldown;
    }
  }

  /** Aproximação lateral ligeira ao alvo durante a antecipação, para o golpe ser fluido. */
  private magnet(r: Racer, all: readonly Racer[], dt: number): void {
    const t = this.target(r, r.attackSide, all);
    if (!t) return;
    const q = relative(r, t);
    // Iguala a velocidade do alvo para o golpe não falhar por passarem um pelo outro.
    const along = clamp((t.speed - r.speed) * 1.5 + q.long * 5, -24, 24) * dt;
    r.vx += Math.sin(r.yaw) * along; r.vz += Math.cos(r.yaw) * along;
    const gap = Math.abs(q.lat) - 1.25;
    if (gap <= 0) return;
    const a = C.magnet * clamp(gap, 0, 1) * r.attackSide * dt;
    r.vx += -Math.cos(r.yaw) * a * 2.2;
    r.vz += Math.sin(r.yaw) * a * 2.2;
  }

  private strike(r: Racer, all: readonly Racer[]): void {
    const spec = C[r.attack];
    for (const t of all) {
      if (t === r || t.crashed || t.invulnerable > 0 || t.finished) continue;
      const q = relative(r, t);
      const lat = q.lat * r.attackSide;
      if (lat < spec.min || lat > spec.max || Math.abs(q.long) > C.reachLong || Math.abs(q.dy) > 1.2) continue;
      r.attackHit = true;
      this.resolve(r, t, spec.damage * (r.chain >= 2 ? 1.35 : 1), spec.push);
      return;
    }
  }

  private resolve(a: Racer, t: Racer, base: number, push: number): void {
    const blocked = t.phase === 'block';
    const counter = blocked && t.phaseT < C.block.perfectWindow;
    const dmg = base * a.stats.damage * a.damageScale * (blocked ? 1 - C.block.reduction : 1);
    const dirX = -Math.cos(a.yaw) * a.attackSide;
    const dirZ = Math.sin(a.yaw) * a.attackSide;
    if (counter) {
      this.stagger(a, -a.attackSide as -1 | 1);
      a.vx -= dirX * push * 0.7; a.vz -= dirZ * push * 0.7;
      a.lastAttacker = t; a.lastAttackAge = 0;
    } else {
      const k = blocked ? 0.35 : 1;
      t.vx += dirX * push * k; t.vz += dirZ * push * k;
      if (!blocked) this.stagger(t, a.attackSide);
    }
    if (!blocked) { a.chain++; a.chainT = C.chainWindow + 0.6; }
    this.events.emit('hit', { attacker: a, target: t, kind: a.attack, blocked, counter });
    this.damage(a, t, dmg);
  }

  private stagger(r: Racer, side: -1 | 1): void {
    r.phase = 'stagger'; r.phaseT = 0; r.staggerSide = side; r.wobble = Math.max(r.wobble, 0.55);
  }

  damage(a: Racer, t: Racer, amount: number): void {
    t.health -= amount; t.sinceHit = 0;
    t.lastAttacker = a; t.lastAttackAge = 0;
    if (t.health <= 0) this.takedown(a, t);
  }

  takedown(a: Racer, t: Racer): void {
    if (t.crashed) return;
    this.physics.crash(t, 'takedown');
    if (!t.crashed) return;
    a.takedowns++;
    this.events.emit('takedown', { attacker: a, target: t });
  }

  /** Contacto mota-mota: separação suave e abalroamento quando a velocidade lateral é alta. */
  private contact(a: Racer, b: Racer): void {
    if (a.crashed || b.crashed || a.loc.path !== b.loc.path) return;
    const q = relative(a, b);
    if (Math.abs(q.long) > B.halfLength * 2 || Math.abs(q.lat) > B.halfWidth * 2.1 || Math.abs(q.dy) > 1.2) return;
    const ghost = a.invulnerable > 0 || b.invulnerable > 0;
    const side = q.lat >= 0 ? 1 : -1;
    const rx = -Math.cos(a.yaw), rz = Math.sin(a.yaw);
    const pen = B.halfWidth * 2.1 - Math.abs(q.lat);
    const push = pen * 0.5 * side * (ghost ? 0.15 : 0.6);
    a.x -= rx * push; a.z -= rz * push;
    b.x += rx * push; b.z += rz * push;
    if (ghost) return;
    const va = a.vx * rx + a.vz * rz;
    const vb = b.vx * rx + b.vz * rz;
    const closing = (va - vb) * side;
    if (closing > 0) {
      const j = closing * 0.75;
      a.vx -= rx * j * side; a.vz -= rz * j * side;
      b.vx += rx * j * side; b.vz += rz * j * side;
    }
    if (Math.abs(q.lat) < 0.3 && Math.abs(q.long) > 1.2) {
      // Toque traseiro: quem vem atrás ajusta-se à velocidade de quem vai à frente.
      const [rear, front] = q.long > 0 ? [a, b] : [b, a];
      const dv = rear.speed - front.speed;
      if (dv > 0) {
        rear.vx -= Math.sin(rear.yaw) * dv * 0.5; rear.vz -= Math.cos(rear.yaw) * dv * 0.5;
        front.vx += Math.sin(front.yaw) * dv * 0.25; front.vz += Math.cos(front.yaw) * dv * 0.25;
      }
    }
    if (closing > B.ramSpeed && a.sinceHit > 0.35 && b.sinceHit > 0.35) {
      // O agressor é quem leva mais velocidade lateral na direção do outro.
      const aLeads = va * side > -vb * side;
      const [att, tgt] = aLeads ? [a, b] : [b, a];
      tgt.wobble = Math.max(tgt.wobble, 0.5);
      this.events.emit('hit', { attacker: att, target: tgt, kind: 'ram', blocked: tgt.phase === 'block', counter: false });
      this.damage(att, tgt, closing * C.ramDamage * att.damageScale * (tgt.phase === 'block' ? 0.3 : 1));
    }
  }
}
