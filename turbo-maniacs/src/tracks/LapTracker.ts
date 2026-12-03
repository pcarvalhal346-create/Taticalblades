// Sequential checkpoint + lap logic. Pure (no three.js) so it is unit tested.
//
// Checkpoint 0 is the finish line. Karts start behind it with lap = 0; the
// first forward crossing starts lap 1. A lap only completes when every
// checkpoint was crossed forward, in order. Reversing back over the last
// checkpoint un-passes it, so wiggling across the line never counts twice.

export interface CheckpointPlane {
  x: number;
  y: number;
  z: number;
  /** Forward normal (unit, planar). */
  nx: number;
  nz: number;
  /** Right vector (unit, planar). */
  rx: number;
  rz: number;
  /** Half extent along the right vector. */
  halfWidth: number;
  /** Distance along the main path. */
  s: number;
}

export type LapEvent = 'none' | 'start' | 'checkpoint' | 'lap' | 'finish' | 'reverted';

export class LapTracker {
  lap = 0;
  /** Index of the next checkpoint to cross. */
  next = 0;
  finished = false;
  lapStartTime = 0;
  lapTimes: number[] = [];
  finishTime = -1;
  /** Time the last checkpoint was crossed (for stuck/AI logic). */
  lastCheckpointTime = 0;

  constructor(
    readonly checkpoints: CheckpointPlane[],
    readonly totalLaps: number,
  ) {
    if (checkpoints.length < 2) throw new Error('need at least two checkpoints');
  }

  reset(): void {
    this.lap = 0;
    this.next = 0;
    this.finished = false;
    this.lapTimes = [];
    this.finishTime = -1;
    this.lapStartTime = 0;
  }

  /** Number of checkpoints passed in total (monotonic while racing forward). */
  get passedCount(): number {
    if (this.lap === 0) return 0;
    return (this.lap - 1) * this.checkpoints.length + (this.next === 0 ? this.checkpoints.length : this.next);
  }

  /** Last checkpoint passed (where the kart should respawn from). */
  get lastIndex(): number {
    return (this.next - 1 + this.checkpoints.length) % this.checkpoints.length;
  }

  /** Feed the kart's previous and current position for one simulation step. */
  update(px: number, py: number, pz: number, cx: number, cy: number, cz: number, time: number): LapEvent {
    if (this.finished) return 'none';
    const n = this.checkpoints.length;
    const cp = this.checkpoints[this.next]!;
    if (crossed(cp, px, py, pz, cx, cy, cz) === 1) {
      return this.advance(time);
    }
    // backwards over the most recently passed checkpoint?
    if (this.lap > 0) {
      const prevIdx = (this.next - 1 + n) % n;
      const prev = this.checkpoints[prevIdx]!;
      if (crossed(prev, px, py, pz, cx, cy, cz) === -1) {
        if (prevIdx === 0) {
          // undo the lap start / lap completion
          if (this.lap === 1) {
            this.lap = 0;
          } else {
            this.lap -= 1;
            const t = this.lapTimes.pop();
            if (t !== undefined) this.lapStartTime -= t;
          }
        }
        this.next = prevIdx;
        return 'reverted';
      }
    }
    return 'none';
  }

  private advance(time: number): LapEvent {
    const n = this.checkpoints.length;
    this.lastCheckpointTime = time;
    if (this.next === 0) {
      if (this.lap === 0) {
        this.lap = 1;
        this.lapStartTime = time;
        this.next = 1;
        return 'start';
      }
      this.lapTimes.push(time - this.lapStartTime);
      this.lapStartTime = time;
      if (this.lap >= this.totalLaps) {
        this.finished = true;
        this.finishTime = time;
        this.next = 1;
        return 'finish';
      }
      this.lap += 1;
      this.next = 1;
      return 'lap';
    }
    this.next = (this.next + 1) % n;
    return 'checkpoint';
  }
}

/** +1 forward crossing, -1 backward crossing, 0 none. */
export function crossed(
  cp: CheckpointPlane,
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
): number {
  const a = (px - cp.x) * cp.nx + (pz - cp.z) * cp.nz;
  const b = (cx - cp.x) * cp.nx + (cz - cp.z) * cp.nz;
  if ((a < 0) === (b < 0)) return 0;
  // interpolate the crossing point and test the lateral extent
  const t = a / (a - b);
  const ix = px + (cx - px) * t;
  const iy = py + (cy - py) * t;
  const iz = pz + (cz - pz) * t;
  const lat = (ix - cp.x) * cp.rx + (iz - cp.z) * cp.rz;
  if (Math.abs(lat) > cp.halfWidth) return 0;
  if (Math.abs(iy - cp.y) > 25) return 0;
  return a < 0 ? 1 : -1;
}

/** Continuous race score used to rank karts (higher = further ahead). */
export function raceScore(tracker: LapTracker, progressToNext: number): number {
  if (tracker.finished) return 1e9 - tracker.finishTime;
  return tracker.passedCount + Math.min(0.999, Math.max(0, progressToNext));
}
