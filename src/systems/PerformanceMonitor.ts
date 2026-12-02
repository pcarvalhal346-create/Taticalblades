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
    this.frameTimes[this.cursor] = cpuMs;
    this.frameStamps[this.cursor] = performance.now();
    this.cursor = (this.cursor + 1) % SAMPLES;
    this.count = Math.min(this.count + 1, SAMPLES);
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
