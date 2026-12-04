import type { AudioEngine } from './AudioEngine';

/**
 * Small synthesis building blocks for one-shot sounds. Every voice builds a
 * few nodes, schedules its envelope and frees them when it ends. Sounds are
 * stylised (whooshes, thuds, metal, electronics); nothing imitates injury.
 */

export interface NoiseShot {
  colour?: 'white' | 'pink' | 'brown';
  filter?: BiquadFilterType;
  freq: number;
  /** Filter sweep target over the sound. */
  freqEnd?: number;
  q?: number;
  attack?: number;
  decay: number;
  gain: number;
  /** Playback-rate change (pitch of the noise grain). */
  rate?: number;
}

export function noiseShot(e: AudioEngine, dest: AudioNode, t: number, o: NoiseShot): void {
  const ctx = e.ctx!;
  const src = ctx.createBufferSource();
  src.buffer = e.noise(o.colour ?? 'white');
  src.playbackRate.value = o.rate ?? 1;
  const f = ctx.createBiquadFilter();
  f.type = o.filter ?? 'bandpass';
  f.Q.value = o.q ?? 1;
  f.frequency.setValueAtTime(o.freq, t);
  const attack = o.attack ?? 0.004;
  const end = t + attack + o.decay;
  if (o.freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), end);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  src.connect(f).connect(g).connect(dest);
  // Random start in the shared buffer so repeats never sound identical.
  src.start(t, Math.random() * 2);
  src.stop(end + 0.02);
  src.onended = () => g.disconnect();
}

export interface ToneShot {
  type?: OscillatorType;
  freq: number;
  freqEnd?: number;
  attack?: number;
  decay: number;
  gain: number;
  detune?: number;
}

export function toneShot(e: AudioEngine, dest: AudioNode, t: number, o: ToneShot): void {
  const ctx = e.ctx!;
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, t);
  if (o.detune) osc.detune.value = o.detune;
  const attack = o.attack ?? 0.005;
  const end = t + attack + o.decay;
  if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(10, o.freqEnd), end);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(g).connect(dest);
  osc.start(t);
  osc.stop(end + 0.02);
  osc.onended = () => g.disconnect();
}

/** Struck metal: a handful of inharmonic partials with their own decays. */
export function metalShot(e: AudioEngine, dest: AudioNode, t: number, base: number, decay: number, gain: number): void {
  const ratios = [1, 2.76, 5.4, 8.93, 13.34];
  ratios.forEach((r, i) => toneShot(e, dest, t, { freq: base * r * (1 + (Math.random() - 0.5) * 0.01), decay: decay / (1 + i * 0.6), gain: gain / (1 + i * 0.9), attack: 0.002 }));
  noiseShot(e, dest, t, { filter: 'highpass', freq: 3000, decay: 0.03, gain: gain * 0.6 });
}

/** A gain and stereo pan for one positioned sound, disconnected after `life` seconds. */
export function stereoOut(e: AudioEngine, dest: AudioNode, gain: number, pan: number, life: number): AudioNode {
  const ctx = e.ctx!;
  const g = ctx.createGain();
  g.gain.value = gain;
  let p: StereoPannerNode | null = null;
  if (typeof ctx.createStereoPanner === 'function') {
    p = ctx.createStereoPanner();
    p.pan.value = pan;
    g.connect(p).connect(dest);
  } else g.connect(dest);
  // Offline renders run faster than real time: their graph is thrown away whole.
  if (!e.offline)
    setTimeout(() => {
      g.disconnect();
      p?.disconnect();
    }, life * 1000 + 250);
  return g;
}
