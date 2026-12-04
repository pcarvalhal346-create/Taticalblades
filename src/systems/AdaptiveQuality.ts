import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { QualityLevel, QualityManager } from '../rendering/QualityManager';
import type { SettingsStore } from '../state/SettingsStore';
import type { PerformanceMonitor } from './PerformanceMonitor';

const LOWER: Record<QualityLevel, QualityLevel | null> = { ultra: 'high', high: 'medium', medium: 'low', low: null };

/**
 * Recovers from excessive GPU load: when the player is interacting and the
 * median frame interval stays above ~55 ms (< ~18 FPS) the quality preset
 * steps down one level. Never steps up automatically; the player can.
 */
export class AdaptiveQuality {
  private timer: ReturnType<typeof setInterval> | undefined;
  private cooldownUntil = 0;

  constructor(
    private readonly monitor: PerformanceMonitor,
    private readonly quality: QualityManager,
    private readonly settings: SettingsStore,
    private readonly bus: EventBus<GameEvents>,
    private readonly thresholdMs = 55,
  ) {}

  start(): void {
    this.stop();
    this.timer = setInterval(() => this.check(), 1000);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** Exposed for tests: decide once. Returns the new level if it stepped down. */
  check(now = performance.now()): QualityLevel | null {
    if (!this.settings.get().adaptiveQuality || now < this.cooldownUntil) return null;
    const interval = this.monitor.continuousFrameInterval();
    if (interval === null || interval < this.thresholdMs) return null;
    const next = LOWER[this.quality.level];
    if (!next) return null;
    this.cooldownUntil = now + 12_000;
    this.quality.setLevel(next);
    this.bus.emit('ui:toast', {
      message: `Rendering was slow (~${Math.round(1000 / interval)} FPS): graphics lowered to ${next.toUpperCase()}. Change it in Settings.`,
      tone: 'warn',
    });
    return next;
  }
}
