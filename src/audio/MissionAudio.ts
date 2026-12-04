import type { MissionEvent } from '../game/mission/MissionSimulation';
import { flickerLevel, sparkBurstIndex } from '../scenes/mission/ambientFx';
import { wetnessAt } from '../scenes/mission/groundBake';
import type { AudioEngine } from './AudioEngine';
import { distanceToRect, insideAny, nearestOnRect, place, PUDDLE_THRESHOLD, StepTracker, strideFor, type Placement, type RectLike } from './soundMath';
import { metalShot, noiseShot, stereoOut, toneShot } from './voices';

export interface SoundPoint {
  x: number;
  y: number;
  z: number;
}

/** Where the level's sounds come from (MissionWorld.soundSources). */
export interface SoundSources {
  lamps: SoundPoint[];
  steam: SoundPoint[];
  fans: SoundPoint[];
  sparks: Array<SoundPoint & { offset: number }>;
  tubes: SoundPoint[];
  water: RectLike[];
  roofs: RectLike[];
  doors: Array<{ id: string; x: number; z: number }>;
}

/** What the audio reads each frame (all presentation state; it never changes the game). */
export interface AudioFrame {
  /** Simulation time (drives the same clocks as the visual effects). */
  time: number;
  player: { x: number; z: number; gait: 'idle' | 'walk' | 'run'; stance: 'stand' | 'crouch' };
  yaw: number;
  npcs: ReadonlyArray<{ id: string; x: number; z: number; state: string; role: string }>;
  focus: boolean;
  /** Highest guard detection (0…1). */
  detection: number;
  reduceMotion: boolean;
}

interface Emitter {
  x: number;
  z: number;
  gain: GainNode;
  pan: StereoPannerNode | null;
  /** Base loudness. */
  level: number;
  ref: number;
  max: number;
  /** Extra per-frame factor (flicker, lapping). */
  mod: number;
}

/** Ambience is re-placed at this rate (Hz): plenty for slow listeners, cheap on phones. */
const AMBIENCE_HZ = 20;

/**
 * The sound of one mission, synthesised from the level and the simulation:
 * ambience loops placed in stereo around the player (wind, harbour, lamp
 * hum, steam, roof fans, a failing tube, lapping water), footsteps for the
 * player and every guard (so guards can be heard before they are seen), and
 * a cue for each simulation event. Like the HUD, it only reads the game.
 */
export class MissionAudio {
  private readonly emitters: Emitter[] = [];
  private readonly tubes: Emitter[] = [];
  private water: Emitter | null = null;
  private readonly loops: AudioScheduledSourceNode[] = [];
  private readonly nodes: AudioNode[] = [];
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private whistle: BiquadFilterNode | null = null;
  private whistleGain: GainNode | null = null;
  private tension: GainNode | null = null;
  private readonly playerSteps = new StepTracker();
  private readonly npcSteps = new Map<string, StepTracker>();
  private readonly sparkSeen: number[];
  private readonly placement: Placement = { gain: 0, pan: 0, behind: 0 };
  private readonly nearest = { x: 0, z: 0 };
  private lastAmbience = -1;
  private built = false;
  private frame: AudioFrame | null = null;
  private stepSide = 0;

  constructor(private readonly engine: AudioEngine, private readonly sources: SoundSources) {
    this.sparkSeen = sources.sparks.map(() => -1);
  }

  /** Build the loops once the context exists (after the first gesture). */
  start(): void {
    if (this.built || !this.engine.unlock() || !this.engine.ctx) return;
    this.built = true;
    const e = this.engine;
    const ctx = e.ctx!;
    const loop = (colour: 'white' | 'pink' | 'brown', rate = 1): AudioBufferSourceNode => {
      const s = ctx.createBufferSource();
      s.buffer = e.noise(colour);
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(0, Math.random() * 2);
      this.loops.push(s);
      return s;
    };
    const filter = (type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      this.nodes.push(f);
      return f;
    };
    const gain = (v: number): GainNode => {
      const g = ctx.createGain();
      g.gain.value = v;
      this.nodes.push(g);
      return g;
    };

    // Wind: low rumble with gusts, plus a faint whistle through the fences.
    this.windFilter = filter('lowpass', 320);
    this.windGain = gain(0.16);
    loop('brown').connect(this.windFilter).connect(this.windGain).connect(e.ambience);
    this.whistle = filter('bandpass', 900, 9);
    this.whistleGain = gain(0);
    loop('pink', 0.9).connect(this.whistle).connect(this.whistleGain).connect(e.ambience);
    // Far harbour and city: a steady low bed.
    loop('brown', 0.6).connect(filter('lowpass', 130)).connect(gain(0.16)).connect(e.ambience);

    // Shared sources, fanned out to one gain + pan per emitter.
    const hum = ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 100;
    hum.start();
    this.loops.push(hum);
    const humTone = filter('lowpass', 520);
    hum.connect(humTone);
    // Steam: a soft hiss, band-limited so it never becomes a bright fizz.
    const steam = filter('bandpass', 2600, 0.6);
    loop('pink', 1.1).connect(steam);
    const fan = filter('bandpass', 170, 0.8);
    const fanBeat = gain(0.55);
    const beat = ctx.createOscillator();
    beat.frequency.value = 4.4; // blade-pass rate of a 5-blade fan (ambientFx)
    const beatDepth = gain(0.4);
    beat.connect(beatDepth).connect(fanBeat.gain);
    beat.start();
    this.loops.push(beat);
    loop('brown', 1.4).connect(fan).connect(fanBeat);
    const buzz = ctx.createOscillator();
    buzz.type = 'sawtooth';
    buzz.frequency.value = 100;
    buzz.start();
    this.loops.push(buzz);
    const buzzTone = filter('bandpass', 1400, 1.6);
    buzz.connect(buzzTone);
    const lap = filter('lowpass', 520);
    loop('pink', 0.7).connect(lap);

    const emit = (input: AudioNode, p: { x: number; z: number }, level: number, ref: number, max: number, list: Emitter[] = this.emitters): Emitter => {
      const g = ctx.createGain();
      g.gain.value = 0;
      let pan: StereoPannerNode | null = null;
      input.connect(g);
      if (typeof ctx.createStereoPanner === 'function') {
        pan = ctx.createStereoPanner();
        g.connect(pan).connect(e.ambience);
        this.nodes.push(pan);
      } else g.connect(e.ambience);
      this.nodes.push(g);
      const em: Emitter = { x: p.x, z: p.z, gain: g, pan, level, ref, max, mod: 1 };
      list.push(em);
      return em;
    };
    for (const l of this.sources.lamps) emit(humTone, l, 0.05, 1.5, 9);
    for (const s of this.sources.steam) emit(steam, s, 0.08, 1.5, 14);
    for (const f of this.sources.fans) emit(fanBeat, f, 0.35, 2, 20);
    for (const t of this.sources.tubes) emit(buzzTone, t, 0.05, 1.2, 10, this.tubes);
    if (this.sources.water.length) this.water = emit(lap, { x: 0, z: 0 }, 0.3, 3, 26, []);

    // Tension: a low swell that follows the strongest guard's detection.
    const drone = ctx.createOscillator();
    drone.frequency.value = 55;
    const drone2 = ctx.createOscillator();
    drone2.frequency.value = 82.6;
    drone.start();
    drone2.start();
    this.loops.push(drone, drone2);
    this.tension = gain(0);
    drone.connect(this.tension);
    drone2.connect(this.tension);
    this.tension.connect(e.ui);
  }

  update(f: AudioFrame): void {
    this.frame = f;
    if (!this.built || !this.engine.ready) return;
    const e = this.engine;
    const t = e.now;
    const p = f.player;
    const indoor = insideAny(p.x, p.z, this.sources.roofs);

    // Footsteps: the player's, then every guard who is walking.
    const steps = this.playerSteps.advance(p.x, p.z, strideFor(p.gait, p.stance === 'crouch'));
    if (steps > 0) {
      const level = p.gait === 'run' ? 1 : p.stance === 'crouch' ? 0.3 : 0.62;
      this.footstep(t, p.x, p.z, level, 0, indoor, true);
    }
    for (const n of f.npcs) {
      let tracker = this.npcSteps.get(n.id);
      if (!tracker) this.npcSteps.set(n.id, (tracker = new StepTracker()));
      const down = n.state === 'down' || n.state === 'subdued' || n.state === 'stunned';
      if (down) {
        tracker.reset();
        continue;
      }
      if (tracker.advance(n.x, n.z, 0.78) === 0) continue;
      const pl = place(p.x, p.z, f.yaw, n.x, n.z, 2, 24, this.placement);
      if (pl.gain < 0.01) continue;
      this.footstep(t, n.x, n.z, 0.55 * pl.gain * (1 - 0.35 * pl.behind), pl.pan, insideAny(n.x, n.z, this.sources.roofs), false);
    }

    // Sparks crackle on the same clock as the visual bursts.
    if (!f.reduceMotion) {
      this.sources.sparks.forEach((s, i) => {
        const k = sparkBurstIndex(f.time, s.offset);
        if (this.sparkSeen[i] === -1) this.sparkSeen[i] = k;
        if (k === this.sparkSeen[i]) return;
        this.sparkSeen[i] = k;
        const pl = place(p.x, p.z, f.yaw, s.x, s.z, 2, 30, this.placement);
        if (pl.gain > 0.01) this.crackle(t, pl.gain, pl.pan);
      });
    }

    e.setMuffle(f.focus ? 0.85 : 0);
    this.tension?.gain.setTargetAtTime(0.16 * f.detection * f.detection, t, 0.25);

    // Ambience placement at a lower rate.
    if (f.time - this.lastAmbience < 1 / AMBIENCE_HZ && f.time >= this.lastAmbience) return;
    this.lastAmbience = f.time;
    const gust = 0.5 + 0.3 * Math.sin(f.time * 0.21) + 0.2 * Math.sin(f.time * 0.57 + 1.3);
    const shelter = indoor ? 0.3 : 1;
    this.windFilter?.frequency.setTargetAtTime(200 + 420 * gust, t, 0.3);
    this.windGain?.gain.setTargetAtTime((0.1 + 0.14 * gust) * shelter, t, 0.3);
    this.whistle?.frequency.setTargetAtTime(760 + 380 * gust, t, 0.4);
    this.whistleGain?.gain.setTargetAtTime(Math.max(0, gust - 0.6) * 0.1 * shelter, t, 0.4);
    const flick = f.reduceMotion ? 0.6 : flickerLevel(f.time);
    for (const em of this.tubes) em.mod = flick > 1 ? 1 : flick * 0.25;
    if (this.water) {
      let best = Infinity;
      for (const r of this.sources.water) {
        const d = distanceToRect(p.x, p.z, r);
        if (d < best) {
          best = d;
          nearestOnRect(p.x, p.z, r, this.nearest);
          this.water.x = this.nearest.x;
          this.water.z = this.nearest.z;
        }
      }
      this.water.mod = 0.6 + 0.4 * Math.sin(f.time * 1.3) * Math.sin(f.time * 0.37 + 2);
      this.position(this.water, p.x, p.z, f.yaw, t);
    }
    for (const em of this.emitters) this.position(em, p.x, p.z, f.yaw, t);
    for (const em of this.tubes) this.position(em, p.x, p.z, f.yaw, t, 0.02);
  }

  /** React to a simulation event. */
  onEvent(ev: MissionEvent): void {
    const f = this.frame;
    if (!this.built || !this.engine.ready || !f) return;
    const e = this.engine;
    const t = e.now;
    const p = f.player;
    const at = (x: number, z: number, ref = 2, max = 30) => place(p.x, p.z, f.yaw, x, z, ref, max, this.placement);
    const npc = (id: string) => f.npcs.find((n) => n.id === id);
    switch (ev.type) {
      case 'takedown-start':
        noiseShot(e, e.sfx, t, { filter: 'bandpass', freq: 500, freqEnd: 2600, q: 2.2, attack: 0.12, decay: 0.16, gain: 0.32, colour: 'pink' });
        break;
      case 'takedown-impact': {
        // Stylised: a muted body thud and cloth, or the baton clanging away.
        toneShot(e, e.sfx, t, { freq: 95, freqEnd: 45, decay: 0.22, gain: ev.outcome === 'eliminate' ? 0.5 : 0.36 });
        noiseShot(e, e.sfx, t, { colour: 'brown', filter: 'lowpass', freq: 600, decay: 0.16, gain: 0.5 });
        if (ev.outcome === 'disarm') {
          const n = npc(ev.npcId);
          const pl = at(n?.x ?? p.x, n?.z ?? p.z);
          const out = stereoOut(e, e.sfx, pl.gain, pl.pan, 1.4);
          metalShot(e, out, t + 0.28, 410, 0.7, 0.16);
          metalShot(e, out, t + 0.5, 433, 0.45, 0.08);
        }
        break;
      }
      case 'takedown-end': {
        const n = npc(ev.npcId);
        if (ev.outcome === 'disarm' || !n) break;
        const pl = at(n.x, n.z);
        const out = stereoOut(e, e.sfx, pl.gain, pl.pan, 0.6);
        noiseShot(e, out, t, { colour: 'brown', filter: 'lowpass', freq: 380, decay: 0.28, gain: 0.55 });
        toneShot(e, out, t, { freq: 70, freqEnd: 40, decay: 0.25, gain: 0.3 });
        break;
      }
      case 'throw':
        noiseShot(e, e.sfx, t, { filter: 'bandpass', freq: 900, freqEnd: 2200, q: 1.5, attack: 0.04, decay: 0.14, gain: 0.16, colour: 'pink' });
        break;
      case 'distraction': {
        // A bolt hitting the ground and skittering: louder than the throw, on purpose.
        const pl = at(ev.x, ev.z, 3, 45);
        const out = stereoOut(e, e.sfx, pl.gain, pl.pan, 1.2);
        metalShot(e, out, t, 1250, 0.35, 0.22);
        metalShot(e, out, t + 0.17, 1310, 0.22, 0.11);
        metalShot(e, out, t + 0.29, 1280, 0.14, 0.05);
        break;
      }
      case 'spotted':
      case 'heard':
        toneShot(e, e.ui, t, { freq: 220, decay: 0.5, attack: 0.08, gain: 0.1 });
        toneShot(e, e.ui, t, { freq: 233, decay: 0.5, attack: 0.08, gain: 0.08 });
        break;
      case 'body-found':
        toneShot(e, e.ui, t, { freq: 165, decay: 0.9, attack: 0.05, gain: 0.14 });
        toneShot(e, e.ui, t, { freq: 175, decay: 0.9, attack: 0.05, gain: 0.1 });
        break;
      case 'focus-open':
        if (ev.counter) toneShot(e, e.ui, t, { freq: 330, freqEnd: 180, decay: 0.35, gain: 0.14, type: 'triangle' });
        else noiseShot(e, e.ui, t, { colour: 'brown', filter: 'lowpass', freq: 240, attack: 0.05, decay: 0.35, gain: 0.35 });
        break;
      case 'alarm':
        this.siren(t);
        break;
      case 'phase':
        if (ev.phase === 'normal') toneShot(e, e.ui, t, { freq: 196, freqEnd: 147, decay: 1.1, attack: 0.2, gain: 0.07 });
        break;
      case 'radio-missed':
        this.radio(t);
        break;
      case 'carry':
        noiseShot(e, e.sfx, t, { colour: 'pink', filter: 'bandpass', freq: 1200, q: 0.8, attack: 0.05, decay: 0.3, gain: 0.12 });
        if (!ev.carrying) noiseShot(e, e.sfx, t + 0.12, { colour: 'brown', filter: 'lowpass', freq: 380, decay: 0.25, gain: 0.45 });
        break;
      case 'body-hidden':
        metalShot(e, e.sfx, t + 0.1, 180, 0.4, 0.08);
        noiseShot(e, e.sfx, t, { colour: 'brown', filter: 'lowpass', freq: 400, decay: 0.3, gain: 0.35 });
        break;
      case 'intel':
        toneShot(e, e.ui, t, { freq: 880, decay: 0.12, gain: 0.06, type: 'triangle' });
        toneShot(e, e.ui, t + 0.09, { freq: 1320, decay: 0.18, gain: 0.05, type: 'triangle' });
        break;
      case 'door': {
        const d = this.sources.doors.find((x) => x.id === ev.id);
        const pl = at(d?.x ?? p.x, d?.z ?? p.z, 2, 30);
        const out = stereoOut(e, e.sfx, pl.gain, pl.pan, 2.2);
        toneShot(e, out, t, { freq: 1500, decay: 0.07, gain: 0.08, type: 'square' });
        toneShot(e, out, t + 0.12, { freq: 2000, decay: 0.1, gain: 0.08, type: 'square' });
        noiseShot(e, out, t + 0.3, { colour: 'pink', filter: 'bandpass', freq: 260, freqEnd: 420, q: 1.2, attack: 0.2, decay: 1.2, gain: 0.3 });
        metalShot(e, out, t + 1.6, 140, 0.4, 0.06);
        break;
      }
      case 'objective':
        if (ev.id === 'target') toneShot(e, e.ui, t, { freq: 147, decay: 1.4, attack: 0.1, gain: 0.12 });
        break;
      case 'complete':
        [196, 247, 294].forEach((fr, i) => toneShot(e, e.ui, t + i * 0.12, { freq: fr, decay: 1.6, attack: 0.05, gain: 0.07, type: 'triangle' }));
        break;
      case 'failed':
        [196, 185, 139].forEach((fr, i) => toneShot(e, e.ui, t + i * 0.18, { freq: fr, decay: 1.4, attack: 0.05, gain: 0.08, type: 'triangle' }));
        break;
      default:
        break;
    }
  }

  /** The knife comes out at the start of the mission. */
  draw(): void {
    if (!this.built || !this.engine.ready) return;
    const e = this.engine;
    const t = e.now + 0.15;
    noiseShot(e, e.sfx, t, { filter: 'bandpass', freq: 3200, freqEnd: 6500, q: 3, attack: 0.08, decay: 0.22, gain: 0.08 });
    toneShot(e, e.sfx, t + 0.2, { freq: 3400, decay: 0.35, gain: 0.015 });
  }

  /** Turning the knife over in the hand. */
  inspect(): void {
    if (!this.built || !this.engine.ready) return;
    const e = this.engine;
    const t = e.now;
    noiseShot(e, e.sfx, t, { colour: 'pink', filter: 'bandpass', freq: 1400, q: 0.9, attack: 0.08, decay: 0.25, gain: 0.05 });
    toneShot(e, e.sfx, t + 0.9, { freq: 2900, decay: 0.25, gain: 0.01 });
  }

  dispose(): void {
    for (const s of this.loops) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
      s.disconnect();
    }
    for (const n of this.nodes) n.disconnect();
    for (const em of [...this.emitters, ...this.tubes]) em.gain.disconnect();
    this.water?.gain.disconnect();
    this.loops.length = 0;
    this.nodes.length = 0;
    this.emitters.length = 0;
    this.tubes.length = 0;
    this.water = null;
    this.engine.setMuffle(0);
  }

  private position(em: Emitter, lx: number, lz: number, yaw: number, t: number, smoothing = 0.08): void {
    const pl = place(lx, lz, yaw, em.x, em.z, em.ref, em.max, this.placement);
    em.gain.gain.setTargetAtTime(em.level * em.mod * pl.gain * (1 - 0.3 * pl.behind), t, smoothing);
    em.pan?.pan.setTargetAtTime(pl.pan, t, 0.08);
  }

  private footstep(t: number, x: number, z: number, level: number, pan: number, indoor: boolean, player: boolean): void {
    const e = this.engine;
    const wet = wetnessAt(x, z) > PUDDLE_THRESHOLD && !indoor;
    // Alternate feet differ a little; guards wear heavier boots.
    this.stepSide ^= 1;
    const out = stereoOut(e, e.sfx, 1, pan + (player ? (this.stepSide ? 0.06 : -0.06) : 0), 0.6);
    const heel = player ? 1 : 0.85;
    toneShot(e, out, t, { freq: 85 * heel, freqEnd: 50, decay: 0.07, gain: level * 0.5 });
    noiseShot(e, out, t, { colour: 'pink', filter: 'bandpass', freq: (wet ? 900 : 1500) * heel * (0.92 + Math.random() * 0.16), q: 1.1, decay: 0.06, gain: level * 0.7 });
    noiseShot(e, out, t + 0.045, { colour: 'white', filter: 'highpass', freq: 3500, decay: 0.03, gain: level * 0.12 });
    if (wet) noiseShot(e, out, t + 0.01, { colour: 'white', filter: 'bandpass', freq: 2600, q: 0.7, attack: 0.01, decay: 0.16, gain: level * 0.5 });
    if (indoor) {
      // Hard walls: send a copy into the slap-back echo.
      noiseShot(e, e.room, t, { colour: 'pink', filter: 'bandpass', freq: 1300, q: 1, decay: 0.05, gain: level * 0.5 });
    }
  }

  private crackle(t: number, gain: number, pan: number): void {
    const e = this.engine;
    const out = stereoOut(e, e.sfx, gain, pan, 1);
    for (let i = 0; i < 9; i++) {
      noiseShot(e, out, t + i * 0.06 + Math.random() * 0.05, { colour: 'white', filter: 'highpass', freq: 2500 + Math.random() * 3000, decay: 0.012 + Math.random() * 0.03, gain: 0.25 + Math.random() * 0.2 });
    }
    toneShot(e, out, t, { type: 'sawtooth', freq: 100, decay: 0.5, gain: 0.03 });
  }

  private siren(t: number): void {
    const e = this.engine;
    const ctx = e.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 1800;
    const g = ctx.createGain();
    const length = 2.8;
    for (let k = 0; k < 4; k++) {
      osc.frequency.setValueAtTime(620, t + k * 0.7);
      osc.frequency.setValueAtTime(470, t + k * 0.7 + 0.35);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.035, t + 0.05);
    g.gain.setValueAtTime(0.035, t + length - 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(tone).connect(g).connect(e.room);
    g.connect(e.sfx);
    osc.start(t);
    osc.stop(t + length + 0.05);
    osc.onended = () => g.disconnect();
  }

  private radio(t: number): void {
    const e = this.engine;
    noiseShot(e, e.ui, t, { colour: 'white', filter: 'bandpass', freq: 2200, q: 1.4, decay: 0.35, gain: 0.07 });
    toneShot(e, e.ui, t + 0.38, { freq: 1100, decay: 0.05, gain: 0.04, type: 'square' });
  }
}
