import type { ThemeVisual } from '../rendering/themes';
import { createRng } from '../utils/math';

// Fully synthesised audio (Web Audio API). Every sound and music track is
// generated in code at runtime — original, licence-free, zero downloads.

export type Sfx =
  | 'click' | 'hover' | 'back' | 'select'
  | 'count' | 'go'
  | 'item' | 'capsule' | 'boost' | 'mini1' | 'mini2' | 'mini3' | 'hop'
  | 'hit' | 'bump' | 'wall' | 'explosion' | 'zap' | 'shockwave' | 'slime' | 'shield' | 'ghost' | 'oil' | 'rocket' | 'throw'
  | 'lap' | 'finallap' | 'finish' | 'win' | 'lose' | 'wrongway' | 'splash' | 'land' | 'respawn' | 'magnet' | 'pad';

export interface VolumeSettings {
  master: number;
  music: number;
  sfx: number;
}

class EngineVoice {
  private readonly oscA: OscillatorNode;
  private readonly oscB: OscillatorNode;
  private readonly sub: OscillatorNode;
  private readonly filter: BiquadFilterNode;
  private readonly gain: GainNode;
  private readonly skidGain: GainNode;
  private readonly skidFilter: BiquadFilterNode;
  private readonly boostGain: GainNode;
  readonly pan: StereoPannerNode;

  constructor(ctx: AudioContext, out: AudioNode, noise: AudioBuffer, pitch: number) {
    this.pan = ctx.createStereoPanner();
    this.pan.connect(out);
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 900;
    this.filter.Q.value = 3;
    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscB = ctx.createOscillator();
    this.oscB.type = 'square';
    this.sub = ctx.createOscillator();
    this.sub.type = 'triangle';
    const mixA = ctx.createGain();
    mixA.gain.value = 0.35;
    const mixB = ctx.createGain();
    mixB.gain.value = 0.18;
    const mixS = ctx.createGain();
    mixS.gain.value = 0.5;
    this.oscA.connect(mixA).connect(this.filter);
    this.oscB.connect(mixB).connect(this.filter);
    this.sub.connect(mixS).connect(this.filter);
    this.filter.connect(this.gain).connect(this.pan);
    this.oscA.frequency.value = 50 * pitch;
    this.oscB.frequency.value = 50.7 * pitch;
    this.sub.frequency.value = 25 * pitch;
    this.oscA.start();
    this.oscB.start();
    this.sub.start();
    // tyre squeal / drift (band-passed noise)
    const skid = ctx.createBufferSource();
    skid.buffer = noise;
    skid.loop = true;
    this.skidFilter = ctx.createBiquadFilter();
    this.skidFilter.type = 'bandpass';
    this.skidFilter.frequency.value = 1800;
    this.skidFilter.Q.value = 6;
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    skid.connect(this.skidFilter).connect(this.skidGain).connect(this.pan);
    skid.start();
    // boost roar
    const roar = ctx.createBufferSource();
    roar.buffer = noise;
    roar.loop = true;
    const roarF = ctx.createBiquadFilter();
    roarF.type = 'lowpass';
    roarF.frequency.value = 700;
    this.boostGain = ctx.createGain();
    this.boostGain.gain.value = 0;
    roar.connect(roarF).connect(this.boostGain).connect(this.pan);
    roar.start();
  }

  set(ctx: AudioContext, speed01: number, throttle: number, drift: number, driftLevel: number, boost: boolean, volume: number): void {
    const t = ctx.currentTime;
    // fake gearbox: rpm saw-tooths through 4 gears
    const gears = 4;
    const g = Math.min(gears - 1, Math.floor(speed01 * gears));
    const inGear = speed01 * gears - g;
    const rpm = 0.25 + inGear * 0.75 + g * 0.06;
    const f = 42 + rpm * 120 + (boost ? 25 : 0);
    this.oscA.frequency.setTargetAtTime(f, t, 0.05);
    this.oscB.frequency.setTargetAtTime(f * 1.013, t, 0.05);
    this.sub.frequency.setTargetAtTime(f / 2, t, 0.05);
    this.filter.frequency.setTargetAtTime(500 + rpm * 1800 + throttle * 600, t, 0.08);
    this.gain.gain.setTargetAtTime(volume * (0.05 + throttle * 0.06 + speed01 * 0.06), t, 0.08);
    this.skidGain.gain.setTargetAtTime(volume * drift * 0.09, t, 0.05);
    this.skidFilter.frequency.setTargetAtTime(1400 + driftLevel * 500, t, 0.05);
    this.boostGain.gain.setTargetAtTime(boost ? volume * 0.16 : 0, t, 0.1);
  }

  silence(ctx: AudioContext): void {
    const t = ctx.currentTime;
    this.gain.gain.setTargetAtTime(0, t, 0.1);
    this.skidGain.gain.setTargetAtTime(0, t, 0.1);
    this.boostGain.gain.setTargetAtTime(0, t, 0.1);
  }

  stop(): void {
    try {
      this.oscA.stop();
      this.oscB.stop();
      this.sub.stop();
    } catch {
      /* already stopped */
    }
    this.pan.disconnect();
  }
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private ambBus!: GainNode;
  private noise!: AudioBuffer;
  private engines: EngineVoice[] = [];
  private musicTimer: number | null = null;
  private ambNodes: AudioNode[] = [];
  private volumes: VolumeSettings = { master: 0.8, music: 0.55, sfx: 0.85 };
  private lastPlay = new Map<string, number>();

  /** Must be called from a user gesture. Safe to call repeatedly. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.musicBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.ambBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus.connect(this.master);
    this.ambBus.connect(this.master);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes();
  }

  setVolumes(v: VolumeSettings): void {
    this.volumes = { ...v };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    this.master.gain.value = this.volumes.master;
    this.musicBus.gain.value = this.volumes.music * 0.5;
    this.sfxBus.gain.value = this.volumes.sfx;
    this.ambBus.gain.value = this.volumes.sfx * 0.5;
  }

  // ───────────────────────── engines ─────────────────────────

  createEngines(count: number): void {
    this.stopEngines();
    if (!this.ctx) return;
    for (let i = 0; i < count; i++) this.engines.push(new EngineVoice(this.ctx, this.sfxBus, this.noise, 1 + i * 0.06));
    if (count === 2) {
      this.engines[0]!.pan.pan.value = -0.5;
      this.engines[1]!.pan.pan.value = 0.5;
    }
  }

  setEngine(i: number, speed01: number, throttle: number, drift: number, driftLevel: number, boost: boolean, volume = 1): void {
    const e = this.engines[i];
    if (e && this.ctx) e.set(this.ctx, speed01, throttle, drift, driftLevel, boost, volume);
  }

  silenceEngines(): void {
    if (!this.ctx) return;
    for (const e of this.engines) e.silence(this.ctx);
  }

  stopEngines(): void {
    for (const e of this.engines) e.stop();
    this.engines = [];
  }

  // ───────────────────────── sfx ─────────────────────────

  play(name: Sfx, volume = 1, pan = 0, pitch = 1): void {
    const ctx = this.ctx;
    if (!ctx || volume <= 0.01) return;
    const now = ctx.currentTime;
    const last = this.lastPlay.get(name) ?? -1;
    if (now - last < 0.04) return; // de-duplicate bursts
    this.lastPlay.set(name, now);
    const out = ctx.createStereoPanner();
    out.pan.value = Math.max(-1, Math.min(1, pan));
    const g = ctx.createGain();
    g.gain.value = volume;
    out.connect(g).connect(this.sfxBus);
    const tone = (type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      const og = ctx.createGain();
      o.frequency.setValueAtTime(f0 * pitch, now + delay);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * pitch), now + delay + dur);
      og.gain.setValueAtTime(0.0001, now + delay);
      og.gain.exponentialRampToValueAtTime(vol, now + delay + 0.01);
      og.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      o.connect(og).connect(out);
      o.start(now + delay);
      o.stop(now + delay + dur + 0.05);
    };
    const noise = (dur: number, vol: number, type: BiquadFilterType, f0: number, f1: number, delay = 0) => {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.setValueAtTime(f0, now + delay);
      f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + delay + dur);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(vol, now + delay);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      s.connect(f).connect(ng).connect(out);
      s.start(now + delay, Math.random());
      s.stop(now + delay + dur + 0.05);
    };
    switch (name) {
      case 'click': tone('square', 880, 660, 0.06, 0.15); break;
      case 'hover': tone('sine', 1200, 1300, 0.04, 0.06); break;
      case 'back': tone('square', 520, 300, 0.09, 0.12); break;
      case 'select': tone('square', 660, 660, 0.06, 0.15); tone('square', 990, 990, 0.12, 0.15, 0.06); break;
      case 'count': tone('square', 440, 440, 0.28, 0.25); break;
      case 'go': tone('square', 880, 880, 0.6, 0.28); tone('sawtooth', 440, 440, 0.6, 0.12); break;
      case 'item': [0, 1, 2, 3].forEach((k) => tone('square', 523 * Math.pow(1.26, k), 523 * Math.pow(1.26, k), 0.07, 0.12, k * 0.05)); break;
      case 'capsule': tone('sine', 1320, 1980, 0.12, 0.16); tone('triangle', 1980, 2640, 0.1, 0.1, 0.04); break;
      case 'boost': noise(0.7, 0.5, 'lowpass', 400, 2600); tone('sawtooth', 120, 360, 0.5, 0.15); break;
      case 'pad': noise(0.4, 0.35, 'bandpass', 900, 3000); tone('square', 600, 1200, 0.2, 0.1); break;
      case 'mini1': tone('sawtooth', 300, 700, 0.25, 0.15); noise(0.3, 0.25, 'highpass', 1500, 4000); break;
      case 'mini2': tone('sawtooth', 350, 900, 0.3, 0.18); noise(0.35, 0.3, 'highpass', 1500, 5000); break;
      case 'mini3': tone('sawtooth', 400, 1200, 0.4, 0.2); tone('square', 800, 1600, 0.3, 0.1); noise(0.45, 0.35, 'highpass', 1200, 6000); break;
      case 'hop': tone('triangle', 300, 520, 0.08, 0.12); break;
      case 'land': noise(0.15, 0.3, 'lowpass', 500, 120); break;
      case 'hit': noise(0.35, 0.5, 'lowpass', 2000, 200); tone('square', 300, 80, 0.3, 0.2); break;
      case 'bump': noise(0.15, 0.4, 'lowpass', 900, 150); tone('sine', 140, 60, 0.15, 0.3); break;
      case 'wall': noise(0.2, 0.45, 'lowpass', 1400, 150); tone('sine', 110, 50, 0.2, 0.35); break;
      case 'explosion': noise(1.1, 0.8, 'lowpass', 3000, 60); tone('sine', 120, 30, 0.9, 0.5); break;
      case 'zap': for (let k = 0; k < 6; k++) tone('sawtooth', 1800 - k * 200, 300, 0.08, 0.12, k * 0.04); noise(0.4, 0.3, 'highpass', 3000, 6000); break;
      case 'shockwave': tone('sine', 220, 40, 0.7, 0.45); noise(0.6, 0.4, 'bandpass', 2000, 200); break;
      case 'slime': tone('sine', 400, 120, 0.25, 0.25); tone('sine', 300, 600, 0.15, 0.15, 0.1); break;
      case 'shield': tone('sine', 400, 800, 0.4, 0.18); tone('triangle', 800, 1200, 0.4, 0.1, 0.05); break;
      case 'ghost': tone('sine', 800, 300, 0.7, 0.15); tone('sine', 806, 302, 0.7, 0.15); break;
      case 'oil': noise(0.5, 0.35, 'lowpass', 600, 200); break;
      case 'rocket': noise(0.6, 0.35, 'bandpass', 800, 2400); tone('sawtooth', 200, 600, 0.4, 0.1); break;
      case 'throw': tone('triangle', 500, 250, 0.2, 0.15); break;
      case 'lap': [0, 4, 7, 12].forEach((s, k) => tone('square', 523 * Math.pow(2, s / 12), 523 * Math.pow(2, s / 12), 0.1, 0.13, k * 0.08)); break;
      case 'finallap': [0, 4, 7, 12, 7, 12].forEach((s, k) => tone('square', 587 * Math.pow(2, s / 12), 587 * Math.pow(2, s / 12), 0.11, 0.14, k * 0.09)); break;
      case 'finish': [0, 4, 7, 12, 16].forEach((s, k) => tone('square', 523 * Math.pow(2, s / 12), 523 * Math.pow(2, s / 12), 0.25, 0.14, k * 0.12)); break;
      case 'win': [0, 4, 7, 12, 7, 12, 16, 19, 24].forEach((s, k) => { tone('square', 392 * Math.pow(2, s / 12), 392 * Math.pow(2, s / 12), 0.18, 0.12, k * 0.12); tone('triangle', 196 * Math.pow(2, s / 12), 196 * Math.pow(2, s / 12), 0.2, 0.1, k * 0.12); }); break;
      case 'lose': [7, 5, 3, 0].forEach((s, k) => tone('triangle', 392 * Math.pow(2, s / 12), 392 * Math.pow(2, s / 12), 0.3, 0.14, k * 0.22)); break;
      case 'wrongway': tone('square', 330, 330, 0.18, 0.12); tone('square', 262, 262, 0.25, 0.12, 0.2); break;
      case 'splash': noise(0.8, 0.5, 'bandpass', 1500, 300); break;
      case 'respawn': tone('sine', 300, 900, 0.4, 0.14); break;
      case 'magnet': tone('sine', 200, 1200, 0.6, 0.15); break;
    }
  }

  /** Gibberish voice reaction (formant-filtered buzz). */
  voice(pitch: number, formant: number, speed: number, mood: 'happy' | 'angry' | 'hurt', volume = 1): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const syll = mood === 'hurt' ? 2 : 3 + Math.floor(Math.random() * 2);
    const out = ctx.createGain();
    out.gain.value = 0.22 * volume;
    out.connect(this.sfxBus);
    for (let k = 0; k < syll; k++) {
      const t0 = now + (k * 0.11) / speed;
      const dur = 0.09 / speed;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const base = 180 * pitch * (mood === 'happy' ? 1 + k * 0.08 : mood === 'angry' ? 1.1 - k * 0.05 : 1.3 - k * 0.2);
      o.frequency.setValueAtTime(base, t0);
      o.frequency.linearRampToValueAtTime(base * (mood === 'hurt' ? 0.7 : 1.15), t0 + dur);
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.Q.value = 5;
      f1.frequency.value = (500 + Math.random() * 500) * formant;
      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.Q.value = 7;
      f2.frequency.value = (1400 + Math.random() * 900) * formant;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(1, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(f1).connect(g);
      o.connect(f2).connect(g);
      g.connect(out);
      o.start(t0);
      o.stop(t0 + dur + 0.02);
    }
  }

  // ───────────────────────── music ─────────────────────────

  /** Original procedural chiptune-rock track derived from the theme's musical parameters. */
  playMusic(theme: ThemeVisual['music'] | 'menu' | 'results', seed = 1): void {
    this.stopMusic();
    const ctx = this.ctx;
    if (!ctx) return;
    const params =
      theme === 'menu'
        ? { bpm: 132, root: 60, scale: [0, 2, 4, 5, 7, 9, 11], progression: [0, 5, 3, 4], lead: 'square' as OscillatorType, mood: 'sunny' as const }
        : theme === 'results'
          ? { bpm: 112, root: 62, scale: [0, 2, 4, 5, 7, 9, 11], progression: [0, 3, 4, 0], lead: 'triangle' as OscillatorType, mood: 'bouncy' as const }
          : theme;
    const rand = createRng(seed * 7919 + params.root);
    const step = 60 / params.bpm / 4; // 16th notes
    // compose: a 2-bar lead motif per chord + variation, bass on roots, drums by mood
    const motif: number[] = [];
    for (let i = 0; i < 16; i++) motif.push(rand() < (i % 4 === 0 ? 0.9 : 0.45) ? Math.floor(rand() * 5) : -1);
    const motifB = motif.map((n, i) => (n >= 0 && rand() < 0.4 ? (n + 2) % 7 : i % 8 === 7 ? Math.floor(rand() * 7) : n));
    const heavy = params.mood === 'heavy' || params.mood === 'drive';
    let tick = 0;
    let next = ctx.currentTime + 0.1;
    const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
    const note = (scaleDeg: number, octave: number) => {
      const s = params.scale;
      const idx = ((scaleDeg % s.length) + s.length) % s.length;
      const oct = Math.floor(scaleDeg / s.length);
      return params.root + s[idx]! + 12 * (octave + oct);
    };
    const play = (type: OscillatorType, freq: number, t: number, dur: number, vol: number, cutoff = 4000) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cutoff;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(f).connect(g).connect(this.musicBus);
      o.start(t);
      o.stop(t + dur + 0.02);
    };
    const drum = (kind: 'kick' | 'snare' | 'hat', t: number) => {
      if (kind === 'kick') {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.setValueAtTime(150, t);
        o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
        g.gain.setValueAtTime(0.9, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        o.connect(g).connect(this.musicBus);
        o.start(t);
        o.stop(t + 0.22);
      } else {
        const s = ctx.createBufferSource();
        s.buffer = this.noise;
        const f = ctx.createBiquadFilter();
        f.type = kind === 'hat' ? 'highpass' : 'bandpass';
        f.frequency.value = kind === 'hat' ? 7000 : 1800;
        const g = ctx.createGain();
        const len = kind === 'hat' ? 0.04 : 0.14;
        g.gain.setValueAtTime(kind === 'hat' ? 0.18 : 0.45, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + len);
        s.connect(f).connect(g).connect(this.musicBus);
        s.start(t, Math.random());
        s.stop(t + len + 0.02);
      }
    };
    const schedule = () => {
      while (next < ctx.currentTime + 0.25) {
        const bar = Math.floor(tick / 16);
        const pos = tick % 16;
        const chord = params.progression[bar % params.progression.length]!;
        const section = Math.floor(bar / 8) % 2;
        // drums
        if (pos % 4 === 0 && (heavy || pos !== 12 || bar % 2 === 0)) drum('kick', next);
        if (pos === 4 || pos === 12) drum('snare', next);
        if (heavy && pos === 14 && bar % 2 === 1) drum('snare', next);
        if (pos % 2 === 0 || heavy) drum('hat', next);
        // bass: root on beats, octave pumps
        if (pos % 2 === 0) play(heavy ? 'sawtooth' : 'triangle', midi(note(chord, -2) + (pos % 4 === 2 ? 12 : 0)), next, step * 1.8, 0.22, heavy ? 900 : 2000);
        // pad / arpeggio
        if (pos % 4 === 0) {
          for (const k of [0, 2, 4]) play('triangle', midi(note(chord + k, 0)), next, step * 3.5, 0.045, 2500);
        }
        // lead
        const m = (section ? motifB : motif)[pos]!;
        if (m >= 0 && bar % 4 !== 3) play(params.lead, midi(note(chord + m, 1)), next, step * 1.6, 0.075, 3200);
        if (bar % 4 === 3 && pos % 2 === 0) play(params.lead, midi(note(chord + 4 - pos / 4, 1)), next, step * 1.2, 0.06, 3000);
        next += step;
        tick++;
      }
    };
    schedule();
    this.musicTimer = window.setInterval(schedule, 60);
  }

  stopMusic(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  /** Looping environmental bed per track theme. */
  playAmbience(kind: ThemeVisual['ambience']): void {
    this.stopAmbience();
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const settings: Record<ThemeVisual['ambience'], [BiquadFilterType, number, number, number, number]> = {
      waves: ['lowpass', 500, 0.12, 0.09, 0.18],
      city: ['bandpass', 220, 0.06, 0.3, 0.02],
      jungle: ['highpass', 3500, 0.025, 2.5, 0.01],
      rumble: ['lowpass', 120, 0.25, 0.15, 0.1],
      chimes: ['highpass', 5000, 0.01, 0.5, 0.005],
      wind: ['bandpass', 600, 0.1, 0.07, 0.07],
    };
    const [type, freq, vol, rate, depth] = settings[kind];
    f.type = type;
    f.frequency.value = freq;
    g.gain.value = vol;
    lfo.frequency.value = rate;
    lfoGain.gain.value = depth;
    lfo.connect(lfoGain).connect(g.gain);
    src.connect(f).connect(g).connect(this.ambBus);
    src.start();
    lfo.start();
    this.ambNodes = [src, lfo, g];
  }

  stopAmbience(): void {
    for (const n of this.ambNodes) {
      try {
        (n as AudioScheduledSourceNode).stop?.();
      } catch {
        /* ignore */
      }
      n.disconnect();
    }
    this.ambNodes = [];
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  resume(): void {
    void this.ctx?.resume();
  }
}

export const audio = new AudioEngine();
