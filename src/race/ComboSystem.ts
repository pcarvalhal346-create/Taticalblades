import { TUNING } from '../config/tuning';
import type { EventBus } from '../core/EventBus';
import type { SimEvents } from '../core/simEvents';
import type { Racer } from '../vehicle/Racer';

export interface ScorePop { text: string; points: number; tone: 'good' | 'hot' | 'cool' }

/** Pontuação e combo do jogador. Cada ação renova a janela; sofrer uma queda perde o combo. */
export class ComboSystem {
  score = 0;
  count = 0;
  timer = 0;
  best = 0;
  onPop: (p: ScorePop) => void = () => undefined;

  constructor(private readonly player: Racer, private readonly events: EventBus<SimEvents>, private readonly addNitro: (n: number) => void) {
    const S = TUNING.score;
    const me = (r: Racer): boolean => r === player && !player.finished;
    this.events.on('hit', ({ attacker, target, blocked, counter, kind }) => {
      if (counter && me(target)) this.add('Contra-ataque', S.counter, 'cool');
      else if (me(attacker) && !blocked) this.add(kind === 'kick' ? 'Pontapé' : kind === 'ram' ? 'Encosto' : 'Golpe', S.hit, 'good');
    });
    this.events.on('takedown', ({ attacker, target }) => { if (me(attacker)) this.add(`Takedown · ${target.name}`, S.takedown, 'hot', 2); });
    this.events.on('nearMiss', ({ racer }) => { if (me(racer)) this.add('Por um triz', S.nearMiss, 'cool'); });
    this.events.on('overtake', ({ racer }) => { if (me(racer)) this.add('Ultrapassagem', S.overtake, 'cool'); });
    this.events.on('drift', ({ racer, seconds }) => { if (me(racer) && seconds > 0.6) this.add('Derrapagem', Math.round(seconds * S.driftPerSecond), 'cool'); });
    this.events.on('pickup', ({ racer }) => { if (me(racer)) this.score += S.pickup; });
    this.events.on('land', ({ racer, airTime, trick, failed }) => {
      if (!me(racer)) return;
      if (failed) { this.add('Aterragem torta', 0, 'hot'); this.break(); return; }
      if (trick) this.add(TUNING.trick.list[trick].name, TUNING.trick.list[trick].score, 'hot', 2);
      else if (airTime > 0.6) this.add('Salto', Math.round(airTime * S.airPerSecond), 'cool');
    });
    this.events.on('crash', ({ racer }) => { if (racer === player) this.break(); });
  }

  get multiplier(): number {
    return Math.min(TUNING.combo.maxMultiplier, 1 + Math.floor(this.count / TUNING.combo.stepsPerMultiplier));
  }

  private add(text: string, points: number, tone: ScorePop['tone'], steps = 1): void {
    if (points > 0) {
      this.count += steps;
      this.best = Math.max(this.best, this.count);
      this.timer = TUNING.combo.window;
      if (this.count > 1) this.addNitro(TUNING.nitro.gain.comboStep * Math.min(4, this.multiplier));
    }
    const total = points * this.multiplier;
    this.score += total;
    this.onPop({ text, points: total, tone });
  }

  private break(): void { this.count = 0; this.timer = 0; }

  step(dt: number): void {
    if (this.timer > 0 && !this.player.airborne && (this.timer -= dt) <= 0) this.count = 0;
  }
}
