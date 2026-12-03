import { isRecord, loadJSON, saveJSON } from '../utils/storage';
import type { KartPhysics } from '../vehicles/KartPhysics';

// Time-trial ghost: the best run per track, sampled at 20 Hz and stored in
// localStorage (compact: rounded numbers, flat array).

export interface GhostData {
  version: 1;
  track: string;
  character: string;
  time: number;
  hz: number;
  /** Flat [x, y, z, heading] per sample, starting at race time 0. */
  frames: number[];
}

const HZ = 20;

export class GhostRecorder {
  private readonly frames: number[] = [];
  private next = 0;

  constructor(private readonly track: string, private readonly character: string) {}

  sample(time: number, k: KartPhysics): void {
    while (this.next <= time) {
      this.frames.push(round(k.x), round(k.y), round(k.z), Math.round(k.heading * 1000) / 1000);
      this.next += 1 / HZ;
    }
  }

  finish(time: number): GhostData {
    return { version: 1, track: this.track, character: this.character, time, hz: HZ, frames: this.frames.slice() };
  }

  /** Interpolated ghost state at race time t (null past the end). */
  static sampleAt(g: GhostData, t: number): { x: number; y: number; z: number; h: number } | null {
    const n = g.frames.length / 4;
    if (n < 2) return null;
    const f = t * g.hz;
    const i = Math.floor(f);
    if (i < 0) return { x: g.frames[0]!, y: g.frames[1]!, z: g.frames[2]!, h: g.frames[3]! };
    if (i >= n - 1) {
      const b = (n - 1) * 4;
      return { x: g.frames[b]!, y: g.frames[b + 1]!, z: g.frames[b + 2]!, h: g.frames[b + 3]! };
    }
    const a = i * 4;
    const b = a + 4;
    const u = f - i;
    let dh = g.frames[b + 3]! - g.frames[a + 3]!;
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    return {
      x: g.frames[a]! + (g.frames[b]! - g.frames[a]!) * u,
      y: g.frames[a + 1]! + (g.frames[b + 1]! - g.frames[a + 1]!) * u,
      z: g.frames[a + 2]! + (g.frames[b + 2]! - g.frames[a + 2]!) * u,
      h: g.frames[a + 3]! + dh * u,
    };
  }
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

export function isGhost(v: unknown): v is GhostData {
  return (
    isRecord(v) && v.version === 1 && typeof v.track === 'string' && typeof v.character === 'string' &&
    typeof v.time === 'number' && typeof v.hz === 'number' && v.hz > 0 && Array.isArray(v.frames) &&
    v.frames.length % 4 === 0 && v.frames.every((x) => typeof x === 'number' && Number.isFinite(x))
  );
}

export function loadGhost(track: string): GhostData | null {
  return loadJSON<GhostData | null>(`ghost:${track}`, null, (v): v is GhostData | null => v === null || isGhost(v));
}

/** Saves if faster than the stored ghost. Returns true when saved. */
export function saveGhostIfBest(g: GhostData): boolean {
  const cur = loadGhost(g.track);
  if (cur && cur.time <= g.time) return false;
  return saveJSON(`ghost:${g.track}`, g);
}
