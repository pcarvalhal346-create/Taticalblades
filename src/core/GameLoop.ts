/**
 * requestAnimationFrame loop with delta time and render-on-demand.
 *
 * The loop sleeps (no rAF scheduled) when the tick reports nothing is
 * changing and no frames were requested, so an idle inspection scene costs
 * no GPU time and no battery. Call `requestFrames()` to wake it.
 */
export type TickFn = (delta: number, elapsed: number) => boolean;

export class GameLoop {
  /** Maximum delta passed to the tick, so a tab switch can't cause a huge jump. */
  static readonly MAX_DELTA = 0.1;

  private rafId = 0;
  private lastTime = -1;
  private elapsed = 0;
  private pendingFrames = 0;
  private readonly suspendReasons = new Set<string>();
  private disposed = false;

  constructor(private readonly tick: TickFn) {}

  /** True while a frame is scheduled. */
  get isAwake(): boolean {
    return this.rafId !== 0;
  }

  /** Ensure at least `count` more frames are rendered. */
  requestFrames(count = 1): void {
    this.pendingFrames = Math.max(this.pendingFrames, count);
    this.wake();
  }

  /** Pause the loop for a named reason (e.g. "hidden", "contextlost"). */
  suspend(reason: string): void {
    this.suspendReasons.add(reason);
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  resume(reason: string): void {
    this.suspendReasons.delete(reason);
    this.lastTime = -1;
    this.requestFrames(2);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private wake(): void {
    if (this.rafId || this.disposed || this.suspendReasons.size > 0) return;
    this.lastTime = -1;
    this.rafId = requestAnimationFrame(this.frame);
  }

  private readonly frame = (time: number): void => {
    this.rafId = 0;
    if (this.disposed || this.suspendReasons.size > 0) return;

    const delta = this.lastTime < 0 ? 1 / 60 : Math.min((time - this.lastTime) / 1000, GameLoop.MAX_DELTA);
    this.lastTime = time;
    this.elapsed += delta;

    let keepRunning = false;
    try {
      keepRunning = this.tick(delta, this.elapsed);
    } catch (error) {
      console.error('[GameLoop] tick failed', error);
    }
    if (this.pendingFrames > 0) this.pendingFrames--;

    if (keepRunning || this.pendingFrames > 0) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };
}
