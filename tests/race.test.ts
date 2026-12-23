import { describe, expect, it } from 'vitest';
import { DIFFICULTY, TUNING } from '../src/config/tuning';
import type { RaceMode } from '../src/race/RaceManager';
import { Simulation, type SimConfig } from '../src/race/Simulation';
import { ATLANTIC_HIGHWAY } from '../src/track/atlanticHighway';
import { Track } from '../src/track/TrackGenerator';
import { NO_UPGRADES, statsFromUpgrades } from '../src/vehicle/stats';
import { HumanBot } from './humanBot';

const track = new Track(ATLANTIC_HIGHWAY);
const dt = TUNING.sim.dt;
const cfg = (o: Partial<SimConfig> = {}): SimConfig => ({
  mode: 'race', difficulty: 'normal', playerName: 'Teste', playerStats: statsFromUpgrades(NO_UPGRADES), seed: 7, ...o,
});
function play(o: Partial<SimConfig>, skill: 'novato' | 'experiente', each: (s: Simulation) => void = () => undefined): Simulation {
  const sim = new Simulation(track, cfg(o));
  sim.physics.playerAssist = 0.85;
  const bot = new HumanBot(sim, skill);
  for (let t = 0; t < 420 && sim.race.phase !== 'finished'; t += dt) { bot.step(dt); sim.step(dt); each(sim); }
  return sim;
}

describe('provas completas', () => {
  it('corrida: ninguém se teletransporta, atravessa barreiras ou excede os limites físicos', () => {
    const prev = new Map<number, [number, number]>();
    let jump = 0, over = 0, top = 0;
    const sim = play({}, 'experiente', (s) => {
      for (const r of s.racers) {
        const p = prev.get(r.id);
        if (p && !r.crashed && r.invulnerable <= 0) jump = Math.max(jump, Math.hypot(r.x - p[0], r.z - p[1]));
        prev.set(r.id, [r.x, r.z]);
        const [lo, hi] = track.limits(r.loc.path, r.loc.s);
        over = Math.max(over, r.loc.d - hi, lo - r.loc.d);
        top = Math.max(top, r.speed * 3.6);
      }
    });
    expect(sim.race.phase).toBe('finished');
    expect(jump).toBeLessThan(2);
    expect(over).toBeLessThan(0.2);
    expect(top).toBeLessThan(352);
    expect(sim.player.bestLap).toBeGreaterThan(40);
    expect(sim.player.bestLap).toBeLessThan(56);
  });

  it('depois de o jogador terminar, cada rival fica com o seu próprio tempo', () => {
    const sim = play({ laps: 1 }, 'experiente');
    sim.setAutopilot(true);
    for (let t = 0; t < 12; t += dt) sim.step(dt);
    const times = sim.race.standings().map((s) => s.time);
    expect(new Set(times.map((t) => t.toFixed(3))).size).toBe(times.length);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('um principiante só com teclado acaba a prova sem estar sempre no chão', () => {
    const sim = play({ mode: 'timeAttack', laps: 2 }, 'novato');
    expect(sim.race.phase).toBe('finished');
    expect(sim.player.crashes).toBeLessThanOrEqual(2);
    expect(sim.player.bestLap).toBeLessThan(75);
  });

  it('Road Rage: há combate suficiente e o tempo acaba', () => {
    let hits = 0, downs = 0;
    for (const seed of [1, 2, 3]) {
      const sim = new Simulation(track, cfg({ mode: 'roadRage', seed }));
      sim.physics.playerAssist = 0.85;
      sim.events.on('hit', (e) => { if (e.attacker.isPlayer) hits++; });
      const bot = new HumanBot(sim);
      let t = 0;
      for (; t < 600 && sim.race.phase !== 'finished'; t += dt) { bot.step(dt); sim.step(dt); }
      expect(sim.race.phase).toBe('finished');
      downs += sim.player.takedowns;
    }
    expect(hits).toBeGreaterThan(20);
    expect(downs).toBeGreaterThan(3);
  });
});

describe('justiça dos rivais', () => {
  it('a dificuldade altera capacidades constantes e nunca a física', () => {
    expect(DIFFICULTY.facil.vmax).toBeLessThan(DIFFICULTY.normal.vmax);
    expect(DIFFICULTY.normal.vmax).toBeLessThan(DIFFICULTY.dificil.vmax);
  });

  it('a faixa livre nunca tem trânsito', () => {
    const sim = new Simulation(track, cfg({ autopilot: true }));
    for (let t = 0; t < 40; t += dt) sim.step(dt);
    const lane = TUNING.traffic.lanes.free;
    expect(sim.traffic.vehicles.length).toBeGreaterThan(5);
    for (const v of sim.traffic.vehicles) expect(Math.abs(v.d - lane)).toBeGreaterThan(2);
  });

  it.each<RaceMode>(['race', 'timeAttack', 'roadRage'])('%s: o número de pilotos é o esperado', (mode) => {
    expect(new Simulation(track, cfg({ mode })).racers.length).toBe(mode === 'timeAttack' ? 1 : 8);
  });
});
