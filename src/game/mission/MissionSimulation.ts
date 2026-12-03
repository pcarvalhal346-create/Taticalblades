import { angleDiff, clamp, forwardX, forwardZ, moveCircle, pointInRect, wrapAngle, yawTowards, type Circle, type Vec2 } from './geometry';
import { resolveKnife, type KnifeDefinition, type MoveContext, type MoveOutcome, type ResolvedMove } from './knives';
import type { LevelDefinition } from './level';
import { NavGrid } from './navigation';
import { Npc, NPC_TUNING } from './Npc';
import { noiseRadius, type Gait, type Stance } from './perception';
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
}

export type MissionEvent =
  | { type: 'spotted'; npcId: string }
  | { type: 'heard'; npcId: string }
  | { type: 'body-found'; npcId: string; bodyId: string }
  | { type: 'focus-open'; npcId: string }
  | { type: 'focus-close' }
  | { type: 'takedown-start'; npcId: string; moveId: string; outcome: MoveOutcome; target: boolean }
  | { type: 'takedown-impact'; npcId: string; moveId: string; outcome: MoveOutcome; target: boolean }
  | { type: 'takedown-end'; npcId: string; moveId: string; outcome: MoveOutcome }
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

export const PLAYER_TUNING = {
  radius: 0.35,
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
  readonly stats: MissionStats = { time: 0, eliminated: 0, neutralized: 0, disarms: 0, spotted: 0, bodiesFound: 0, heard: 0 };

  private events: MissionEvent[] = [];
  private noiseTimer = 0;
  private readonly foundBodies = new Set<string>();
  private readonly blockers: Circle[] = [];
  private readonly scratch: Vec2 = { x: 0, z: 0 };
  private readonly bodies: Array<{ id: string; x: number; z: number }> = [];

  constructor(readonly level: LevelDefinition, readonly knife: KnifeDefinition) {
    this.moves = resolveKnife(knife);
    this.nav = new NavGrid(level.bounds, level.obstacles, 0.5, NPC_TUNING.radius + 0.05);
    this.npcs = level.npcs.map((s) => new Npc(s));
    this.player = { x: level.playerSpawn.x, z: level.playerSpawn.z, yaw: level.playerSpawn.yaw, stance: 'stand', gait: 'idle', speed: 0 };
  }

  get finished(): boolean {
    return this.status === 'complete' || this.status === 'failed';
  }

  /** World time multiplier (slowed during focus), for presentation. */
  get timeScale(): number {
    return this.status === 'focus' ? FOCUS_TUNING.timeScale : 1;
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
    return pointInRect(this.player.x, this.player.z, this.level.extraction);
  }

  /**
   * The nearest NPC that can be taken down right now, with its context and
   * usable moves. During focus only the focused NPC is considered.
   */
  takedownCandidate(): TakedownCandidate | null {
    if (this.status !== 'playing' && this.status !== 'focus') return null;
    let best: TakedownCandidate | null = null;
    let bestD = Infinity;
    for (const npc of this.npcs) {
      if (!npc.active) continue;
      if (this.focus && npc.id !== this.focus.npcId) continue;
      const context = approachContext(
        { player: this.player, npc: { x: npc.x, z: npc.z, yaw: npc.yaw, role: npc.role, armed: npc.armed, stunned: npc.stunned }, reach: this.knife.reach },
        this.level.obstacles,
      );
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
    this.focus = { npcId: c.npc.id, left: FOCUS_TUNING.window, total: FOCUS_TUNING.window };
    this.status = 'focus';
    this.player.gait = 'idle';
    this.player.speed = 0;
    this.emit({ type: 'focus-open', npcId: c.npc.id });
    return true;
  }

  closeFocus(): void {
    if (this.status !== 'focus') return;
    this.focus = null;
    this.status = 'playing';
    this.emit({ type: 'focus-close' });
  }

  /** Perform one of the candidate's moves (from focus or directly). False when not possible. */
  chooseMove(moveId: string): boolean {
    const c = this.takedownCandidate();
    const move = c?.moves.find((m) => m.id === moveId);
    if (!c || !move) return false;
    if (this.status === 'focus') {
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
      worldDt = dt * FOCUS_TUNING.timeScale;
      if (focus.left <= 0 || !this.takedownCandidate()) this.closeFocus();
    }
    this.stats.time += worldDt;
    if (this.status === 'takedown') this.stepTakedown(dt);
    else if (this.status === 'playing') this.stepPlayer(dt, control);

    this.bodies.length = 0;
    for (const n of this.npcs) if (n.isDown) this.bodies.push({ id: n.id, x: n.x, z: n.z });
    const world = { solids: this.level.obstacles, nav: this.nav, player: this.player, bodies: this.bodies };
    for (const npc of this.npcs) {
      const r = npc.step(worldDt, world);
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
      }
      if (r.alerted) {
        this.fail(npc.recovered ? 'A disarmed guard recovered and raised the alarm.' : `${npc.role === 'target' ? npc.name : 'A guard'} raised the alarm.`, npc.id);
        return;
      }
    }

    if (this.status === 'playing' && this.targetDown && this.inExtraction()) {
      this.status = 'complete';
      this.emit({ type: 'objective', id: 'extract' });
      this.emit({ type: 'complete' });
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
    const running = c.run && moving && my > -0.2;
    p.stance = c.crouch && !running ? 'crouch' : 'stand';
    p.gait = !moving ? 'idle' : running ? 'run' : 'walk';
    const speed = running ? PLAYER_TUNING.runSpeed : p.stance === 'crouch' ? PLAYER_TUNING.crouchSpeed : PLAYER_TUNING.walkSpeed;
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
      moveCircle(pos, dx, dz, PLAYER_TUNING.radius, this.level.obstacles, this.blockers);
    }
    p.speed = dt > 0 ? Math.hypot(pos.x - p.x, pos.z - p.z) / dt : 0;
    p.x = pos.x;
    p.z = pos.z;

    // Movement noise.
    const radius = noiseRadius(p.stance, p.gait);
    this.noiseTimer += dt;
    if (radius > 0 && this.noiseTimer >= PLAYER_TUNING.noiseInterval) {
      this.noiseTimer = 0;
      for (const npc of this.npcs) {
        if (npc.hear(p.x, p.z, radius, this.level.obstacles)) {
          this.stats.heard++;
          this.emit({ type: 'heard', npcId: npc.id });
        }
      }
    }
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
        if (other !== npc && other.hear(npc.x, npc.z, move.noise, this.level.obstacles)) {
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
