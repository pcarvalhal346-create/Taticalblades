import { makeNoise } from './soundMath';

type NoiseColour = 'white' | 'pink' | 'brown';

/**
 * The app's single Web Audio context (like the single WebGL renderer). All
 * sound is synthesised at run time: there are no audio files.
 *
 * Graph:
 *   world sources ─┐
 *   ambience bus ──┼─> world (low-pass, opened up except in focus) ─┐
 *   room send ─────┘   (short slap-back echo for indoor steps)      ├─> master ─> limiter ─> out
 *   ui bus ───────────────────────────────────────────────────────────┘
 *
 * The context is created on the first user gesture (`unlock`), because
 * browsers keep audio blocked until then, and suspended whenever the game is
 * paused or hidden so it costs no CPU.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  /** Positional and one-shot game sounds. */
  sfx!: GainNode;
  /** Loops: wind, hum, steam, fans, water. */
  ambience!: GainNode;
  /** Non-diegetic cues (stings, pickups), not muffled by focus. */
  ui!: GainNode;
  /** Send for an indoor slap-back echo. */
  room!: GainNode;
  private master!: GainNode;
  private world!: BiquadFilterNode;
  private readonly noises = new Map<NoiseColour, AudioBuffer>();
  private volume = 0.8;
  private ambienceVolume = 0.7;
  private failed = false;
  /** Rendering into an OfflineAudioContext (previews, checks) with a scripted clock. */
  offline = false;
  clock: number | null = null;

  get ready(): boolean {
    return this.ctx !== null && (this.offline || this.ctx.state === 'running');
  }

  get now(): number {
    return this.clock ?? this.ctx?.currentTime ?? 0;
  }

  /** Render into an offline context instead of the speakers; set `clock` to schedule. */
  attachOffline(ctx: OfflineAudioContext): void {
    this.ctx = ctx as unknown as AudioContext;
    this.offline = true;
    this.clock = 0;
    this.build(ctx);
  }

  /** Create or resume the context. Call from a user gesture (tap, click, key). */
  unlock(): boolean {
    if (this.failed) return false;
    if (this.offline) return true;
    if (!this.ctx) {
      const Ctor = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        this.failed = true;
        return false;
      }
      try {
        this.ctx = new Ctor({ latencyHint: 'interactive' });
      } catch {
        this.failed = true;
        return false;
      }
      this.build(this.ctx);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return true;
  }

  suspend(): void {
    if (this.offline) return;
    if (this.ctx?.state === 'running') void this.ctx.suspend().catch(() => undefined);
  }

  /** Master and ambience levels (0…1, from Settings). */
  setVolumes(volume: number, ambience: number): void {
    this.volume = volume;
    this.ambienceVolume = ambience;
    if (!this.ctx) return;
    // Perceptual (squared) curve: the slider's middle sounds like the middle.
    this.master.gain.setTargetAtTime(volume * volume, this.ctx.currentTime, 0.05);
    this.ambience.gain.setTargetAtTime(ambience * ambience, this.ctx.currentTime, 0.05);
  }

  /** 0 = open, 1 = heavily muffled (focus: the world slows and dulls). */
  setMuffle(amount: number): void {
    if (!this.ctx) return;
    const f = 18000 * Math.pow(600 / 18000, Math.max(0, Math.min(1, amount)));
    this.world.frequency.setTargetAtTime(f, this.ctx.currentTime, 0.08);
  }

  /** Looping noise buffer of one colour (2.5 s, shared by every voice). */
  noise(colour: NoiseColour): AudioBuffer {
    const ctx = this.ctx!;
    let b = this.noises.get(colour);
    if (!b) {
      const length = Math.floor(ctx.sampleRate * 2.5);
      b = ctx.createBuffer(1, length, ctx.sampleRate);
      b.getChannelData(0).set(makeNoise(length, colour, colour === 'white' ? 11 : colour === 'pink' ? 23 : 37));
      this.noises.set(colour, b);
    }
    return b;
  }

  dispose(): void {
    if (!this.offline) void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.noises.clear();
  }

  private build(ctx: BaseAudioContext): void {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(limiter);
    this.world = ctx.createBiquadFilter();
    this.world.type = 'lowpass';
    this.world.frequency.value = 18000;
    this.world.Q.value = 0.5;
    this.world.connect(this.master);
    this.sfx = ctx.createGain();
    this.sfx.connect(this.world);
    this.ambience = ctx.createGain();
    this.ambience.connect(this.world);
    this.ui = ctx.createGain();
    this.ui.gain.value = 0.8;
    this.ui.connect(this.master);
    // Room: one short echo with a little feedback, dulled.
    this.room = ctx.createGain();
    const delay = ctx.createDelay(0.5);
    delay.delayTime.value = 0.075;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.32;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2200;
    this.room.connect(delay);
    delay.connect(tone);
    tone.connect(feedback);
    feedback.connect(delay);
    tone.connect(this.world);
    this.master.gain.value = this.volume * this.volume;
    this.ambience.gain.value = this.ambienceVolume * this.ambienceVolume;
  }
}
