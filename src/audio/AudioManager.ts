import { clamp, clamp01 } from '../core/math';
import type { Racer } from '../vehicle/Racer';

interface EngineVoice { osc: OscillatorNode[]; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode }
export type UiSound = 'move' | 'ok' | 'back' | 'buy' | 'deny';

/** Todo o som é sintetizado em tempo real com Web Audio. Só arranca após interação do utilizador. */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master!: GainNode; private sfx!: GainNode; private engineBus!: GainNode;
  private noise!: AudioBuffer;
  private me!: EngineVoice; private others: EngineVoice[] = [];
  private wind!: { f: BiquadFilterNode; g: GainNode }; private skid!: { f: BiquadFilterNode; g: GainNode };
  private nitro!: { f: BiquadFilterNode; g: GainNode }; private dirt!: { f: BiquadFilterNode; g: GainNode };
  private rasp!: { f: BiquadFilterNode; g: GainNode };
  private volume = 0.8;
  private lastBarrier = 0;

  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext({ latencyHint: 'interactive' }); } catch { return; }
    this.build(this.ctx);
  }
  setVolume(v: number): void { this.volume = v; if (this.ctx) this.master.gain.setTargetAtTime(v * 0.75, this.ctx.currentTime, 0.05); }
  suspend(on: boolean): void { if (this.ctx) void (on ? this.ctx.suspend() : this.ctx.resume()); }

  private build(c: AudioContext): void {
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 5; comp.connect(c.destination);
    this.master = c.createGain(); this.master.gain.value = this.volume * 0.75; this.master.connect(comp);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    this.engineBus = c.createGain(); this.engineBus.gain.value = 0; this.engineBus.connect(this.master);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.me = this.voice(c, 0.5);
    this.others = [this.voice(c, 0), this.voice(c, 0)];
    this.wind = this.loop(c, 'bandpass', 500, 0.5); this.skid = this.loop(c, 'bandpass', 1500, 3.5);
    this.nitro = this.loop(c, 'lowpass', 900, 1); this.dirt = this.loop(c, 'lowpass', 260, 0.8);
    this.rasp = this.loop(c, 'bandpass', 900, 1.4);
  }

  /** Quatro cilindros: harmónicos de ordem motor + ligeira desafinação + saturação. */
  private voice(c: AudioContext, gain: number): EngineVoice {
    const real = new Float32Array([0, 0.5, 0.9, 0.35, 0.75, 0.22, 0.4, 0.12, 0.26, 0.1, 0.12, 0.05, 0.08]);
    const wave = c.createPeriodicWave(real, new Float32Array(real.length));
    const drive = c.createWaveShaper();
    const curve = new Float32Array(257);
    for (let i = 0; i < 257; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 2.6); }
    drive.curve = curve;
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = 2.2; filter.frequency.value = 500;
    const g = c.createGain(); g.gain.value = gain;
    const pan = c.createStereoPanner();
    const osc = [1, 1.006, 0.5].map((k, i) => {
      const o = c.createOscillator();
      if (i < 2) o.setPeriodicWave(wave); else o.type = 'sawtooth';
      o.frequency.value = 60 * k;
      const og = c.createGain(); og.gain.value = i < 2 ? 0.34 : 0.2;
      o.connect(og).connect(drive); o.start();
      return o;
    });
    drive.connect(filter).connect(g).connect(pan).connect(this.engineBus);
    return { osc, filter, gain: g, pan };
  }

  private loop(c: AudioContext, type: BiquadFilterType, freq: number, q: number): { f: BiquadFilterNode; g: GainNode } {
    const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = 0;
    s.connect(f).connect(g).connect(this.engineBus); s.start(0, Math.random());
    return { f, g };
  }

  private drive(v: EngineVoice, rpm: number, load: number, gain: number, pan: number): void {
    const t = this.ctx!.currentTime;
    const f = 42 + clamp(rpm, 0, 1.1) * 205;
    v.osc.forEach((o, i) => o.frequency.setTargetAtTime(f * [1, 1.006, 0.5][i]!, t, 0.025));
    v.filter.frequency.setTargetAtTime(260 + rpm * 1500 + load * 2300 * (0.4 + rpm), t, 0.04);
    v.gain.gain.setTargetAtTime(gain, t, 0.05);
    v.pan.pan.setTargetAtTime(pan, t, 0.05);
  }

  /** Chamado por frame com o estado do jogador e dos rivais audíveis. */
  update(p: Racer, racers: readonly Racer[], onDirt: boolean, active: boolean): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (a: AudioParam, v: number, k = 0.08): void => { a.setTargetAtTime(v, t, k); };
    set(this.engineBus.gain, active ? 1 : 0, 0.12);
    if (!active) return;
    const v = Math.max(0, p.speed) / 78;
    const n = p.nitroOn ? p.nitroLevel + 1 : 0;
    this.drive(this.me, p.rpm * (1 + n * 0.05), p.load, p.crashed ? 0.04 : 0.17 + p.load * 0.13 + n * 0.025, 0);
    set(this.rasp.f.frequency, 500 + p.rpm * 1700); set(this.rasp.g.gain, p.crashed ? 0 : p.load * p.rpm * 0.07);
    set(this.wind.f.frequency, 350 + v * 1100); set(this.wind.g.gain, clamp01(v) ** 2 * 0.26);
    set(this.skid.g.gain, !p.airborne && !p.crashed && (p.drifting || p.controls.brake > 0.7) && p.speed > 14 ? clamp01(Math.abs(p.slip) / 9 + 0.25) * 0.2 : 0, 0.05);
    set(this.skid.f.frequency, 1150 + Math.abs(p.slip) * 45);
    set(this.nitro.g.gain, n ? 0.2 + n * 0.09 : 0, 0.07); set(this.nitro.f.frequency, 700 + n * 650);
    set(this.dirt.g.gain, onDirt && !p.airborne ? clamp01(v) * 0.6 : 0);
    // Só os dois rivais mais próximos têm voz.
    let a: Racer | null = null, b: Racer | null = null, da = 1e9, db = 1e9;
    for (const r of racers) {
      if (r === p || r.crashed) continue;
      const d = (r.x - p.x) ** 2 + (r.z - p.z) ** 2;
      if (d < da) { b = a; db = da; a = r; da = d; } else if (d < db) { b = r; db = d; }
    }
    [[a, da], [b, db]].forEach(([r, d2], i) => {
      const q = this.others[i]!;
      if (!(r instanceof Object)) { set(q.gain.gain, 0); return; }
      const o = r as Racer, d = Math.sqrt(d2 as number);
      const side = -(o.x - p.x) * Math.cos(p.yaw) + (o.z - p.z) * Math.sin(p.yaw);
      // Aproximação ao efeito Doppler pela velocidade relativa.
      const rel = (o.speed - p.speed) * (d > 1 ? Math.sign((o.x - p.x) * Math.sin(p.yaw) + (o.z - p.z) * Math.cos(p.yaw)) : 0);
      this.drive(q, o.rpm * (1 - clamp(rel, -30, 30) * 0.006) * (0.9 + o.id * 0.02), o.load, 0.16 / (1 + (d / 9) ** 2), clamp(side / 7, -0.85, 0.85));
    });
  }

  private burst(freq: number, q: number, type: BiquadFilterType, gain: number, dur: number, sweep = 1, delay = 0): void {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + delay;
    const s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, freq * sweep), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.sfx); s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }
  private tone(freq: number, to: number, type: OscillatorType, gain: number, dur: number, delay = 0): void {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + dur + 0.02);
  }

  ui(s: UiSound): void {
    if (s === 'move') this.tone(620, 700, 'triangle', 0.08, 0.05);
    else if (s === 'ok') { this.tone(520, 540, 'square', 0.07, 0.07); this.tone(780, 800, 'square', 0.07, 0.12, 0.06); }
    else if (s === 'back') this.tone(480, 300, 'triangle', 0.1, 0.1);
    else if (s === 'buy') [523, 659, 784, 1046].forEach((f, i) => this.tone(f, f, 'triangle', 0.12, 0.16, i * 0.06));
    else this.tone(170, 120, 'sawtooth', 0.09, 0.18);
  }
  swing(): void { this.burst(900, 1.2, 'bandpass', 0.22, 0.18, 2.4); }
  hit(heavy: boolean, blocked: boolean): void {
    if (blocked) { this.tone(1300, 900, 'triangle', 0.2, 0.18); this.burst(3200, 2, 'bandpass', 0.25, 0.09); return; }
    this.tone(heavy ? 150 : 190, 42, 'sine', heavy ? 0.8 : 0.55, heavy ? 0.24 : 0.16);
    this.burst(heavy ? 1100 : 1700, 0.8, 'lowpass', heavy ? 0.6 : 0.4, 0.13, 0.3);
  }
  takedown(): void {
    this.tone(120, 28, 'sine', 0.95, 0.65); this.burst(2400, 0.7, 'lowpass', 0.6, 0.5, 0.12);
    [392, 523, 784].forEach((f, i) => this.tone(f, f * 1.01, 'sawtooth', 0.07, 0.24, 0.1 + i * 0.07));
  }
  crash(): void { this.tone(100, 30, 'sine', 0.8, 0.4); this.burst(3500, 0.6, 'lowpass', 0.55, 0.9, 0.08); this.burst(2600, 6, 'bandpass', 0.35, 0.6, 0.6, 0.1); }
  barrier(impact: number): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastBarrier < 0.09) return;
    this.lastBarrier = now;
    this.burst(2300, 2.5, 'bandpass', clamp(impact * 0.03, 0.06, 0.4), 0.2, 0.7);
  }
  jump(): void { this.burst(500, 0.8, 'bandpass', 0.2, 0.5, 2.6); }
  land(impact: number): void { this.tone(95, 38, 'sine', clamp(impact * 0.05, 0.1, 0.75), 0.2); this.burst(700, 0.7, 'lowpass', clamp(impact * 0.025, 0.05, 0.35), 0.16, 0.4); }
  nitroStart(level: number): void { this.burst(300, 0.7, 'lowpass', 0.4 + level * 0.12, 0.55, 9); this.tone(90 + level * 30, 300 + level * 160, 'sawtooth', 0.09, 0.4); }
  pickup(shield: boolean): void { [shield ? 440 : 660, shield ? 660 : 990, shield ? 880 : 1320].forEach((f, i) => this.tone(f, f, 'triangle', 0.13, 0.13, i * 0.045)); }
  gear(up: boolean): void { this.burst(up ? 420 : 300, 1.5, 'bandpass', 0.16, 0.06); }
  score(tone: 'good' | 'hot' | 'cool'): void { this.tone(tone === 'hot' ? 880 : 740, tone === 'hot' ? 1175 : 760, 'triangle', 0.06, 0.1); }
  countdown(go: boolean): void { this.tone(go ? 880 : 440, go ? 880 : 440, 'square', 0.13, go ? 0.55 : 0.16); }
  lap(): void { [784, 988, 1175].forEach((f, i) => this.tone(f, f, 'triangle', 0.12, 0.18, i * 0.08)); }
}
