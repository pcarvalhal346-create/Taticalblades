import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config/tuning';
import { NitroSystem } from '../src/nitro/NitroSystem';
import { ProgressionSystem, STAGES, type RaceResult } from '../src/progression/ProgressionSystem';
import { SaveManager, type StorageLike } from '../src/progression/SaveManager';
import { Simulation } from '../src/race/Simulation';
import { ATLANTIC_HIGHWAY } from '../src/track/atlanticHighway';
import { Track } from '../src/track/TrackGenerator';
import { makeFrame } from '../src/track/TrackPath';
import { NO_UPGRADES, statsFromUpgrades } from '../src/vehicle/stats';

const track = new Track(ATLANTIC_HIGHWAY);
const dt = TUNING.sim.dt;
const start = (opponents = 1): Simulation => {
  const sim = new Simulation(track, { mode: 'race', difficulty: 'normal', playerName: 'T', playerStats: statsFromUpgrades(NO_UPGRADES), opponents, traffic: 0, seed: 3 });
  sim.race.phase = 'running';
  return sim;
};
const memory = (raw?: string): StorageLike & { v: string | null } => ({
  v: raw ?? null, getItem() { return this.v; }, setItem(_k, v) { this.v = v; }, removeItem() { this.v = null; },
});
const result = (o: Partial<RaceResult> = {}): RaceResult => ({ mode: 'race', position: 1, time: 150, bestLap: 50, score: 1000, takedowns: 0, bestCombo: 0, ...o });

describe('pista', () => {
  it('é fechada, tem 3 a 4 km e desníveis', () => {
    expect(track.length).toBeGreaterThan(3000);
    expect(track.length).toBeLessThan(4000);
    const a = track.main.frameAt(0, makeFrame()), y0 = a.y, x0 = a.x;
    const b = track.main.frameAt(track.length - 0.01, makeFrame());
    expect(Math.hypot(b.x - x0, b.y - y0)).toBeLessThan(0.5);
    let lo = Infinity, hi = -Infinity;
    for (let s = 0; s < track.length; s += 20) { const { y } = track.main.frameAt(s, makeFrame()); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    expect(hi - lo).toBeGreaterThan(10);
  });
  it('localizar inverte a conversão para mundo', () => {
    const sim = start();
    for (let s = 5; s < track.length; s += 97) {
      sim.physics.place(sim.player, 0, s, 3, 0);
      track.locate(sim.player.x, sim.player.z, sim.player.loc);
      expect(Math.abs(track.forwardDelta(sim.player.loc.s, s))).toBeLessThan(0.6);
      expect(sim.player.loc.d).toBeCloseTo(3, 0);
    }
  });
});

describe('física', () => {
  it('acelera de forma progressiva e estabiliza perto dos 280 km/h', () => {
    const sim = start(0);
    const p = sim.player;
    sim.setAutopilot(true);
    let first = 0;
    for (let t = 0; t < 1; t += dt) sim.step(dt);
    first = p.speed * 3.6;
    expect(first).toBeGreaterThan(40);
    expect(first).toBeLessThan(110);
    // Sem nitro: ~263 km/h de origem e perto de 280 com melhorias.
    const full = statsFromUpgrades({ engine: 5, accel: 5, vmax: 5, brakes: 5, grip: 5, nitro: 5, armor: 5, combat: 5 });
    expect(p.stats.vmax * 3.6).toBeGreaterThan(250);
    expect(full.vmax * 3.6).toBeGreaterThan(p.stats.vmax * 3.6);
    expect(full.vmax * 3.6).toBeLessThan(300);
  });
  it('a mesma semente dá exatamente a mesma corrida', () => {
    const run = (): number[] => {
      const sim = start(3); sim.setAutopilot(true);
      for (let t = 0; t < 15; t += dt) sim.step(dt);
      return sim.racers.flatMap((r) => [r.x, r.z, r.speed]);
    };
    expect(run()).toEqual(run());
  });
});

describe('nitro', () => {
  it('o nível depende da energia no momento da ativação', () => {
    expect([0, 10, 60, 100].map((e) => NitroSystem.levelFor(e))).toEqual([-1, 0, 1, 2]);
  });
  it('gasta energia, respeita o máximo e desliga ao largar', () => {
    const sim = start(0), p = sim.player;
    sim.nitro.add(p, 500);
    expect(p.energy).toBe(TUNING.nitro.max);
    p.controls.nitro = true; sim.nitro.step(p, dt);
    expect(p.nitroLevel).toBe(2);
    sim.nitro.step(p, 0.5);
    expect(p.energy).toBeLessThan(TUNING.nitro.max);
    p.controls.nitro = false; sim.nitro.step(p, dt);
    expect(p.nitroOn).toBe(false);
  });
});

describe('combate', () => {
  const duel = (): { sim: Simulation; me: Simulation['player']; foe: Simulation['player'] } => {
    const sim = start(1), me = sim.player, foe = sim.racers[1]!;
    sim.physics.place(me, 0, 300, 0, 30); sim.physics.place(foe, 0, 300, 1.4, 30);
    foe.invulnerable = me.invulnerable = 0;
    return { sim, me, foe };
  };
  const fight = (sim: Simulation, seconds: number): void => { for (let t = 0; t < seconds; t += dt) sim.combat.step(sim.racers, dt); };
  it('só acerta depois da antecipação visível e apenas do lado certo', () => {
    const { sim, me, foe } = duel();
    me.controls.attackRight = true;
    fight(sim, TUNING.combat.punch.windup * 0.6);
    expect(foe.health).toBe(foe.stats.health);
    fight(sim, 0.4);
    expect(foe.health).toBeLessThan(foe.stats.health);
    const b = duel();
    b.me.controls.attackLeft = true;
    fight(b.sim, 0.6);
    expect(b.foe.health).toBe(b.foe.stats.health);
  });
  it('bloquear reduz o dano e o bloqueio perfeito desequilibra o atacante', () => {
    const { sim, me, foe } = duel();
    me.controls.attackRight = true;
    fight(sim, 0.05); foe.controls.block = true; fight(sim, 0.25);
    expect(foe.stats.health - foe.health).toBeLessThan(TUNING.combat.punch.damage * 0.3);
    expect(me.phase).toBe('stagger');
  });
  it('resistência a zero dá takedown a quem bateu', () => {
    const { sim, me, foe } = duel();
    foe.health = 1; me.controls.attackRight = true;
    fight(sim, 0.5);
    expect(foe.crashed).toBe(true);
    expect(me.takedowns).toBe(1);
  });
  it('um golpe já iniciado termina mesmo que a mota salte', () => {
    const { sim, me } = duel();
    me.controls.attackRight = true; fight(sim, 0.05);
    me.airborne = true; fight(sim, 1);
    expect(me.phase).toBe('idle');
  });
});

describe('gravação e progressão', () => {
  it('dados corrompidos ou fora dos limites não impedem o arranque', () => {
    expect(new SaveManager(memory('{lixo'), 'media').data.money).toBe(500);
    const d = new SaveManager(memory(JSON.stringify({ money: -5, upgrades: { engine: 99, grip: 'x' }, settings: { quality: 'ultra', volume: 7 }, paint: { body: 'red' } })), 'media').data;
    expect([d.money, d.upgrades.engine, d.upgrades.grip, d.settings.quality, d.settings.volume]).toEqual([0, TUNING.economy.maxLevel, 0, 'media', 1]);
    expect(typeof d.paint.body).toBe('number');
  });
  it('compra melhorias só com dinheiro e guarda-as', () => {
    const store = memory();
    const save = new SaveManager(store, 'media'), prog = new ProgressionSystem(save);
    expect(prog.buy('engine')).toBe(false);
    save.data.money = 1000;
    expect(prog.buy('engine')).toBe(true);
    expect(save.data.money).toBe(400);
    const again = new SaveManager(store, 'media');
    expect(again.data.upgrades.engine).toBe(1);
    expect(new ProgressionSystem(again).stats.vmax).toBeGreaterThanOrEqual(statsFromUpgrades(NO_UPGRADES).vmax);
  });
  it('a carreira só avança na etapa atual e quando o objetivo é cumprido', () => {
    const save = new SaveManager(memory(), 'media'), prog = new ProgressionSystem(save);
    expect(prog.settle(result({ position: 4 }), 0).stageCleared).toBe(false);
    expect(save.data.stage).toBe(0);
    prog.settle(result({ position: 2 }), 0);
    expect(save.data.stage).toBe(1);
    prog.settle(result({ position: 1 }), 0);
    expect(save.data.stage).toBe(1);
    expect(STAGES).toHaveLength(6);
  });
});
