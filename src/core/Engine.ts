import { EventBus } from './EventBus';
import type { GameEvents } from './GameEvents';
import { GameLoop } from './GameLoop';
import { Renderer } from './Renderer';
import type { GameScene } from '../scenes/GameScene';
import type { QualityManager } from '../rendering/QualityManager';
import { PerformanceMonitor } from '../systems/PerformanceMonitor';

export interface EngineOptions {
  container: HTMLElement;
  bus: EventBus<GameEvents>;
  quality: QualityManager;
}

/**
 * Hosts one GameScene at a time on a shared renderer and drives the loop.
 * Rendering is on demand: scenes report when they are still changing and
 * other systems call `invalidate()` after mutating the scene.
 */
export class Engine {
  readonly renderer: Renderer;
  readonly loop: GameLoop;
  readonly monitor: PerformanceMonitor;
  readonly bus: EventBus<GameEvents>;

  private activeScene: GameScene | null = null;
  private readonly unsubscribers: Array<() => void> = [];

  constructor(private readonly options: EngineOptions) {
    this.bus = options.bus;
    this.renderer = new Renderer({
      container: options.container,
      antialias: options.quality.startupPreset.antialias,
      bus: options.bus,
    });
    this.monitor = new PerformanceMonitor(this.renderer.three);
    this.loop = new GameLoop(this.tick);

    this.unsubscribers.push(
      this.renderer.onResize((w, h) => {
        this.activeScene?.resize(w, h);
        this.invalidate();
      }),
      this.bus.on('quality:changed', () => this.applyQuality()),
      this.bus.on('renderer:contextlost', () => this.loop.suspend('contextlost')),
      this.bus.on('renderer:contextrestored', () => {
        this.activeScene?.onContextRestored();
        this.loop.resume('contextlost');
      }),
    );

    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.applyQuality();
  }

  get scene(): GameScene | null {
    return this.activeScene;
  }

  /** Swap the hosted scene, disposing the previous one. */
  setScene(scene: GameScene): void {
    this.activeScene?.dispose();
    this.activeScene = scene;
    const { width, height } = this.renderer.size;
    scene.resize(width, height);
    scene.applyQuality(this.options.quality.preset);
    this.invalidate(2);
  }

  /** Request a redraw (e.g. after changing materials or loading a model). */
  invalidate(frames = 1): void {
    this.loop.requestFrames(frames);
  }

  /**
   * Render one frame synchronously (used for screenshots: the drawing buffer
   * is only readable in the same task as the render).
   */
  renderNow(): void {
    const scene = this.activeScene;
    if (!scene || this.renderer.isContextLost) return;
    scene.update(0, 0);
    this.renderer.render(scene.scene, scene.camera);
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    for (const off of this.unsubscribers) off();
    this.loop.dispose();
    this.activeScene?.dispose();
    this.activeScene = null;
    this.renderer.dispose();
  }

  private applyQuality(): void {
    const preset = this.options.quality.preset;
    this.renderer.setPixelPolicy(preset.pixelRatioCap, preset.renderScale);
    this.renderer.setShadowsEnabled(preset.shadows);
    this.activeScene?.applyQuality(preset);
    this.invalidate(2);
  }

  private readonly tick = (delta: number, elapsed: number): boolean => {
    const scene = this.activeScene;
    if (!scene || this.renderer.isContextLost) return false;
    const start = performance.now();
    const changing = scene.update(delta, elapsed);
    this.renderer.render(scene.scene, scene.camera);
    this.monitor.record(performance.now() - start);
    return changing;
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.loop.suspend('hidden');
    else this.loop.resume('hidden');
  };
}
