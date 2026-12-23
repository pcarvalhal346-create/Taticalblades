import { TUNING } from '../config/tuning';
import type { EventBus } from '../core/EventBus';
import type { SimEvents } from '../core/simEvents';
import type { Racer } from '../vehicle/Racer';

const N = TUNING.nitro;

/** Energia de nitro: carregamento por eventos de jogo e três níveis de intensidade. */
export class NitroSystem {
  constructor(private readonly events: EventBus<SimEvents>) {
    const g = N.gain;
    events.on('pickup', ({ racer, def }) => { if (def.kind === 'nitro') this.add(racer, g.pickup); });
    events.on('overtake', ({ racer }) => this.add(racer, g.overtake));
    events.on('nearMiss', ({ racer }) => this.add(racer, g.nearMiss));
    events.on('takedown', ({ attacker }) => this.add(attacker, g.takedown));
    events.on('hit', ({ attacker, blocked }) => { if (!blocked) this.add(attacker, g.hit); });
    events.on('land', ({ racer, airTime, trick, failed }) => {
      if (airTime > 0.45) this.add(racer, airTime * g.airPerSecond);
      if (trick && !failed) this.add(racer, g.trick);
    });
  }

  add(r: Racer, amount: number): void {
    r.energy = Math.min(N.max, r.energy + amount * r.stats.nitroGain);
  }

  static levelFor(energy: number): number {
    for (let i = N.levels.length - 1; i >= 0; i--) if (energy >= N.levels[i]!.minEnergy) return i;
    return -1;
  }

  step(r: Racer, dt: number): void {
    if (r.nitroOn) {
      r.nitroTime += dt;
      r.energy = Math.max(0, r.energy - N.levels[r.nitroLevel]!.drain * r.stats.nitroDrain * dt);
      if (r.energy <= 0 || r.crashed || !r.controls.nitro) {
        r.nitroLevel = -1;
        this.events.emit('nitroEnd', { racer: r });
      }
      return;
    }
    if (r.crashed) return;
    const slipping = r.drifting && Math.abs(r.slip) > 2.5;
    this.add(r, (N.gain.passive + (slipping ? N.gain.driftPerSecond : 0)) * dt);
    if (r.controls.nitro) {
      const level = NitroSystem.levelFor(r.energy);
      if (level >= 0) {
        r.nitroLevel = level;
        r.nitroTime = 0;
        this.events.emit('nitro', { racer: r, level });
      }
    }
  }
}
