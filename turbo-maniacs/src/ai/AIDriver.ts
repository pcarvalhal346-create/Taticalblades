import { Vector3 } from 'three';
import type { Racer } from '../game-modes/Racer';
import type { ShortcutLayout, TrackLayout } from '../tracks/TrackLayout';
import type { Projection, TrackPath } from '../tracks/TrackPath';
import type { Obstacle } from '../tracks/Hazards';
import { clamp, mod, wrapAngle } from '../utils/math';

export type Difficulty = 'easy' | 'normal' | 'hard';

interface DifficultyParams {
  /** Base speed scale of the kart. */
  speed: number;
  /** Fraction of the theoretical corner speed the driver dares. */
  corner: number;
  /** Seconds of lag before reacting to new obstacles. */
  reaction: number;
  /** Mistakes per second (on average). */
  mistakes: number;
  shortcut: number;
  drift: number;
  /** Probability of using an item well rather than randomly. */
  items: number;
  /** Max rubber-band speed adjustment. */
  rubber: number;
  /** Max drift level the driver waits for. */
  driftLevel: number;
}

export const DIFFICULTY: Record<Difficulty, DifficultyParams> = {
  easy: { speed: 0.85, corner: 0.84, reaction: 0.4, mistakes: 1 / 10, shortcut: 0.12, drift: 0.35, items: 0.45, rubber: 0.06, driftLevel: 1 },
  normal: { speed: 0.94, corner: 0.93, reaction: 0.22, mistakes: 1 / 20, shortcut: 0.45, drift: 0.7, items: 0.75, rubber: 0.05, driftLevel: 2 },
  hard: { speed: 1.0, corner: 0.99, reaction: 0.1, mistakes: 1 / 45, shortcut: 0.8, drift: 0.95, items: 0.95, rubber: 0.04, driftLevel: 3 },
};

/** What the AI can see of the world each step (read-only). */
export interface AIWorld {
  time: number;
  racers: Racer[];
  obstacles: Obstacle[];
  dangers: { x: number; z: number; r: number }[];
  boxes: { x: number; z: number }[];
  /** Is a rocket chasing racer i? */
  incoming(id: number): boolean;
  /** Position of the best human (for rubber banding). */
  leaderHumanScore: number;
}

const proj: Projection = { index: 0, s: 0, lateral: 0, vertical: 0, dist2: 0 };

/**
 * Autonomous opponent. Drives a precomputed racing line (inside of corners,
 * per-driver bias + noise), plans speed from upcoming curvature and the kart's
 * real turning ability, drifts through long bends, avoids hazards / traps /
 * slower karts, decides on shortcuts, uses items with simple tactics, makes
 * occasional mistakes and recovers when stuck. Writes `racer.input` only.
 */
export class AIDriver {
  private readonly p: DifficultyParams;
  private readonly line: Float32Array;
  private readonly vmax: Float32Array;
  private readonly rand: () => number;
  private latNoise = 0;
  private latNoiseTarget = 0;
  private noiseTimer = 0;
  private mistake: 'none' | 'wobble' | 'late' | 'wide' = 'none';
  private mistakeTimer = 0;
  private stuckTimer = 0;
  private reverseTimer = 0;
  private reverseSteer = 0;
  private offTimer = 0;
  private itemTimer = 0;
  private shortcut: ShortcutLayout | null = null;
  private shortcutHint = 0;
  private shortcutDecided = -1;
  private driftTargetLevel = 2;
  private avoidLat = 0;
  private avoidTimer = 0;

  constructor(
    private readonly racer: Racer,
    private readonly layout: TrackLayout,
    readonly difficulty: Difficulty,
    rand: () => number,
  ) {
    this.p = DIFFICULTY[difficulty];
    this.rand = rand;
    const path = layout.path;
    const n = path.count;
    const ai = racer.character.ai;
    // ── racing line: hug the inside of upcoming curvature ──
    const line = new Float32Array(n);
    const W = Math.round(14 / path.spacing);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -W; k <= W * 2; k++) sum += path.curvature[path.idx(i + k)]!;
      const avg = sum / (W * 3 + 1);
      const hw = path.width[i]! / 2;
      const bridge = layout.isVoid(i * path.spacing);
      const margin = bridge ? 2.6 : 1.8;
      line[i] = clamp(avg * 60, -1, 1) * Math.max(0, hw - margin) + ai.lineBias * hw * 0.25;
      line[i] = clamp(line[i]!, -(hw - margin), hw - margin);
    }
    // smooth the line
    this.line = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = -W; k <= W; k++) s += line[path.idx(i + k)]!;
      this.line[i] = s / (W * 2 + 1);
    }
    // ── speed profile from turning ability ──
    const st = racer.kart.stats;
    const turn = st.turnRate * 0.92;
    const top = st.topSpeed * 1.05;
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.abs(path.curvature[i]!);
      const driftBoost = k > 0.025 ? 1.18 : 1;
      v[i] = Math.min(top, k > 1e-4 ? (turn * driftBoost * this.p.corner) / k : top);
      // jumps & gaps: keep speed up before them
      if (layout.inGap(i * path.spacing, 25)) v[i] = top;
    }
    // braking pass (two loops so the wrap-around propagates)
    const decel = 20;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const nx = v[path.idx(i + 1)]!;
        const lim = Math.sqrt(nx * nx + 2 * decel * path.spacing);
        if (v[i]! > lim) v[i] = lim;
      }
    }
    this.vmax = v;
    this.driftTargetLevel = Math.min(3, this.p.driftLevel + (ai.driftAffinity > 0.8 ? 1 : 0));
    this.itemTimer = 1 + ai.itemPatience * 4;
  }

  get speedScale(): number {
    return this.p.speed;
  }

  update(dt: number, world: AIWorld): void {
    const r = this.racer;
    const k = r.kart;
    const input = r.input;
    const L = this.layout;
    const main = L.path;
    const ai = r.character.ai;
    input.reset = false;
    input.item = false;
    input.lookBack = false;

    if (r.finished) {
      // cruise after the finish
      this.follow(main, r.s, r.lateral, dt, 12, world);
      input.nitro = false;
      input.drift = false;
      input.throttle = Math.abs(k.speed) < 14 ? 0.6 : 0;
      input.brake = Math.abs(k.speed) > 16 ? 0.3 : 0;
      return;
    }

    // ── rubber banding (mild) ──
    const gapToHuman = world.leaderHumanScore - r.score; // in checkpoints
    const rubber = clamp(gapToHuman * 0.02, -this.p.rubber, this.p.rubber);
    k.speedScale = this.p.speed + rubber;

    // ── mistakes ──
    this.mistakeTimer -= dt;
    if (this.mistakeTimer <= 0) {
      this.mistake = 'none';
      // chance evaluated every ~0.5 s
      if (this.rand() < this.p.mistakes * 0.5) {
        const roll = this.rand();
        this.mistake = roll < 0.4 ? 'wobble' : roll < 0.75 ? 'late' : 'wide';
        this.mistakeTimer = 0.6 + this.rand() * 0.8;
      } else this.mistakeTimer = 0.5;
    }

    // ── line noise (no perfect line) ──
    this.noiseTimer -= dt;
    if (this.noiseTimer <= 0) {
      this.noiseTimer = 1.5 + this.rand() * 2.5;
      this.latNoiseTarget = (this.rand() * 2 - 1) * (this.difficulty === 'hard' ? 0.6 : 1.4);
    }
    this.latNoise += (this.latNoiseTarget - this.latNoise) * Math.min(1, dt * 0.8);

    // ── shortcut decision (once per approach) ──
    this.considerShortcut(world);

    // ── recovery: stuck / wrong way ──
    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;
      input.throttle = 0;
      input.brake = 1;
      input.steer = this.reverseSteer;
      input.drift = false;
      input.nitro = false;
      return;
    }
    const tangentHeading = main.headingAt(r.s);
    const headingErr = Math.abs(wrapAngle(k.heading - tangentHeading));
    if (k.isSpinning || r.respawn > 0) {
      this.stuckTimer = 0;
    } else if (Math.abs(k.speed) < 2.5 && k.grounded) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.2) {
        this.stuckTimer = 0;
        this.reverseTimer = 0.9;
        // reverse turning away from the obstacle direction
        this.reverseSteer = r.lateral > 0 ? 1 : -1;
        if (headingErr > 2) this.reverseSteer = -this.reverseSteer;
      }
    } else this.stuckTimer = 0;
    const offTrack = !this.shortcut && Math.abs(r.lateral) > main.widthAt(r.s) / 2 + 14;
    this.offTimer = offTrack || headingErr > 2.4 ? this.offTimer + dt : 0;
    if (this.offTimer > 7) {
      this.offTimer = 0;
      input.reset = true;
    }

    // ── steering target ──
    const speed = Math.max(0, k.speed);
    const look = 7 + speed * 0.42;
    let path: TrackPath = main;
    let sNow = r.s;
    let latNow = r.lateral;
    let targetLat: number;
    if (this.shortcut) {
      const sc = this.shortcut;
      sc.path.project(k.x, k.y, k.z, this.shortcutHint, proj);
      this.shortcutHint = proj.index;
      path = sc.path;
      sNow = proj.s;
      latNow = proj.lateral;
      targetLat = 0;
      if (sNow > sc.path.length - 12) {
        this.shortcut = null; // back on the main road
        path = main;
        sNow = r.s;
        latNow = r.lateral;
        targetLat = this.lineAt(main, r.s + look);
      }
    } else {
      targetLat = this.lineAt(main, r.s + look) + this.latNoise + ai.lineBias * 0.5;
      if (this.mistake === 'wide') targetLat += (this.line[main.indexAtS(r.s + look)]! > 0 ? -1 : 1) * 3;
    }

    // ── avoidance: hazards, traps, slower karts ──
    targetLat = this.avoid(path, sNow, latNow, targetLat, world, dt);

    const hw = path.widthAt(sNow + look) / 2;
    targetLat = clamp(targetLat, -hw + 1.4, hw - 1.4);
    this.follow(path, sNow, targetLat, dt, look, world);

    // ── speed control ──
    let target = this.targetSpeed(r.s, speed);
    if (this.shortcut) target = Math.max(target, this.shortcut.gap ? k.effectiveTopSpeed : target);
    if (this.mistake === 'late') target *= 1.2;
    const over = speed - target;
    if (over > 4) {
      input.throttle = 0;
      input.brake = clamp(over / 10, 0.3, 1);
    } else if (over > 1.5) {
      input.throttle = 0.2;
      input.brake = 0;
    } else {
      input.throttle = 1;
      input.brake = 0;
    }

    // ── drift ──
    this.drift(dt, path, sNow, speed);
    if (k.drifting) {
      // a drifting kart sheds less speed; don't brake through it
      input.brake = 0;
      input.throttle = 1;
    }

    // ── nitro ──
    const straight = this.straightAhead(r.s, 70);
    input.nitro = k.nitro > 0.25 && (straight || (k.nitroActive && this.straightAhead(r.s, 30))) && !k.drifting && k.grounded && !this.shortcut;
    if (gapToHuman > 3 && k.nitro > 0.1 && straight) input.nitro = true;

    // ── items ──
    this.items(dt, world);

    // ── mistake: wobble ──
    if (this.mistake === 'wobble') input.steer = clamp(input.steer + Math.sin(world.time * 9) * 0.7, -1, 1);
  }

  private lineAt(path: TrackPath, s: number): number {
    return this.line[path.indexAtS(mod(s, path.length))]!;
  }

  /** Pure-pursuit steering towards a point `look` metres ahead at lateral `lat`. */
  private follow(path: TrackPath, s: number, lat: number, _dt: number, look: number, _world: AIWorld): void {
    const k = this.racer.kart;
    const along = path === this.layout.path ? mod(s + look, path.length) : Math.min(path.length - 0.01, s + look);
    const p = path.pointAt(along, lat, tmpTarget);
    const dx = p.x - k.x;
    const dz = p.z - k.z;
    const desired = Math.atan2(dx, dz);
    const err = wrapAngle(desired - k.heading);
    let steer = clamp(-err * 2.4, -1, 1);
    if (k.speed < -0.5) steer = -steer;
    this.racer.input.steer = steer;
  }

  private targetSpeed(s: number, speed: number): number {
    const path = this.layout.path;
    // look over the braking distance
    const horizon = 8 + (speed * speed) / 30;
    let m = Infinity;
    for (let d = 0; d <= horizon; d += path.spacing * 2) {
      const vv = this.vmax[path.indexAtS(mod(s + d, path.length))]!;
      if (vv < m) m = vv;
    }
    return m * this.racer.kart.speedScale;
  }

  private straightAhead(s: number, dist: number): boolean {
    const path = this.layout.path;
    for (let d = 0; d <= dist; d += path.spacing * 2) {
      if (Math.abs(path.curvature[path.indexAtS(mod(s + d, path.length))]!) > 0.012) return false;
    }
    return true;
  }

  private drift(_dt: number, path: TrackPath, s: number, speed: number): void {
    const r = this.racer;
    const k = r.kart;
    const input = r.input;
    if (k.drifting) {
      // keep drifting while the bend continues; release at the target spark level or bend end
      let bend = 0;
      for (let d = 4; d <= 20; d += 4) bend += path.curvature[path.indexAtS(mod(s + d, path.length))]! * k.driftDir;
      const bendEnds = bend < 0.025;
      const charged = k.driftLevel >= this.driftTargetLevel;
      const errOpp = r.input.steer * k.driftDir < -0.9;
      input.drift = !(bendEnds && k.driftLevel >= 1) && !(charged && bend < 0.06) && !errOpp;
      if (bendEnds && k.driftLevel === 0) input.drift = false;
      return;
    }
    if (this.shortcut || speed < 15 || !k.grounded) {
      input.drift = false;
      return;
    }
    // start a drift into a sustained bend
    let bend = 0;
    let len = 0;
    for (let d = 4; d <= 40; d += 4) {
      const c = path.curvature[path.indexAtS(mod(s + d, path.length))]!;
      bend += c;
      if (Math.abs(c) > 0.02) len += 4;
    }
    const dir = Math.sign(bend);
    const wants = len >= 20 && Math.abs(bend) > 0.18 && Math.abs(r.input.steer) > 0.3 && Math.sign(r.input.steer) === dir;
    if (wants && this.rand() < this.p.drift * r.character.ai.driftAffinity + 0.15) input.drift = true;
    else input.drift = false;
  }

  private considerShortcut(world: AIWorld): void {
    const r = this.racer;
    if (this.shortcut) return;
    const path = this.layout.path;
    for (let i = 0; i < this.layout.shortcuts.length; i++) {
      const sc = this.layout.shortcuts[i]!;
      const d = path.delta(r.s, sc.fromS);
      if (d > 8 && d < 45) {
        const key = r.tracker.lap * 16 + i;
        if (this.shortcutDecided === key) continue;
        this.shortcutDecided = key;
        const fastEnough = !sc.gap || r.kart.speed > r.kart.effectiveTopSpeed * 0.75 || r.kart.nitro > 0.3;
        let chance = this.p.shortcut * (0.6 + r.character.ai.aggression * 0.5);
        if (!fastEnough) chance *= 0.2;
        if (this.rand() < chance) {
          this.shortcut = sc;
          this.shortcutHint = 0;
          if (sc.gap && r.kart.nitro > 0.2) r.kart.nitroActive = true;
        }
      }
    }
    void world;
  }

  /** Shift the target lateral to steer clear of obstacles within the next ~30 m. */
  private avoid(path: TrackPath, s: number, lat: number, targetLat: number, world: AIWorld, dt: number): number {
    const r = this.racer;
    const k = r.kart;
    const i = path.indexAtS(mod(s, path.length));
    const tx = path.tx[i]!, tz = path.tz[i]!;
    const rx = path.rx[i]!, rz = path.rz[i]!;
    const hw = path.width[i]! / 2 - 1.3;
    let best = targetLat;
    let threat = false;
    const consider = (ox: number, oz: number, rad: number) => {
      const dx = ox - k.x;
      const dz = oz - k.z;
      const along = dx * tx + dz * tz;
      if (along < 1.5 || along > 32) return;
      const olat = lat + dx * rx + dz * rz;
      const clear = rad + 1.5;
      if (Math.abs(olat - best) < clear) {
        threat = true;
        const left = olat - clear;
        const right = olat + clear;
        const roomLeft = left + hw;
        const roomRight = hw - right;
        best = roomRight > roomLeft ? Math.min(hw, right) : Math.max(-hw, left);
      }
    };
    if (!k.ghostTime) {
      for (const o of world.obstacles) consider(o.x, o.z, o.r);
    }
    for (const d of world.dangers) consider(d.x, d.z, d.r);
    // slower karts ahead: overtake on the side with more room
    for (const o of world.racers) {
      if (o === r) continue;
      if (o.kart.speed > k.speed - 1.5) continue;
      consider(o.kart.x, o.kart.z, 1.3);
    }
    // react with a little lag, keep the decision for a moment
    if (threat) {
      this.avoidTimer = Math.max(this.avoidTimer, 0.6);
      this.avoidLat += (best - this.avoidLat) * Math.min(1, dt / Math.max(0.05, this.p.reaction));
    } else {
      this.avoidTimer -= dt;
      if (this.avoidTimer <= 0) this.avoidLat = targetLat;
      else this.avoidLat += (targetLat - this.avoidLat) * Math.min(1, dt * 1.5);
    }
    return threat || this.avoidTimer > 0 ? this.avoidLat : targetLat;
  }

  private items(dt: number, world: AIWorld): void {
    const r = this.racer;
    const k = r.kart;
    if (!r.item) return;
    this.itemTimer -= dt;
    const smart = this.rand() < this.p.items;
    let use = false;
    const ahead = world.racers.find((o) => o.position === r.position - 1);
    const behind = world.racers.find((o) => o.position === r.position + 1);
    const distTo = (o: Racer | undefined) => (o ? Math.hypot(o.kart.x - k.x, o.kart.z - k.z) : Infinity);
    switch (r.item) {
      case 'rocket':
        use = r.position > 1 && distTo(ahead) < 90;
        break;
      case 'bomb': {
        const d = distTo(ahead);
        use = d > 12 && d < 40;
        break;
      }
      case 'slime':
      case 'oil':
        use = distTo(behind) < 25 || this.itemTimer < -6;
        break;
      case 'shockwave':
        use = world.racers.filter((o) => o !== r && Math.hypot(o.kart.x - k.x, o.kart.z - k.z) < 11).length >= 1;
        break;
      case 'turbo':
        use = this.straightAhead(r.s, 40) || this.shortcut !== null;
        break;
      case 'shield':
        use = world.incoming(r.id) || this.itemTimer < -8;
        break;
      case 'magnet':
        use = true;
        break;
      case 'thunder':
        use = r.position > 2;
        break;
      case 'ghost':
        use = world.incoming(r.id) || world.obstacles.some((o) => Math.hypot(o.x - k.x, o.z - k.z) < 25) || this.itemTimer < -6;
        break;
    }
    if (!smart) use = this.itemTimer < -3;
    if (use && this.itemTimer <= 0) {
      r.input.item = true;
      this.itemTimer = 0.8 + r.character.ai.itemPatience * 3 + this.rand() * 2;
    }
  }
}

const tmpTarget = new Vector3();
