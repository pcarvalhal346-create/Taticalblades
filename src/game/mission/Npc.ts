import { distance, forwardX, forwardZ, hasLineOfSight, turnTowards, yawTowards, type Solid, type Vec2 } from './geometry';
import type { NpcSpawn } from './level';
import type { NavGrid } from './navigation';
import { GUARD_PERCEPTION, TARGET_PERCEPTION, seesPoint, visibility, type PerceptionConfig, type Subject } from './perception';
import type { Reaction } from './knives';

/**
 * NPC awareness states (Phase M1):
 *  patrol      – following patrol points
 *  suspicious  – stopped, turning toward something seen or heard
 *  investigate – walking to the last stimulus
 *  search      – looking around at the stimulus
 *  return      – walking back to the patrol route
 *  alerted     – detection full: raises the alarm (the simulation then
 *                starts the alert phase and sends everyone hunting)
 *  spotting    – detection full, frozen for the player's counter window
 *  subdued     – being taken down (frozen)
 *  stunned     – disarmed: reeling for a few seconds, then raises the alarm
 *  down        – out of the mission (eliminated or neutralised)
 */
export type NpcState = 'patrol' | 'suspicious' | 'investigate' | 'search' | 'return' | 'alerted' | 'spotting' | 'subdued' | 'stunned' | 'down';
/** Compound-wide alert phase (Phase M3). */
export type AlertPhase = 'normal' | 'caution' | 'alert';
export type StimulusKind = 'sight' | 'noise' | 'body';

/** Game-balance tuning (not real-world values). */
export const NPC_TUNING = {
  walkSpeed: 1.3,
  investigateSpeed: 2.1,
  turnRate: 3.2,
  detectRate: 1.5,
  alarmedMultiplier: 1.4,
  decayRate: 0.25,
  decayDelay: 1,
  suspiciousAt: 0.2,
  /** Seconds a suspicious NPC waits without new evidence. */
  suspiciousHold: 2.5,
  /** Peak detection that makes a suspicious NPC go and look. */
  investigateAt: 0.4,
  searchTime: 4,
  noiseSuspicion: 0.22,
  bodySightDistance: 12,
  radius: 0.35,
  /** Escorts re-plan their path to the leader this often (s) and keep up at this speed. */
  followRepath: 0.6,
  followSpeed: 1.7,
  /** Seconds a disarmed guard reels before raising the alarm. */
  stunTime: 3.2,
  /** Detection shown when the stun starts; it fills to 1 as the stun runs out. */
  stunDetection: 0.6,
} as const;

/** Things an NPC needs from the world each step. */
export interface NpcWorld {
  solids: readonly Solid[];
  nav: NavGrid;
  player: Subject;
  /** Downed NPCs others may discover. */
  bodies: ReadonlyArray<{ id: string; x: number; z: number }>;
  /** Caution and alert make every NPC more perceptive. */
  phase: AlertPhase;
}

export interface NpcStepResult {
  spotted: boolean;
  bodyFound: string | null;
  alerted: boolean;
}

export class Npc {
  readonly id: string;
  readonly role: NpcSpawn['role'];
  readonly name: string;
  readonly perception: PerceptionConfig;
  x: number;
  z: number;
  yaw: number;
  state: NpcState = 'patrol';
  /** 0…1; reaching 1 raises the alarm. */
  detection = 0;
  /** Current walking speed (m/s), for animation. */
  speed = 0;
  /** Seen the player or a body this mission: more perceptive from then on. */
  alarmed = false;
  stimulus: Vec2 | null = null;
  stimulusKind: StimulusKind = 'sight';
  /** Latest visibility of the player (0…1). */
  seeing = 0;
  downKind: 'eliminate' | 'neutralize' | null = null;
  /** How the figure falls (presentation). */
  downReaction: Reaction = 'slump';
  /** The last move came from behind (fall direction). */
  hitFromBehind = true;
  /** Simulation time when the NPC went down. */
  downAt = 0;
  /** Guards carry a baton until disarmed. */
  armed: boolean;
  /** Simulation time of the disarm (−1 = never). */
  disarmedAt = -1;
  /** Stun time left while 'stunned'. */
  stunLeft = 0;
  /** Recovered from a stun and raised the alarm. */
  recovered = false;
  /** Body hidden in a hide spot (out of the mission's sight). */
  hidden = false;
  /** Body being carried by the player. */
  carried = false;
  /** Escort: the NPC this one stays with (set by the simulation from `spawn.follow`). */
  leader: Npc | null = null;

  private peak = 0;
  private sinceSeen = Infinity;
  private stateTime = 0;
  private patrolIndex = 0;
  private waitLeft: number;
  private path: Vec2[] = [];
  private pathIndex = 0;
  private searchYaw = 0;
  private readonly noticedBodies = new Set<string>();
  private readonly legCache = new Map<number, Vec2[] | null>();
  private repathIn = 0;

  constructor(readonly spawn: NpcSpawn) {
    this.id = spawn.id;
    this.role = spawn.role;
    this.name = spawn.name;
    this.perception = spawn.role === 'target' ? TARGET_PERCEPTION : GUARD_PERCEPTION;
    const first = spawn.patrol[0];
    this.x = first.x;
    this.z = first.z;
    const next = spawn.patrol[1];
    this.yaw = first.look ?? (next ? yawTowards(next.x - first.x, next.z - first.z) : 0);
    this.waitLeft = first.wait;
    this.armed = spawn.role === 'guard';
  }

  /** Can still act and be taken down. */
  get active(): boolean {
    return this.state !== 'down' && this.state !== 'subdued' && this.state !== 'alerted';
  }

  get isDown(): boolean {
    return this.state === 'down';
  }

  get stunned(): boolean {
    return this.state === 'stunned';
  }

  /**
   * The routine stop this NPC is at or heading to, for the HUD once intel
   * reveals it: null for escorts and NPCs off their routine.
   */
  get routineStop(): { index: number; label: string; arrived: boolean } | null {
    if (this.leader || (this.state !== 'patrol' && this.state !== 'return')) return null;
    const p = this.spawn.patrol[this.patrolIndex];
    return { index: this.patrolIndex, label: p.label ?? '', arrived: this.state === 'patrol' && this.waitLeft > 0 };
  }

  subdue(): void {
    this.state = 'subdued';
    this.speed = 0;
    this.detection = 0;
    this.seeing = 0;
  }

  takeDown(kind: 'eliminate' | 'neutralize', time: number, reaction: Reaction = kind === 'eliminate' ? 'collapse' : 'slump', fromBehind = true): void {
    this.state = 'down';
    this.downKind = kind;
    this.downReaction = reaction;
    this.hitFromBehind = fromBehind;
    this.downAt = time;
    this.speed = 0;
    this.detection = 0;
  }

  /** The weapon is taken: the guard reels for `NPC_TUNING.stunTime`, then raises the alarm. */
  disarm(time: number): void {
    this.state = 'stunned';
    this.armed = false;
    this.disarmedAt = time;
    this.stunLeft = NPC_TUNING.stunTime;
    this.hitFromBehind = false;
    this.speed = 0;
    this.seeing = 0;
    this.detection = NPC_TUNING.stunDetection;
  }

  /** Detection is full: freeze while the player has a counter window. */
  spot(): void {
    this.state = 'spotting';
    this.speed = 0;
    this.detection = 1;
  }

  /**
   * The alarm is up: go to the player's last known position, more perceptive.
   * Detection restarts so the player gets a chance to break line of sight.
   */
  hunt(x: number, z: number, nav: NavGrid): void {
    if (this.state === 'down' || this.state === 'subdued' || this.state === 'stunned') return;
    this.alarmed = true;
    this.detection = 0;
    this.sinceSeen = Infinity;
    this.peak = 1;
    this.stimulus = { x, z };
    this.stimulusKind = 'sight';
    this.startPath(x, z, 'investigate', nav);
  }

  /** A sound at (x, z) audible within `radius` (halved through walls). */
  hear(x: number, z: number, radius: number, solids: readonly Solid[]): boolean {
    if (!this.active || radius <= 0 || this.state === 'stunned' || this.state === 'spotting') return false;
    if (this.state === 'suspicious' || this.state === 'investigate') return false;
    const d = distance(this.x, this.z, x, z);
    const clear = hasLineOfSight(this.x, this.z, 1.2, x, z, 1.2, solids);
    if (d > (clear ? radius : radius * 0.5)) return false;
    this.detection = Math.max(this.detection, NPC_TUNING.noiseSuspicion);
    this.setStimulus(x, z, 'noise');
    this.enter('suspicious');
    return true;
  }

  step(dt: number, world: NpcWorld): NpcStepResult {
    const result: NpcStepResult = { spotted: false, bodyFound: null, alerted: false };
    if (!this.active) {
      this.speed = 0;
      return result;
    }
    const t = NPC_TUNING;
    this.stateTime += dt;
    if (this.state === 'stunned') {
      this.speed = 0;
      this.stunLeft = Math.max(0, this.stunLeft - dt);
      this.detection = t.stunDetection + (1 - t.stunDetection) * (1 - this.stunLeft / t.stunTime);
      if (this.stunLeft <= 0) {
        this.detection = 1;
        this.state = 'alerted';
        this.recovered = true;
        result.alerted = true;
      }
      return result;
    }
    if (this.state === 'spotting') {
      this.speed = 0;
      this.yaw = turnTowards(this.yaw, yawTowards(world.player.x - this.x, world.player.z - this.z), t.turnRate * dt);
      return result;
    }
    const observer = { x: this.x, z: this.z, yaw: this.yaw };
    const wary = this.alarmed || world.phase !== 'normal';

    // --- Sight of the player
    const v = visibility(observer, world.player, world.solids, this.perception, wary ? 1.2 : 1);
    this.seeing = v;
    if (v > 0) {
      this.detection = Math.min(1, this.detection + v * t.detectRate * (wary ? t.alarmedMultiplier : 1) * dt);
      this.sinceSeen = 0;
      this.peak = Math.max(this.peak, this.detection);
      if (this.detection >= t.suspiciousAt) {
        this.setStimulus(world.player.x, world.player.z, 'sight');
        if (this.state !== 'suspicious') {
          result.spotted = true;
          this.alarmed = true;
          this.enter('suspicious');
        } else this.stateTime = 0;
      }
    } else {
      this.sinceSeen += dt;
      if (this.sinceSeen > t.decayDelay) this.detection = Math.max(0, this.detection - t.decayRate * dt);
    }
    if (this.detection >= 1) {
      this.state = 'alerted';
      this.speed = 0;
      result.alerted = true;
      return result;
    }

    // --- Bodies
    for (const body of world.bodies) {
      if (this.noticedBodies.has(body.id)) continue;
      if (!seesPoint(observer, body.x, body.z, 0.3, world.solids, this.perception, t.bodySightDistance)) continue;
      this.noticedBodies.add(body.id);
      this.alarmed = true;
      this.peak = 1;
      this.setStimulus(body.x, body.z, 'body');
      this.enter('suspicious');
      result.bodyFound = body.id;
      break;
    }

    // --- Behaviour
    switch (this.state) {
      case 'patrol':
        this.patrol(dt, world);
        break;
      case 'suspicious':
        this.speed = 0;
        if (this.stimulus) this.yaw = turnTowards(this.yaw, yawTowards(this.stimulus.x - this.x, this.stimulus.z - this.z), t.turnRate * dt);
        if (this.stateTime > t.suspiciousHold && v === 0) {
          if (this.stimulus && (this.peak >= t.investigateAt || this.stimulusKind !== 'sight')) this.startPath(this.stimulus.x, this.stimulus.z, 'investigate', world.nav);
          else this.startReturn(world.nav);
        }
        break;
      case 'investigate':
        if (this.followPath(dt, t.investigateSpeed)) {
          this.searchYaw = this.yaw;
          this.enter('search');
        }
        break;
      case 'search':
        this.speed = 0;
        this.yaw = turnTowards(this.yaw, this.searchYaw + Math.sin(this.stateTime * 1.4) * 1.2, t.turnRate * dt);
        if (this.stateTime > t.searchTime * (world.phase === 'alert' ? 2 : 1)) this.startReturn(world.nav);
        break;
      case 'return':
        if (this.followPath(dt, t.walkSpeed)) {
          this.peak = this.detection;
          this.waitLeft = this.spawn.patrol[this.patrolIndex].wait;
          this.enter('patrol');
        }
        break;
      default:
        break;
    }
    return result;
  }

  private patrol(dt: number, world: NpcWorld): void {
    if (this.leader) {
      this.escort(dt, world);
      return;
    }
    const points = this.spawn.patrol;
    const here = points[this.patrolIndex];
    if (this.waitLeft > 0 || points.length === 1) {
      this.speed = 0;
      this.waitLeft -= dt;
      if (here.look !== undefined) this.yaw = turnTowards(this.yaw, here.look, NPC_TUNING.turnRate * 0.5 * dt);
      if (this.waitLeft > 0 || points.length === 1) return;
      // Leave for the next point.
      const leg = this.patrolIndex;
      this.patrolIndex = (this.patrolIndex + 1) % points.length;
      const next = points[this.patrolIndex];
      if (!this.legCache.has(leg)) this.legCache.set(leg, world.nav.findPath(here.x, here.z, next.x, next.z));
      this.path = this.legCache.get(leg)?.slice() ?? [{ x: next.x, z: next.z }];
      this.pathIndex = 0;
    }
    if (this.followPath(dt, NPC_TUNING.walkSpeed)) this.waitLeft = points[this.patrolIndex].wait || 0.001;
  }

  /** Where an escort stands: behind and to the side of its leader. */
  private escortSlot(): Vec2 {
    const l = this.leader!;
    const d = this.spawn.follow?.distance ?? 2;
    const fx = forwardX(l.yaw);
    const fz = forwardZ(l.yaw);
    // right = forward rotated −90° about Y.
    return { x: l.x - fx * d * 0.8 - fz * d * 0.6, z: l.z - fz * d * 0.8 + fx * d * 0.6 };
  }

  /**
   * Escort: keep to the slot next to the leader, scanning around while it
   * stands still. Once the leader is down the escort holds its ground.
   */
  private escort(dt: number, world: NpcWorld): void {
    const l = this.leader!;
    if (!l.active) {
      this.speed = 0;
      return;
    }
    const slot = this.escortSlot();
    const gap = distance(this.x, this.z, slot.x, slot.z);
    const far = gap > 0.9;
    this.repathIn -= dt;
    if (far && this.repathIn <= 0) {
      this.repathIn = NPC_TUNING.followRepath;
      this.path = world.nav.findPath(this.x, this.z, slot.x, slot.z) ?? [];
      this.pathIndex = 0;
    }
    if (far && this.pathIndex < this.path.length) {
      // Catch up briskly when left behind (the leader turned or walked off).
      const speed = gap > 2.5 ? NPC_TUNING.investigateSpeed : l.speed > 0 ? Math.max(NPC_TUNING.walkSpeed, Math.min(NPC_TUNING.followSpeed, l.speed * 1.2)) : NPC_TUNING.walkSpeed;
      this.followPath(dt, speed);
      return;
    }
    this.speed = 0;
    // Walk alongside; while the leader stands still, watch its flank and
    // sweep slowly toward its back (the slot is on the leader's right).
    const target = l.speed > 0 ? l.yaw : l.yaw - Math.PI / 2 + Math.sin(this.stateTime * 0.8) * 1.2;
    this.yaw = turnTowards(this.yaw, target, NPC_TUNING.turnRate * 0.5 * dt);
  }

  private startPath(x: number, z: number, state: NpcState, nav: NavGrid): void {
    this.path = nav.findPath(this.x, this.z, x, z) ?? [];
    this.pathIndex = 0;
    this.enter(state);
  }

  private startReturn(nav: NavGrid): void {
    if (this.leader?.active) {
      const slot = this.escortSlot();
      this.startPath(slot.x, slot.z, 'return', nav);
      return;
    }
    const p = this.spawn.patrol[this.patrolIndex];
    this.startPath(p.x, p.z, 'return', nav);
  }

  /** Walk along the current path. Returns true on arrival. */
  private followPath(dt: number, speed: number): boolean {
    let budget = speed * dt;
    this.speed = 0;
    while (this.pathIndex < this.path.length && budget > 0) {
      const p = this.path[this.pathIndex];
      const dx = p.x - this.x;
      const dz = p.z - this.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-3) this.yaw = turnTowards(this.yaw, yawTowards(dx, dz), NPC_TUNING.turnRate * 1.5 * dt);
      if (d <= budget) {
        this.x = p.x;
        this.z = p.z;
        budget -= d;
        this.pathIndex++;
      } else {
        this.x += (dx / d) * budget;
        this.z += (dz / d) * budget;
        budget = 0;
      }
      this.speed = speed;
    }
    return this.pathIndex >= this.path.length;
  }

  private setStimulus(x: number, z: number, kind: StimulusKind): void {
    // Evidence ranks: a body outranks sight, sight outranks noise.
    const rank = { noise: 0, sight: 1, body: 2 } as const;
    if (this.stimulus && this.state === 'suspicious' && rank[kind] < rank[this.stimulusKind]) return;
    this.stimulus = { x, z };
    this.stimulusKind = kind;
  }

  private enter(state: NpcState): void {
    if (state === 'suspicious' && this.state !== 'suspicious') this.peak = Math.max(this.peak, this.detection);
    this.state = state;
    this.stateTime = 0;
  }
}
