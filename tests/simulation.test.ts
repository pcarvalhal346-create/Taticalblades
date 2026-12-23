import { describe, expect, it } from 'vitest';
import { DIFFICULTY, TUNING } from '../src/config/tuning';
import { Simulation, type SimConfig } from '../src/race/Simulation';
import { ATLANTIC_HIGHWAY } from '../src/track/atlanticHighway';
import { Track } from '../src/track/TrackGenerator';
import { NO_UPGRADES, statsFromUpgrades } from '../src/vehicle/stats';

const track = new Track(ATLANTIC_HIGHWAY);
const cfg = (o: Partial<SimConfig> = {}): SimConfig => ({
  mode: 'race', difficulty: 'normal', playerName: 'Teste', playerStats: statsFromUpgrades(NO_UPGRADES), autopilot: true, ...o,
});
const dt = TUNING.sim.dt;

describe('corrida completa em piloto automático', () => {
  it('todos progridem sem teletransporte e a prova termina', () => {
    const sim = new Simulation(track, cfg());
    const log: Record<string, number> = {};
    for (const k of ['crash', 'takedown', 'hit', 'barrier', 'jump', 'land', 'trick', 'nitro', 'overtake', 'nearMiss', 'pickup', 'shortcut', 'bump', 'respawn'] as const)
      sim.events.on(k, () => { log[k] = (log[k] ?? 0) + 1; });
    const causes: Record<string, number> = {};
    sim.events.on('crash', (e) => { causes[e.cause] = (causes[e.cause] ?? 0) + 1; });
    let maxJump = 0, maxOver = 0, maxSpeed = 0;
    let t = 0;
    const prev = sim.racers.map((r) => [r.x, r.z, 0] as [number, number, number]);
    while (t < 420 && sim.race.phase !== 'finished') {
      sim.step(dt); t += dt;
      for (const r of sim.racers) {
        expect(Number.isFinite(r.x + r.y + r.z + r.yaw + r.speed)).toBe(true);
        const p = prev[r.id]!;
        if (!r.crashed && r.invulnerable <= 0) maxJump = Math.max(maxJump, Math.hypot(r.x - p[0], r.z - p[1]));
        p[0] = r.x; p[1] = r.z;
        const [lo, hi] = track.limits(r.loc.path, r.loc.s);
        maxOver = Math.max(maxOver, r.loc.d - hi, lo - r.loc.d);
        maxSpeed = Math.max(maxSpeed, r.speed);
      }
    }
    console.log({ t, maxJump, maxOver, maxKmh: maxSpeed * 3.6, log, causes });
    for (const s of sim.race.standings()) console.log(s.racer.position, s.racer.name, s.time.toFixed(1), 'best', s.racer.bestLap.toFixed(1), 'crash', s.racer.crashes, 'td', s.racer.takedowns, 'top', (s.racer.topSpeed * 3.6).toFixed(0));
    expect(sim.race.phase).toBe('finished');
    expect(maxJump).toBeLessThan(2);
    expect(maxOver).toBeLessThan(0.2);
    expect(maxSpeed * 3.6).toBeLessThan(352);
    expect(sim.player.bestLap).toBeGreaterThan(38);
    void DIFFICULTY;
  });
});
