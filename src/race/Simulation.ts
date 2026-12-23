import type { PaintScheme } from '../config/paint';
import { DIFFICULTY, TUNING, type Difficulty } from '../config/tuning';
import { OpponentAI, type AiWorld } from '../ai/OpponentAI';
import { PERSONALITIES, type Personality } from '../ai/personalities';
import { SpeedProfile } from '../ai/SpeedProfile';
import { CombatSystem } from '../combat/CombatSystem';
import { EventBus } from '../core/EventBus';
import { createRng } from '../core/math';
import type { SimEvents } from '../core/simEvents';
import { NitroSystem } from '../nitro/NitroSystem';
import type { Track } from '../track/TrackGenerator';
import { TrafficSystem } from '../traffic/TrafficSystem';
import { Racer } from '../vehicle/Racer';
import { statsFromUpgrades, type BikeStats } from '../vehicle/stats';
import { TrickSystem } from '../vehicle/TrickSystem';
import type { BikeVariant } from '../vehicle/variants';
import { VehiclePhysics } from '../vehicle/VehiclePhysics';
import { ComboSystem } from './ComboSystem';
import { PickupSystem } from './PickupSystem';
import { RaceManager, type RaceMode } from './RaceManager';

export interface SimConfig {
  mode: RaceMode;
  difficulty: Difficulty;
  playerName: string;
  playerStats: BikeStats;
  opponents?: number;
  traffic?: number;
  laps?: number;
  /** O jogador é conduzido pela IA (menu principal e testes). */
  autopilot?: boolean;
  seed?: number;
}
export interface Look { variant: BikeVariant; paint: PaintScheme }

const profiles = new WeakMap<Track, SpeedProfile>();
const AUTOPILOT: Personality = { ...PERSONALITIES[2]!, name: 'Auto', nitroAt: 40, aggression: 0.5, daring: 0.6 };

/** Raiz da simulação: junta os sistemas e avança-os a passo fixo. Não conhece WebGL, DOM nem áudio. */
export class Simulation {
  readonly events = new EventBus<SimEvents>();
  readonly racers: Racer[] = [];
  readonly player: Racer;
  readonly rivals: Personality[] = [];
  readonly physics: VehiclePhysics;
  readonly combat: CombatSystem;
  readonly nitro: NitroSystem;
  readonly tricks: TrickSystem;
  readonly traffic: TrafficSystem;
  readonly pickups: PickupSystem;
  readonly combo: ComboSystem;
  readonly race: RaceManager;
  private readonly ais: OpponentAI[] = [];
  private playerAi: OpponentAI | null = null;
  private readonly aiWorld: AiWorld;
  time = 0;

  constructor(readonly track: Track, readonly config: SimConfig) {
    const rng = createRng(config.seed ?? 1234);
    const diff = DIFFICULTY[config.difficulty];
    this.physics = new VehiclePhysics(track, this.events);
    this.nitro = new NitroSystem(this.events);
    this.combat = new CombatSystem(this.events, this.physics);
    this.tricks = new TrickSystem(track, this.events);
    const rage = config.mode === 'roadRage';
    const solo = config.mode === 'timeAttack';
    this.traffic = new TrafficSystem(track, this.events, config.traffic ?? (solo ? 0 : TUNING.traffic.count));
    this.pickups = new PickupSystem(track, this.events);

    this.player = new Racer(0, config.playerName, true, config.playerStats);
    this.racers.push(this.player);
    const count = solo ? 0 : Math.min(config.opponents ?? TUNING.race.opponents, PERSONALITIES.length);
    const base = statsFromUpgrades({ engine: 2, accel: 2, vmax: 2, brakes: 2, grip: 2, nitro: 1, armor: 0, combat: 0 });
    for (let i = 0; i < count; i++) {
      const p = PERSONALITIES[i]!;
      const tuned: Personality = { ...p, skill: p.skill * diff.skill, aggression: Math.min(1, p.aggression * diff.aggression + (rage ? 0.25 : 0)) };
      this.rivals.push(tuned);
      // Em Road Rage todos têm uma mota igual à do jogador: o que conta é o combate, não o motor.
      const stats: BikeStats = rage
        ? { ...config.playerStats, vmax: config.playerStats.vmax * p.pace, health: base.health * TUNING.combat.rageHealth, damage: base.damage }
        : { ...base, vmax: base.vmax * p.pace * diff.vmax, accel: base.accel * (0.9 + diff.vmax * 0.1) };
      this.racers.push(new Racer(i + 1, p.name, false, stats, diff.damage));
    }
    let profile = profiles.get(track);
    if (!profile) profiles.set(track, (profile = new SpeedProfile(track)));
    this.aiWorld = {
      track, racers: this.racers, traffic: this.traffic, physics: this.physics,
      combat: this.combat, tricks: this.tricks, profile, rng, pack: rage,
    };
    this.race = new RaceManager(this);
    this.race.grid();
    for (let i = 0; i < count; i++) this.ais.push(new OpponentAI(this.racers[i + 1]!, this.rivals[i]!, this.aiWorld));
    if (config.autopilot) this.setAutopilot(true);
    this.combo = new ComboSystem(this.player, this.events, (n) => this.nitro.add(this.player, n));
  }

  setAutopilot(on: boolean): void {
    this.playerAi = on ? new OpponentAI(this.player, AUTOPILOT, this.aiWorld) : null;
  }

  step(dt: number): void {
    this.time += dt;
    const live = this.race.phase !== 'countdown';
    if (live) {
      for (const ai of this.ais) ai.step(dt);
      this.playerAi?.step(dt);
    } else {
      // Na grelha só se ouve o motor: a mota não sai antes do sinal.
      for (const r of this.racers) { r.rpm += ((r.isPlayer ? 0.2 + r.controls.throttle * 0.7 : 0.4) - r.rpm) * dt * 6; }
    }
    if (live) {
      for (const r of this.racers) {
        this.tricks.step(r, dt);
        this.physics.step(r, dt);
        this.nitro.step(r, dt);
      }
      this.combat.step(this.racers, dt);
      this.pickups.step(this.racers, dt);
    }
    this.traffic.step(this.racers, this.physics, dt);
    this.combo.step(dt);
    this.race.step(dt);
  }
}
