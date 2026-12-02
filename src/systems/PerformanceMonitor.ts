import type { WebGLRenderer } from 'three';

export interface PerformanceSnapshot {
  /** Frames actually rendered during the last second. */
  fps: number;
  /** Mean CPU time spent in update+render (ms) over recent frames. */
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  textures: number;
  geometries: number;
  /** True when the loop is sleeping (render-on-demand). */
  idle: boolean;
}

const SAMPLES = 60;

/** Collects per-frame timings without allocating inside the render loop. */
export class PerformanceMonitor {
  private readonly frameTimes = new Float32Array(SAMPLES);
  private readonly frameStamps = new Float64Array(SAMPLES);
  /** Intervals between consecutive rendered frames (ms), for load detection. */
  private readonly intervals = new Float32Array(SAMPLES);
  private lastStamp = 0;
  private cursor = 0;
  private count = 0;
  private drawCalls = 0;
  private triangles = 0;

  constructor(private readonly renderer: WebGLRenderer) {}

  /** Call once after each rendered frame. */
  record(cpuMs: number): void {
    const info = this.renderer.info.render;
    this.drawCalls = info.calls;
    this.triangles = info.triangles;
    const now = performance.now();
    this.frameTimes[this.cursor] = cpuMs;
    this.frameStamps[this.cursor] = now;
    this.intervals[this.cursor] = this.lastStamp ? now - this.lastStamp : 0;
    this.lastStamp = now;
    this.cursor = (this.cursor + 1) % SAMPLES;
    this.count = Math.min(this.count + 1, SAMPLES);
  }

  /**
   * Median interval of back-to-back frames during the last `windowMs`
   * (gaps > 400 ms are idle periods, not slowness). Null without enough data.
   */
  continuousFrameInterval(windowMs = 4000, minSamples = 24): number | null {
    const now = performance.now();
    const values: number[] = [];
    for (let i = 0; i < this.count; i++) {
      const interval = this.intervals[i];
      if (now - this.frameStamps[i] <= windowMs && interval > 0 && interval < 400) values.push(interval);
    }
    if (values.length < minSamples) return null;
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  }

  snapshot(): PerformanceSnapshot {
    const now = performance.now();
    let frames = 0;
    let total = 0;
    let latest = 0;
    for (let i = 0; i < this.count; i++) {
      const stamp = this.frameStamps[i];
      latest = Math.max(latest, stamp);
      if (now - stamp <= 1000) frames++;
      total += this.frameTimes[i];
    }
    const memory = this.renderer.info.memory;
    return {
      fps: frames,
      frameTimeMs: this.count ? total / this.count : 0,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
      textures: memory.textures,
      geometries: memory.geometries,
      idle: this.count === 0 || now - latest > 500,
    };
  }
}
