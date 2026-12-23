import { TUNING } from '../config/tuning';
import type { EventBus } from '../core/EventBus';
import type { SimEvents } from '../core/simEvents';
import type { Track } from '../track/TrackGenerator';
import type { Racer, TrickId } from './Racer';

/** Manobras aéreas: uma por salto, com animação de duração fixa que tem de caber no tempo no ar. */
export class TrickSystem {
  constructor(private readonly track: Track, private readonly events: EventBus<SimEvents>) {}

  /** Tempo restante no ar, estimado por balística sobre o solo atual. */
  airLeft(r: Racer): number {
    const h = Math.max(0, r.y - this.track.groundY(r.loc.path, r.loc.s, r.loc.d));
    const g = TUNING.physics.gravity;
    return (r.vy + Math.sqrt(Math.max(0, r.vy * r.vy + 2 * g * h))) / g;
  }

  step(r: Racer, dt: number): void {
    if (!r.airborne || r.crashed) return;
    if (r.trick) { r.trickT += dt; return; }
    const c = r.controls;
    let id: TrickId | null = null;
    if (c.attackLeft) id = 'superman';
    else if (c.attackRight) id = 'whip';
    else if (c.drift) id = 'flip';
    else if (c.block) id = 'spin';
    c.attackLeft = c.attackRight = false;
    // Saltos demasiado curtos não aceitam manobras: evita quedas por toque acidental.
    if (!id || r.airTime + this.airLeft(r) < TUNING.trick.minAir) return;
    r.trick = id; r.trickT = 0;
    this.events.emit('trick', { racer: r, trick: id });
  }
}
