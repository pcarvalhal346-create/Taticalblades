import type { Solid } from '../../game/mission/geometry';

/**
 * A thin rigid rod (a thrown bolt, a dropped baton) for presentation:
 * two Verlet particles at its ends held at a fixed distance, so it tumbles
 * as it flies, bounces off the ground and the sim's solids with some
 * restitution, skids with friction and comes to rest lying flat. Fixed
 * 120 Hz step, deterministic, pure maths (no physics engine, no rendering).
 */
export interface StickWorld {
  solids: readonly Solid[];
  ground: (x: number, z: number) => number;
  /** Below this height the rod is under water: heavy drag, it sinks almost straight down. */
  water?: number;
}

const STEP = 1 / 120;
const GRAVITY = 9.81;
/** Share of the normal speed kept by a bounce. */
const RESTITUTION = 0.32;
/** Share of the sliding speed kept per contact step. */
const FRICTION = 0.965;
const REST_SPEED = 0.05;
/** Share of the speed kept per step under water. */
const WATER_DRAG = 0.93;
const SLEEP_AFTER = 0.3;
const MAX_TIME = 5;

export class StickBody {
  /** Ends A and B (x, y, z each). */
  readonly pos = new Float64Array(6);
  private readonly prev = new Float64Array(6);
  private readonly vel = new Float64Array(6);
  private readonly normal = new Float64Array(6);
  private acc = 0;
  private still = 0;
  private time = 0;
  asleep = false;
  /** Spin about the rod's own axis (rad), for show: it slows as the rod rolls to a stop. */
  roll = 0;
  private rollSpeed = 0;

  constructor(
    readonly length: number,
    readonly radius: number,
    private readonly world: StickWorld,
  ) {}

  /** Place the rod centred at (x, y, z) along (dx, dy, dz), moving at v and tumbling at `spin` (rad/s, end over end). */
  launch(x: number, y: number, z: number, dx: number, dy: number, dz: number, vx: number, vy: number, vz: number, spin: number): void {
    const l = Math.hypot(dx, dy, dz) || 1;
    const h = this.length / 2;
    const ux = dx / l;
    const uy = dy / l;
    const uz = dz / l;
    // Tumble: the ends move in opposite directions across the rod.
    let px = -uz;
    let pz = ux;
    let py = 0;
    if (Math.hypot(px, pz) < 1e-6) {
      px = 1;
      pz = 0;
    }
    // Perpendicular in the vertical plane of the rod (end-over-end).
    const cx = uy * pz - uz * py;
    const cy = uz * px - ux * pz;
    const cz = ux * py - uy * px;
    const cl = Math.hypot(cx, cy, cz) || 1;
    const tv = spin * h;
    for (let e = 0; e < 2; e++) {
      const s = e === 0 ? -1 : 1;
      const i = e * 3;
      this.pos[i] = x + ux * h * s;
      this.pos[i + 1] = y + uy * h * s;
      this.pos[i + 2] = z + uz * h * s;
      this.prev[i] = this.pos[i] - (vx + (cx / cl) * tv * s) * STEP;
      this.prev[i + 1] = this.pos[i + 1] - (vy + (cy / cl) * tv * s) * STEP;
      this.prev[i + 2] = this.pos[i + 2] - (vz + (cz / cl) * tv * s) * STEP;
    }
    this.rollSpeed = Math.hypot(vx, vz) * 8;
    this.asleep = false;
    this.still = 0;
    this.time = 0;
    this.acc = 0;
  }

  update(dt: number): boolean {
    if (this.asleep) return false;
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= STEP && !this.asleep) {
      this.acc -= STEP;
      this.step();
    }
    return !this.asleep;
  }

  private step(): void {
    const p = this.pos;
    const q = this.prev;
    const v = this.vel;
    const water = this.world.water ?? -Infinity;
    for (let i = 0; i < 6; i += 3) {
      const drag = p[i + 1] < water ? WATER_DRAG : 1;
      v[i] = (p[i] - q[i]) * drag;
      v[i + 1] = (p[i + 1] - q[i + 1]) * drag - GRAVITY * STEP * STEP * (drag < 1 ? 0.4 : 1);
      v[i + 2] = (p[i + 2] - q[i + 2]) * drag;
      q[i] = p[i];
      q[i + 1] = p[i + 1];
      q[i + 2] = p[i + 2];
      p[i] += v[i];
      p[i + 1] += v[i + 1];
      p[i + 2] += v[i + 2];
    }
    this.normal.fill(0);
    for (let it = 0; it < 4; it++) {
      this.keepLength();
      for (let e = 0; e < 6; e += 3) this.project(e);
    }
    // One velocity response per step and end: bounce along the contact normal, friction along the surface.
    let touching = false;
    for (let i = 0; i < 6; i += 3) {
      const n = this.normal;
      const nl = Math.hypot(n[i], n[i + 1], n[i + 2]);
      if (nl === 0) continue;
      touching = true;
      const nx = n[i] / nl;
      const ny = n[i + 1] / nl;
      const nz = n[i + 2] / nl;
      const vn = v[i] * nx + v[i + 1] * ny + v[i + 2] * nz;
      if (vn >= 0) continue;
      const tx = v[i] - vn * nx;
      const ty = v[i + 1] - vn * ny;
      const tz = v[i + 2] - vn * nz;
      const out = -vn * RESTITUTION;
      // A slow contact does not bounce at all (no endless micro-hops).
      const e = out < 0.4 * STEP ? 0 : out;
      q[i] = p[i] - (tx * FRICTION + nx * e);
      q[i + 1] = p[i + 1] - (ty * FRICTION + ny * e);
      q[i + 2] = p[i + 2] - (tz * FRICTION + nz * e);
    }
    this.rollSpeed *= touching ? 0.96 : 1;
    this.roll += this.rollSpeed * STEP;
    this.time += STEP;
    let speed = 0;
    for (let i = 0; i < 6; i += 3) speed += Math.hypot(p[i] - q[i], p[i + 1] - q[i + 1], p[i + 2] - q[i + 2]) / STEP / 2;
    this.still = speed < REST_SPEED && touching ? this.still + STEP : 0;
    if (this.still >= SLEEP_AFTER || this.time >= MAX_TIME) {
      this.asleep = true;
      this.rollSpeed = 0;
      for (let i = 0; i < 6; i++) q[i] = p[i];
    }
  }

  private keepLength(): void {
    const p = this.pos;
    const dx = p[3] - p[0];
    const dy = p[4] - p[1];
    const dz = p[5] - p[2];
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-9) return;
    const k = (d - this.length) / d / 2;
    p[0] += dx * k;
    p[1] += dy * k;
    p[2] += dz * k;
    p[3] -= dx * k;
    p[4] -= dy * k;
    p[5] -= dz * k;
  }

  /** Push one end out of the ground and the solids, remembering the contact normal. */
  private project(i: number): void {
    const p = this.pos;
    const n = this.normal;
    const r = this.radius;
    const g = this.world.ground(p[i], p[i + 2]) + r;
    if (p[i + 1] < g) {
      p[i + 1] = g;
      n[i + 1] = 1;
    }
    for (const s of this.world.solids) {
      const base = s.base ?? 0;
      if (p[i + 1] - r >= s.height || p[i + 1] + r <= base) continue;
      if (p[i] <= s.minX - r || p[i] >= s.maxX + r || p[i + 2] <= s.minZ - r || p[i + 2] >= s.maxZ + r) continue;
      const outs = [p[i] - (s.minX - r), s.maxX + r - p[i], p[i + 2] - (s.minZ - r), s.maxZ + r - p[i + 2], s.height + r - p[i + 1], base > 0 ? p[i + 1] - (base - r) : Infinity];
      let best = 0;
      for (let j = 1; j < 6; j++) if (outs[j] < outs[best]) best = j;
      if (best === 0) (p[i] = s.minX - r), (n[i] = -1);
      else if (best === 1) (p[i] = s.maxX + r), (n[i] = 1);
      else if (best === 2) (p[i + 2] = s.minZ - r), (n[i + 2] = -1);
      else if (best === 3) (p[i + 2] = s.maxZ + r), (n[i + 2] = 1);
      else if (best === 4) (p[i + 1] = s.height + r), (n[i + 1] = 1);
      else (p[i + 1] = base - r), (n[i + 1] = -1);
    }
  }
}
