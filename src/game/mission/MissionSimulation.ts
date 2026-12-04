import { angleDiff, castRay, circleOverlapsRect, clamp, distance, forwardX, forwardZ, moveCircle, pointInRect, turnTowards, wrapAngle, yawTowards, type Circle, type Solid, type Vec2 } from './geometry';
import { resolveKnife, type KnifeDefinition, type MoveContext, type MoveOutcome, type ResolvedMove } from './knives';
import { CROUCH_CLEARANCE, HEAD_CLEARANCE, type IntelDefinition, type LevelDefinition } from './level';
import { NavGrid } from './navigation';
import { Npc, NPC_TUNING, type AlertPhase } from './Npc';
import { lightAt, noiseRadius, type Gait, type Stance } from './perception';
import { approachContext, movesFor, takedownAnchor } from './takedowns';

/** Player control for one step (produced by the input layer). */
export interface PlayerControl {
  /** Strafe, −1 (left) … 1 (right). */
  moveX: number;
  /** Forward, −1 (back) … 1 (forward). |(moveX, moveY)| ≤ 1. */
  moveY: number;
  run: boolean;
  crouch: boolean;
  /** Absolute view yaw (radians). */
  yaw: number;
}

/** focus: time slowed while the player picks a move for the current candidate. */
export type MissionStatus = 'playing' | 'focus' | 'takedown' | 'complete' | 'failed';

export interface MissionStats {
  time: number;
  eliminated: number;
  neutralized: number;
  disarms: number;
  /** Times an NPC became suspicious because it saw the player. */
  spotted: number;
  bodiesFound: number;
  /** Times an NPC reacted to movement noise. */
  heard: number;
  /** Alarms raised (Phase M3). */
  alarms: number;
  bodiesHidden: number;
  /** Radio check-ins missed by downed guards. */
  radioMissed: number;
  distractions: number;
  /** Detections turned around in the counter window. */
  counters: number;
  /** Intel collected (Phase M4). */
  intel: number;
}

export type MissionEvent =
  | { type: 'spotted'; npcId: string }
  | { type: 'heard'; npcId: string }
  | { type: 'body-found'; npcId: string; bodyId: string }
  | { type: 'focus-open'; npcId: string; counter: boolean }
  | { type: 'focus-close' }
  | { type: 'takedown-start'; npcId: string; moveId: string; outcome: MoveOutcome; target: boolean }
  | { type: 'takedown-impact'; npcId: string; moveId: string; outcome: MoveOutcome; target: boolean }
  | { type: 'takedown-end'; npcId: string; moveId: string; outcome: MoveOutcome }
  | { type: 'alarm'; npcId: string }
  | { type: 'phase'; phase: AlertPhase }
  | { type: 'radio-missed'; npcId: string }
  | { type: 'carry'; npcId: string; carrying: boolean }
  | { type: 'body-hidden'; npcId: string }
  | { type: 'throw' }
  | { type: 'distraction'; x: number; z: number; radius: number }
  | { type: 'intel'; id: string; title: string }
  | { type: 'door'; id: string; name: string }
  | { type: 'objective'; id: 'target' | 'extract' }
  | { type: 'complete' }
  | { type: 'failed'; reason: string; npcId: string | null };

export interface ActiveTakedown {
  npcId: string;
  move: ResolvedMove;
  t: number;
  from: { x: number; z: number; yaw: number };
  anchor: { x: number; z: number; yaw: number };
  /** The player was behind the NPC (fall direction). */
  fromBehind: boolean;
  impacted: boolean;
}

export interface FocusState {
  npcId: string;
  /** Real seconds left to choose. */
  left: number;
  readonly total: number;
  /** Counter window: the NPC has just detected the player; time out = alarm. */
  readonly counter: boolean;
}

/** A thrown distraction in flight (presentation reads it for the arc). */
export interface Thrown {
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  t: number;
  duration: number;
}

/** A takedown opportunity: the NPC, how it is approached, and the usable moves. */
export interface TakedownCandidate {
  npc: Npc;
  context: MoveContext;
  moves: ResolvedMove[];
}

/** Focus mode: the world runs slower while the player chooses a move. */
export const FOCUS_TUNING = {
  timeScale: 0.2,
  /** Real seconds before focus closes on its own. */
  window: 2.5,
} as const;

/** Alert phases, counter window and radio check-ins (game balance). */
export const ALERT_TUNING = {
  /** Real seconds of the counter window and its world time scale. */
  counterWindow: 1.5,
  counterTimeScale: 0.25,
  /** Alert lasts this long after the last time any NPC sees the player. */
  alertTime: 30,
  cautionTime: 60,
  /** Seconds between radio check-ins. */
  radioInterval: 45,
} as const;

export const THROW_TUNING = {
  maxDistance: 10,
  /** Noise radius (m) where the object lands. */
  noise: 7,
  defaultCount: 3,
} as const;

export const CARRY_TUNING = {
  /** Reach to pick up a body. */
  pickRange: 1.6,
  speed: 1.3,
  /** The body trails this far behind the player. */
  trail: 0.85,
} as const;

export const PLAYER_TUNING = {
  radius: 0.35,
  /** Intel is picked up within this distance. */
  intelRange: 1.3,
  crouchSpeed: 1.4,
  walkSpeed: 2.4,
  runSpeed: 4.6,
  /** Movement noise is emitted at this interval while moving. */
  noiseInterval: 0.35,
} as const;

export interface PlayerState {
  x: number;
  z: number;
  yaw: number;
  stance: Stance;
  gait: Gait;
  /** Current ground speed (m/s), for head bob. */
  speed: number;
  /** Light level where the player stands, 0…1. */
  light: number;
  /** Under a raised obstacle: the player cannot stand up (Phase M4). */
  lowClearance: boolean;
}

/**
 * Deterministic, render-free mission simulation: player movement and
 * collision, NPC awareness, takedowns, objectives and outcome. The scene only
 * reads its state; tests drive it directly.
 */
export class MissionSimulation {
  readonly nav: NavGrid;
  readonly npcs: Npc[];
  readonly player: PlayerState;
  status: MissionStatus = 'playing';
  failReason = '';
  targetDown = false;
  takedown: ActiveTakedown | null = null;
  focus: FocusState | null = null;
  /** The equipped knife's moves with timings resolved. */
  readonly moves: readonly ResolvedMove[];
  readonly stats: MissionStats = { time: 0, eliminated: 0, neutralized: 0, disarms: 0, spotted: 0, bodiesFound: 0, heard: 0, alarms: 0, bodiesHidden: 0, radioMissed: 0, distractions: 0, counters: 0, intel: 0 };
  phase: AlertPhase = 'normal';
  /** Seconds left in the current caution/alert phase. */
  phaseLeft = 0;
  /** Seconds to the next radio check-in. */
  radioLeft: number = ALERT_TUNING.radioInterval;
  /** Id of the body being carried. */
  carrying: string | null = null;
  throwables: number;
  readonly projectiles: Thrown[] = [];
  /**
   * What blocks the player, sight and sound: the level's obstacles plus the
   * doors still locked. Mutated in place when a door unlocks (the scene's
   * vision cones hold the same array).
   */
  readonly solids: Solid[] = [];
  /** Intel ids collected, doors unlocked, NPC routines revealed. */
  readonly intelFound = new Set<string>();
  readonly unlockedDoors = new Set<string>();
  readonly revealedRoutines = new Set<string>();

  private events: MissionEvent[] = [];
  private noiseTimer = 0;
  private readonly foundBodies = new Set<string>();
  private readonly blockers: Circle[] = [];
  private readonly scratch: Vec2 = { x: 0, z: 0 };
  private readonly bodies: Array<{ id: string; x: number; z: number }> = [];
  private readonly radioReported = new Set<string>();
  /** Solids a standing / crouching player collides with (raised ones they fit under are left out). */
  private readonly standSolids: Solid[] = [];
  private readonly crouchSolids: Solid[] = [];

  constructor(readonly level: LevelDefinition, readonly knife: KnifeDefinition) {
    this.moves = resolveKnife(knife);
    // NPCs never use the service doors: they stay solid for navigation.
    this.nav = new NavGrid(level.bounds, [...level.obstacles, ...(level.doors ?? [])], 0.5, NPC_TUNING.radius + 0.05);
    this.npcs = level.npcs.map((s) => new Npc(s));
    for (const n of this.npcs) if (n.spawn.follow) n.leader = this.npc(n.spawn.follow.id) ?? null;
    this.rebuildSolids();
    this.player = { x: level.playerSpawn.x, z: level.playerSpawn.z, yaw: level.playerSpawn.yaw, stance: 'stand', gait: 'idle', speed: 0, light: 1, lowClearance: false };
    this.player.light = lightAt(this.player.x, this.player.z, level.lamps);
    this.throwables = level.throwables ?? THROW_TUNING.defaultCount;
  }

  get finished(): boolean {
    return this.status === 'complete' || this.status === 'failed';
  }

  /** World time multiplier (slowed during focus and the counter window). */
  get timeScale(): number {
    if (this.status !== 'focus') return 1;
    return this.focus?.counter ? ALERT_TUNING.counterTimeScale : FOCUS_TUNING.timeScale;
  }

  /** A downed guard has not been reported missing yet: the next check-in will notice. */
  get radioPending(): boolean {
    return this.npcs.some((n) => n.role === 'guard' && n.isDown && !this.radioReported.has(n.id));
  }

  /** The nearest body the player can pick up, or null. */
  carryCandidate(): Npc | null {
    if (this.status !== 'playing' || this.carrying) return null;
    let best: Npc | null = null;
    let bestD: number = CARRY_TUNING.pickRange;
    for (const n of this.npcs) {
      if (!n.isDown || n.hidden) continue;
      const d = distance(n.x, n.z, this.player.x, this.player.z);
      if (d <= bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  /** The hide spot the player is standing in, or null. */
  hideSpotHere(): { x: number; z: number; radius: number } | null {
    for (const h of this.level.hideSpots ?? []) if (distance(h.x, h.z, this.player.x, this.player.z) <= h.radius) return h;
    return null;
  }

  /** Pick up the nearest body, or drop (and possibly hide) the carried one. */
  toggleCarry(): boolean {
    if (this.carrying) {
      this.dropBody();
      return true;
    }
    const body = this.carryCandidate();
    if (!body) return false;
    this.carrying = body.id;
    body.carried = true;
    this.emit({ type: 'carry', npcId: body.id, carrying: true });
    return true;
  }

  /** Throw a distraction along the view; it lands short of walls and makes noise. */
  throwDistraction(): boolean {
    if (this.status !== 'playing' || this.carrying || this.throwables <= 0) return false;
    const p = this.player;
    const max = THROW_TUNING.maxDistance;
    const ex = p.x + forwardX(p.yaw) * max;
    const ez = p.z + forwardZ(p.yaw) * max;
    // Flies over low cover; stops short of anything taller.
    const hit = castRay(p.x, p.z, ex, ez, this.solids, 1.3);
    const dist = Math.max(0.8, hit * max - 0.4);
    const b = this.level.bounds;
    const toX = clamp(p.x + forwardX(p.yaw) * dist, b.minX + 0.3, b.maxX - 0.3);
    const toZ = clamp(p.z + forwardZ(p.yaw) * dist, b.minZ + 0.3, b.maxZ - 0.3);
    this.projectiles.push({ fromX: p.x, fromZ: p.z, toX, toZ, t: 0, duration: 0.35 + dist * 0.05 });
    this.throwables--;
    this.stats.distractions++;
    this.emit({ type: 'throw' });
    return true;
  }

  get targets(): Npc[] {
    return this.npcs.filter((n) => n.role === 'target');
  }

  npc(id: string): Npc | undefined {
    return this.npcs.find((n) => n.id === id);
  }

  /** Highest detection among active NPCs (HUD meter). */
  maxDetection(): number {
    let m = 0;
    for (const n of this.npcs) if (n.active && n.detection > m) m = n.detection;
    return m;
  }

  inExtraction(): boolean {
    const p = this.player;
    return pointInRect(p.x, p.z, this.level.extraction) || (this.level.exits ?? []).some((e) => pointInRect(p.x, p.z, e));
  }

  /** Intel definitions the player has collected. */
  collectedIntel(): IntelDefinition[] {
    return (this.level.intel ?? []).filter((i) => this.intelFound.has(i.id));
  }

  private rebuildSolids(): void {
    this.solids.length = 0;
    this.solids.push(...this.level.obstacles);
    for (const d of this.level.doors ?? []) if (!this.unlockedDoors.has(d.id)) this.solids.push(d);
    this.standSolids.length = 0;
    this.crouchSolids.length = 0;
    for (const s of this.solids) {
      const base = s.base ?? 0;
      if (base < HEAD_CLEARANCE) this.standSolids.push(s);
      if (base < CROUCH_CLEARANCE) this.crouchSolids.push(s);
    }
  }

  private stepIntel(): void {
    const p = this.player;
    for (const it of this.level.intel ?? []) {
      if (this.intelFound.has(it.id) || distance(it.x, it.z, p.x, p.z) > PLAYER_TUNING.intelRange) continue;
      this.intelFound.add(it.id);
      this.stats.intel++;
      this.emit({ type: 'intel', id: it.id, title: it.title });
      if (it.revealsRoutine) this.revealedRoutines.add(it.revealsRoutine);
      const door = it.unlocksDoor ? this.level.doors?.find((d) => d.id === it.unlocksDoor) : undefined;
      if (door && !this.unlockedDoors.has(door.id)) {
        this.unlockedDoors.add(door.id);
        this.rebuildSolids();
        this.emit({ type: 'door', id: door.id, name: door.name });
      }
    }
  }

  /**
   * The nearest NPC that can be taken down right now, with its context and
   * usable moves. During focus only the focused NPC is considered.
   */
  takedownCandidate(): TakedownCandidate | null {
    if ((this.status !== 'playing' && this.status !== 'focus') || this.carrying) return null;
    let best: TakedownCandidate | null = null;
    let bestD = Infinity;
    for (const npc of this.npcs) {
      if (!npc.active) continue;
      if (this.focus && npc.id !== this.focus.npcId) continue;
      const context = this.contextFor(npc);
      if (!context) continue;
      const moves = movesFor(this.moves, context, npc.role);
      if (!moves.length) continue;
      const d = Math.hypot(npc.x - this.player.x, npc.z - this.player.z);
      if (d < bestD) {
        bestD = d;
        best = { npc, context, moves };
      }
    }
    return best;
  }

  /** Slow time and offer the candidate's moves. False when there is no candidate. */
  openFocus(): boolean {
    if (this.status !== 'playing') return false;
    const c = this.takedownCandidate();
    if (!c) return false;
    this.focus = { npcId: c.npc.id, left: FOCUS_TUNING.window, total: FOCUS_TUNING.window, counter: false };
    this.status = 'focus';
    this.player.gait = 'idle';
    this.player.speed = 0;
    this.emit({ type: 'focus-open', npcId: c.npc.id, counter: false });
    return true;
  }

  /** Close focus without a move. Letting a counter window go raises the alarm. */
  closeFocus(): void {
    if (this.status !== 'focus') return;
    const focus = this.focus!;
    this.focus = null;
    this.status = 'playing';
    this.emit({ type: 'focus-close' });
    if (focus.counter) {
      const npc = this.npc(focus.npcId);
      if (npc?.state === 'spotting') this.raiseAlarm(npc, true);
    }
  }

  /**
   * How the player can approach this NPC right now. A stunned NPC, or one in
   * the counter window, is open from any side (and the player turns to it).
   */
  private contextFor(npc: Npc): MoveContext | null {
    const spotting = npc.state === 'spotting';
    const p = this.player;
    const player = spotting ? { x: p.x, z: p.z, yaw: yawTowards(npc.x - p.x, npc.z - p.z) } : p;
    return approachContext(
      { player, npc: { x: npc.x, z: npc.z, yaw: npc.yaw, role: npc.role, armed: npc.armed, stunned: npc.stunned || spotting }, reach: this.knife.reach },
      this.solids,
    );
  }

  /** Perform one of the candidate's moves (from focus or directly). False when not possible. */
  chooseMove(moveId: string): boolean {
    const c = this.takedownCandidate();
    const move = c?.moves.find((m) => m.id === moveId);
    if (!c || !move) return false;
    if (this.status === 'focus') {
      if (this.focus!.counter) this.stats.counters++;
      this.focus = null;
      this.emit({ type: 'focus-close' });
    }
    const npc = c.npc;
    const fromNpc = yawTowards(this.player.x - npc.x, this.player.z - npc.z);
    const fromBehind = Math.abs(angleDiff(npc.yaw, fromNpc)) > Math.PI / 2;
    npc.subdue();
    this.takedown = { npcId: npc.id, move, t: 0, from: { x: this.player.x, z: this.player.z, yaw: this.player.yaw }, anchor: takedownAnchor(npc, this.player), fromBehind, impacted: false };
    this.status = 'takedown';
    this.player.gait = 'idle';
    this.player.speed = 0;
    this.emit({ type: 'takedown-start', npcId: npc.id, moveId: move.id, outcome: move.outcome, target: npc.role === 'target' });
    return true;
  }

  drainEvents(): MissionEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  step(dt: number, control: PlayerControl): void {
    if (this.finished) return;
    let worldDt = dt;
    if (this.status === 'focus') {
      const focus = this.focus!;
      focus.left -= dt;
      worldDt = dt * this.timeScale;
      if (focus.counter) {
        // The player turns to face whoever spotted them.
        const npc = this.npc(focus.npcId)!;
        const p = this.player;
        p.yaw = turnTowards(p.yaw, yawTowards(npc.x - p.x, npc.z - p.z), 8 * dt);
      }
      if (focus.left <= 0 || !this.takedownCandidate()) this.closeFocus();
      if (this.finished) return;
    }
    this.stats.time += worldDt;
    if (this.status === 'takedown') this.stepTakedown(dt);
    else if (this.status === 'playing') this.stepPlayer(dt, control);
    this.player.light = lightAt(this.player.x, this.player.z, this.level.lamps);
    this.stepIntel();
    this.stepProjectiles(worldDt);

    this.bodies.length = 0;
    for (const n of this.npcs) if (n.isDown && !n.hidden) this.bodies.push({ id: n.id, x: n.x, z: n.z });
    const world = { solids: this.solids, nav: this.nav, player: this.player, bodies: this.bodies, phase: this.phase };
    let seen = false;
    for (const npc of this.npcs) {
      const r = npc.step(worldDt, world);
      if (npc.seeing > 0) seen = true;
      if (r.spotted) {
        this.stats.spotted++;
        this.emit({ type: 'spotted', npcId: npc.id });
      }
      if (r.bodyFound) {
        if (!this.foundBodies.has(r.bodyFound)) {
          this.foundBodies.add(r.bodyFound);
          this.stats.bodiesFound++;
        }
        this.emit({ type: 'body-found', npcId: npc.id, bodyId: r.bodyFound });
        this.raiseCaution();
      }
      if (r.alerted) {
        this.onDetected(npc);
        if (this.finished) return;
      }
    }
    this.stepPhase(worldDt, seen);
    this.stepRadio(worldDt);

    if (this.status === 'playing' && this.targetDown && this.inExtraction()) {
      this.status = 'complete';
      this.emit({ type: 'objective', id: 'extract' });
      this.emit({ type: 'complete' });
    }
  }

  /** An NPC's detection is full (or a stunned guard recovered). */
  private onDetected(npc: Npc): void {
    if (npc.recovered) {
      npc.recovered = false;
      this.raiseAlarm(npc, false);
      return;
    }
    // Counter window: only when a move on this NPC is possible right now.
    const canCounter = (this.status === 'playing' || (this.status === 'focus' && !this.focus!.counter)) && !this.carrying;
    if (canCounter) {
      npc.spot();
      const context = this.contextFor(npc);
      if (context && movesFor(this.moves, context, npc.role).length) {
        if (this.status === 'focus') {
          this.focus = null;
          this.emit({ type: 'focus-close' });
        }
        this.focus = { npcId: npc.id, left: ALERT_TUNING.counterWindow, total: ALERT_TUNING.counterWindow, counter: true };
        this.status = 'focus';
        this.player.gait = 'idle';
        this.player.speed = 0;
        this.emit({ type: 'focus-open', npcId: npc.id, counter: true });
        return;
      }
    } else if (this.carrying) this.dropBody();
    this.raiseAlarm(npc, true);
  }

  /**
   * Raise the alarm. The first alarm starts the alert phase and sends every
   * NPC to the player's last known position; being caught (detected) during
   * the alert ends the mission.
   */
  private raiseAlarm(npc: Npc, caught: boolean): void {
    if (caught && this.phase === 'alert') {
      this.fail('You were caught during the alert.', npc.id);
      return;
    }
    const p = this.player;
    const wasAlert = this.phase === 'alert';
    if (!wasAlert) this.stats.alarms++;
    this.phase = 'alert';
    this.phaseLeft = ALERT_TUNING.alertTime;
    this.emit({ type: 'alarm', npcId: npc.id });
    if (!wasAlert) this.emit({ type: 'phase', phase: 'alert' });
    for (const n of this.npcs) n.hunt(p.x, p.z, this.nav);
  }

  /** Something is wrong (a body, a missed check-in): caution, unless already on alert. */
  private raiseCaution(): void {
    if (this.phase === 'alert') return;
    const changed = this.phase !== 'caution';
    this.phase = 'caution';
    this.phaseLeft = ALERT_TUNING.cautionTime;
    if (changed) this.emit({ type: 'phase', phase: 'caution' });
  }

  private stepPhase(dt: number, seen: boolean): void {
    if (this.phase === 'normal') return;
    if (this.phase === 'alert' && seen) {
      this.phaseLeft = ALERT_TUNING.alertTime;
      return;
    }
    this.phaseLeft -= dt;
    if (this.phaseLeft > 0) return;
    if (this.phase === 'alert') {
      this.phase = 'caution';
      this.phaseLeft = ALERT_TUNING.cautionTime;
    } else {
      this.phase = 'normal';
      this.phaseLeft = 0;
    }
    this.emit({ type: 'phase', phase: this.phase });
  }

  /** Periodic radio check-in: each downed guard is missed once, hidden or not. */
  private stepRadio(dt: number): void {
    this.radioLeft -= dt;
    if (this.radioLeft > 0) return;
    this.radioLeft += ALERT_TUNING.radioInterval;
    let missed = false;
    for (const n of this.npcs) {
      if (n.role !== 'guard' || !n.isDown || this.radioReported.has(n.id)) continue;
      this.radioReported.add(n.id);
      this.stats.radioMissed++;
      this.emit({ type: 'radio-missed', npcId: n.id });
      missed = true;
    }
    if (missed) this.raiseCaution();
  }

  private stepProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.t += dt;
      if (pr.t < pr.duration) continue;
      this.projectiles.splice(i, 1);
      for (const npc of this.npcs) npc.hear(pr.toX, pr.toZ, THROW_TUNING.noise, this.solids);
      this.emit({ type: 'distraction', x: pr.toX, z: pr.toZ, radius: THROW_TUNING.noise });
    }
  }

  private dropBody(): void {
    const body = this.carrying ? this.npc(this.carrying) : undefined;
    this.carrying = null;
    if (!body) return;
    body.carried = false;
    this.emit({ type: 'carry', npcId: body.id, carrying: false });
    const spot = this.hideSpotHere();
    if (spot) {
      body.hidden = true;
      body.x = spot.x;
      body.z = spot.z;
      this.stats.bodiesHidden++;
      this.emit({ type: 'body-hidden', npcId: body.id });
    }
  }

  private stepPlayer(dt: number, c: PlayerControl): void {
    const p = this.player;
    p.yaw = wrapAngle(c.yaw);
    let mx = c.moveX;
    let my = c.moveY;
    const mag = Math.hypot(mx, my);
    if (mag > 1) {
      mx /= mag;
      my /= mag;
    }
    const moving = mag > 0.05;
    const carrying = this.carrying !== null;
    // Under a raised obstacle the player stays crouched and cannot run.
    p.lowClearance = this.underOverhang(p.x, p.z);
    const running = c.run && moving && my > -0.2 && !carrying && !p.lowClearance;
    p.stance = (c.crouch && !running) || p.lowClearance ? 'crouch' : 'stand';
    p.gait = !moving ? 'idle' : running ? 'run' : 'walk';
    let speed: number = running ? PLAYER_TUNING.runSpeed : p.stance === 'crouch' ? PLAYER_TUNING.crouchSpeed : PLAYER_TUNING.walkSpeed;
    if (carrying) speed = Math.min(speed, CARRY_TUNING.speed);
    const fx = forwardX(p.yaw);
    const fz = forwardZ(p.yaw);
    // right = forward rotated −90° about Y.
    const rx = -fz;
    const rz = fx;
    const k = speed * clamp(Math.hypot(mx, my), 0, 1) * dt;
    const n = Math.hypot(mx, my) || 1;
    const dx = ((rx * mx + fx * my) / n) * k;
    const dz = ((rz * mx + fz * my) / n) * k;
    const pos = this.scratch;
    pos.x = p.x;
    pos.z = p.z;
    if (moving) {
      this.blockers.length = 0;
      for (const npc of this.npcs) if (!npc.isDown) this.blockers.push({ x: npc.x, z: npc.z, r: NPC_TUNING.radius });
      moveCircle(pos, dx, dz, PLAYER_TUNING.radius, p.stance === 'crouch' ? this.crouchSolids : this.standSolids, this.blockers);
    }
    p.speed = dt > 0 ? Math.hypot(pos.x - p.x, pos.z - p.z) / dt : 0;
    p.x = pos.x;
    p.z = pos.z;
    if (carrying) this.dragBody();

    // Movement noise.
    const radius = noiseRadius(p.stance, p.gait);
    this.noiseTimer += dt;
    if (radius > 0 && this.noiseTimer >= PLAYER_TUNING.noiseInterval) {
      this.noiseTimer = 0;
      for (const npc of this.npcs) {
        if (npc.hear(p.x, p.z, radius, this.solids)) {
          this.stats.heard++;
          this.emit({ type: 'heard', npcId: npc.id });
        }
      }
    }
  }

  private underOverhang(x: number, z: number): boolean {
    for (const s of this.solids) {
      const base = s.base ?? 0;
      if (base >= CROUCH_CLEARANCE && base < HEAD_CLEARANCE && circleOverlapsRect(x, z, PLAYER_TUNING.radius, s)) return true;
    }
    return false;
  }

  /** The carried body trails behind the player (kept out of walls). */
  private dragBody(): void {
    const body = this.npc(this.carrying!)!;
    const p = this.player;
    const pos = this.scratch;
    pos.x = body.x;
    pos.z = body.z;
    const tx = p.x - forwardX(p.yaw) * CARRY_TUNING.trail;
    const tz = p.z - forwardZ(p.yaw) * CARRY_TUNING.trail;
    moveCircle(pos, tx - body.x, tz - body.z, 0.25, this.crouchSolids);
    body.x = pos.x;
    body.z = pos.z;
    body.yaw = p.yaw;
  }

  private stepTakedown(dt: number): void {
    const td = this.takedown!;
    const move = td.move;
    const npc = this.npc(td.npcId)!;
    td.t += dt;
    const u = clamp(td.t / move.approach, 0, 1);
    const e = u * u * (3 - 2 * u);
    const p = this.player;
    p.x = td.from.x + (td.anchor.x - td.from.x) * e;
    p.z = td.from.z + (td.anchor.z - td.from.z) * e;
    p.yaw = wrapAngle(td.from.yaw + angleDiff(td.from.yaw, td.anchor.yaw) * e);
    p.speed = 0;
    if (!td.impacted && td.t >= move.impact) {
      td.impacted = true;
      if (move.outcome === 'disarm') {
        npc.recovered = false;
        npc.disarm(this.stats.time);
        this.stats.disarms++;
      } else {
        npc.takeDown(move.outcome, this.stats.time, move.reaction, td.fromBehind);
        if (move.outcome === 'eliminate') this.stats.eliminated++;
        else this.stats.neutralized++;
      }
      this.emit({ type: 'takedown-impact', npcId: npc.id, moveId: move.id, outcome: move.outcome, target: npc.role === 'target' });
      // The impact itself can be heard (louder knives, louder moves).
      for (const other of this.npcs) {
        if (other !== npc && other.hear(npc.x, npc.z, move.noise, this.solids)) {
          this.stats.heard++;
          this.emit({ type: 'heard', npcId: other.id });
        }
      }
      if (npc.role === 'target' && move.outcome === 'eliminate' && this.targets.every((t) => t.isDown)) {
        this.targetDown = true;
        this.emit({ type: 'objective', id: 'target' });
      }
    }
    if (td.t >= move.duration) {
      this.takedown = null;
      this.status = 'playing';
      this.emit({ type: 'takedown-end', npcId: npc.id, moveId: move.id, outcome: move.outcome });
    }
  }

  private fail(reason: string, npcId: string | null): void {
    this.status = 'failed';
    this.failReason = reason;
    this.takedown = null;
    this.focus = null;
    this.emit({ type: 'failed', reason, npcId });
  }

  private emit(e: MissionEvent): void {
    this.events.push(e);
  }
}
