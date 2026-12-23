import { Vector3 } from 'three';
import { wrapAngle } from '../src/core/math';
import { TUNING } from '../src/config/tuning';
import { SpeedProfile } from '../src/ai/SpeedProfile';
import type { Simulation } from '../src/race/Simulation';

interface Keys { left: boolean; right: boolean; brake: boolean; nitro: boolean; drift: boolean; q: boolean; e: boolean }
const NONE: Keys = { left: false, right: false, brake: false, nitro: false, drift: false, q: false, e: false };

/**
 * Jogador "humano": teclas digitais, decisões a 12 Hz e reação atrasada.
 * Serve para medir se o jogo se conduz bem com um teclado, coisa que a IA analógica não revela.
 */
export class HumanBot {
  private queue: Keys[] = [];
  private t = 0;
  private readonly aim = new Vector3();
  private readonly profile: SpeedProfile;
  steerChanges = 0;
  private lastSteer = 0;

  constructor(private readonly sim: Simulation, private readonly skill: 'novato' | 'experiente' = 'experiente', private readonly fights = true) {
    this.profile = new SpeedProfile(sim.track);
  }

  step(dt: number): void {
    const c = this.sim.player.controls;
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 1 / 12;
    this.queue.push(this.decide());
    const lag = this.skill === 'novato' ? 3 : 2;
    const k = this.queue.length > lag ? this.queue.shift()! : NONE;
    c.steer = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    if (c.steer !== this.lastSteer) { this.steerChanges++; this.lastSteer = c.steer; }
    c.throttle = k.brake ? 0 : 1; c.brake = k.brake ? 1 : 0;
    c.nitro = k.nitro; c.drift = k.drift;
    if (k.q) c.attackLeft = true;
    if (k.e) c.attackRight = true;
  }

  private decide(): Keys {
    const { sim } = this;
    const p = sim.player, { track } = sim;
    const v = Math.max(12, p.speed);
    let lane = TUNING.traffic.lanes.free;
    // Desvia-se de motas à frente como faria um jogador atento.
    for (const r of sim.racers) {
      if (r === p || r.loc.path !== p.loc.path) continue;
      const ds = track.forwardDelta(p.loc.s, r.loc.s);
      if (ds > 0 && ds < 22 && Math.abs(r.loc.d - lane) < 1.2 && p.speed > r.speed) lane = r.loc.d + (r.loc.d < lane ? 1.8 : -1.8);
    }
    let match = Infinity;
    if (this.fights && sim.config.mode === 'roadRage') {
      let best = 30;
      for (const r of sim.racers) {
        if (r === p || r.crashed || r.invulnerable > 0 || r.loc.path !== p.loc.path) continue;
        const ds = track.forwardDelta(p.loc.s, r.loc.s);
        if (ds > -4 && ds < best) {
          best = ds; lane = r.loc.d + (r.loc.d > p.loc.d ? -1.5 : 1.5);
          // Lado a lado alivia o acelerador, como quem quer mesmo acertar.
          match = ds < 3 ? r.speed + 1 + ds : Infinity;
        }
      }
    }
    const path = track.paths[p.loc.path]!;
    const s = p.loc.s + v * 0.62;
    if (p.loc.path > 0 && s > path.length) track.worldAt(0, track.shortcuts[p.loc.path - 1]!.to + s - path.length, 4, this.aim);
    else track.worldAt(p.loc.path, s, p.loc.path ? 0 : lane, this.aim);
    // Antecipa a rotação que ainda vai acontecer até os dedos reagirem, como qualquer pessoa ao fim de umas voltas.
    const err = wrapAngle(Math.atan2(p.vx, p.vz) - Math.atan2(this.aim.x - p.x, this.aim.z - p.z)) - p.yawRate * (this.skill === 'novato' ? 0.12 : 0.3);
    const dead = 0.05;
    const want = this.profile.at(p.loc.path, p.loc.s + v * 0.35);
    const near = (side: -1 | 1): boolean => this.fights && sim.combat.target(p, side, sim.racers, 2.6) !== null;
    return {
      left: err < -dead, right: err > dead, brake: v > Math.min(want + 5, match + 4), drift: false,
      nitro: match === Infinity && (p.energy > 50 || (p.nitroOn && p.energy > 0 && want > v)), q: near(-1), e: near(1),
    };
  }
}
