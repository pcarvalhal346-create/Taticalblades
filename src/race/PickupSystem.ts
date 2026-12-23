import { TUNING } from '../config/tuning';
import type { EventBus } from '../core/EventBus';
import type { SimEvents } from '../core/simEvents';
import { wrapDelta } from '../core/math';
import type { Track } from '../track/TrackGenerator';
import type { Racer } from '../vehicle/Racer';

/** Power-ups fixos na pista que reaparecem ao fim de alguns segundos. */
export class PickupSystem {
  /** Tempo até reaparecer; <= 0 significa disponível. */
  readonly timers: Float32Array;

  constructor(private readonly track: Track, private readonly events: EventBus<SimEvents>) {
    this.timers = new Float32Array(track.def.pickups.length);
  }

  step(racers: readonly Racer[], dt: number): void {
    const defs = this.track.def.pickups;
    for (let i = 0; i < defs.length; i++) {
      if (this.timers[i]! > 0) { this.timers[i]! -= dt; continue; }
      const p = defs[i]!;
      for (const r of racers) {
        if (r.crashed || r.loc.path !== p.path || Math.abs(r.loc.d - p.d) > TUNING.pickups.radius) continue;
        if (Math.abs(wrapDelta(r.loc.s - p.s, p.path === 0 ? this.track.length : 1e9)) > 2.2) continue;
        if (r.y - this.track.groundY(p.path, r.loc.s, r.loc.d) > 3) continue;
        this.timers[i] = TUNING.pickups.respawn;
        if (p.kind === 'shield') {
          r.shield = 1;
          r.health = Math.min(r.stats.health, r.health + r.stats.health * 0.35);
        }
        this.events.emit('pickup', { racer: r, def: p, index: i });
        break;
      }
    }
  }
}
