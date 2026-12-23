import { TUNING } from '../config/tuning';
import { wrapDelta } from '../core/math';
import type { Racer } from '../vehicle/Racer';
import type { Simulation } from './Simulation';

export type RaceMode = 'race' | 'timeAttack' | 'roadRage';
export const MODE_LABEL: Record<RaceMode, string> = { race: 'Race', timeAttack: 'Time Attack', roadRage: 'Road Rage' };
export type RacePhase = 'countdown' | 'running' | 'finished';

export interface Standing { racer: Racer; time: number; estimated: boolean }

/** Regras da prova: grelha, partida, voltas, classificação e fim. */
export class RaceManager {
  phase: RacePhase = 'countdown';
  countdown: number = TUNING.race.countdown;
  time = 0;
  /** Só em Road Rage. */
  timeLeft: number = TUNING.race.rageTime;
  readonly laps: number;
  readonly order: Racer[];
  private readonly lastS: number[] = [];
  private readonly lastPath: number[] = [];
  private lastTick = 4;

  constructor(private readonly sim: Simulation) {
    this.laps = sim.config.laps ?? (sim.config.mode === 'race' ? TUNING.race.laps : sim.config.mode === 'timeAttack' ? 3 : 999);
    this.order = [...sim.racers];
    const { events } = sim;
    if (sim.config.mode === 'roadRage') {
      events.on('takedown', ({ attacker }) => {
        if (attacker.isPlayer) this.timeLeft = Math.min(TUNING.race.rageMaxTime, this.timeLeft + TUNING.race.rageTakedownBonus);
      });
    }
  }

  /** Grelha de duas filas atrás da meta; o jogador parte do fim para haver quem ultrapassar. */
  grid(): void {
    const { racers, physics, track } = this.sim;
    const n = racers.length;
    racers.forEach((r, i) => {
      const slot = r.isPlayer ? n - 1 : i - 1;
      const back = 9 + slot * TUNING.race.gridSpacing;
      const d = n === 1 ? -2.1 : slot % 2 === 0 ? -2.6 : 2.6;
      physics.place(r, 0, track.length - back, d, 0);
      r.progress = -back;
      this.lastS[r.id] = track.length - back;
      this.lastPath[r.id] = 0;
    });
    if (this.sim.config.mode === 'roadRage') this.waves();
    this.rank(true);
  }

  /** Road Rage: rivais espalhados em vagas pela pista, para haver sempre alguém a chegar. */
  private waves(): void {
    const { racers, physics } = this.sim;
    for (const r of racers) {
      if (r.isPlayer) continue;
      const s = TUNING.race.rageWaves[r.id - 1] ?? r.id * 260;
      physics.place(r, 0, s, r.id % 2 ? -3.6 : -0.6, 0);
      r.progress = s;
      this.lastS[r.id] = s;
    }
  }

  step(dt: number): void {
    const { events, racers, track } = this.sim;
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      const tick = Math.ceil(this.countdown);
      if (tick < this.lastTick && tick <= 3) { this.lastTick = tick; events.emit('countdown', { value: tick }); }
      if (this.countdown <= 0) this.phase = 'running';
      return;
    }
    // O relógio continua depois de o jogador cortar a meta, para os rivais registarem o seu próprio tempo.
    this.time += dt;
    for (const r of racers) {
      const lapS = track.lapDistance(r.loc.path, r.loc.s);
      const delta = wrapDelta(lapS - this.lastS[r.id]!, track.length);
      this.lastS[r.id] = lapS;
      if (r.loc.path !== this.lastPath[r.id]) {
        this.lastPath[r.id] = r.loc.path;
        if (r.loc.path > 0) events.emit('shortcut', { racer: r, name: track.shortcuts[r.loc.path - 1]!.name });
      }
      if (r.finished) continue;
      r.progress += delta;
      const lap = Math.floor(r.progress / track.length);
      if (r.progress >= 0 && lap > r.lap) this.completeLap(r, lap);
    }
    this.rank(false);
    if (this.sim.config.mode === 'roadRage' && this.phase === 'running') {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) { this.timeLeft = 0; this.finish(this.sim.player); }
    }
  }

  private completeLap(r: Racer, lap: number): void {
    const t = this.time - r.lapStart;
    r.lap = lap; r.lapStart = this.time; r.lastLap = t;
    const best = t < r.bestLap;
    if (best) r.bestLap = t;
    this.sim.events.emit('lap', { racer: r, time: t, best });
    if (lap >= this.laps) this.finish(r);
  }

  private finish(r: Racer): void {
    if (r.finished) return;
    r.finished = true;
    r.finishTime = this.time;
    this.rank(true);
    this.sim.events.emit('finish', { racer: r });
    if (r.isPlayer) {
      this.phase = 'finished';
      this.sim.setAutopilot(true);
    }
  }

  private rank(silent: boolean): void {
    const o = this.order;
    // Ordenação por inserção: quase sempre já ordenado e sem alocações.
    for (let i = 1; i < o.length; i++) {
      const r = o[i]!;
      let j = i - 1;
      while (j >= 0 && before(r, o[j]!)) {
        const other = o[j]!;
        o[j + 1] = other;
        if (!silent && r.isPlayer && !r.crashed && !other.crashed) this.sim.events.emit('overtake', { racer: r, other });
        j--;
      }
      o[j + 1] = r;
    }
    for (let i = 0; i < o.length; i++) o[i]!.position = i + 1;
  }

  /** Classificação final; quem ainda não cortou a meta recebe um tempo estimado pelo ritmo médio. */
  standings(): Standing[] {
    const goal = this.laps * this.sim.track.length;
    return this.order.map((racer) => {
      if (racer.finished) return { racer, time: racer.finishTime, estimated: false };
      const pace = Math.max(20, racer.progress / Math.max(1, this.time));
      return { racer, time: this.time + (goal - racer.progress) / pace, estimated: true };
    });
  }
}

/** `a` está à frente de `b`? Uma pequena folga evita trocas de posição repetidas lado a lado. */
function before(a: Racer, b: Racer): boolean {
  if (a.finished || b.finished) return a.finished && (!b.finished || a.finishTime < b.finishTime);
  return a.progress > b.progress + 0.6;
}
