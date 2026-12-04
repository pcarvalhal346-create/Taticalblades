import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { QualityManager, QUALITY_PRESETS, defaultQualityFor } from '../src/rendering/QualityManager';
import { SettingsStore, createDefaultSettings, sanitizeSettings, type KeyValueStorage } from '../src/state/SettingsStore';
import type { GameEvents } from '../src/core/GameEvents';

class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

describe('EventBus', () => {
  it('delivers, unsubscribes and isolates failing listeners', () => {
    const bus = new EventBus<{ ping: number }>();
    const seen: number[] = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    bus.on('ping', () => { throw new Error('boom'); });
    const off = bus.on('ping', (n) => seen.push(n));
    bus.emit('ping', 1);
    off();
    bus.emit('ping', 2);
    expect(seen).toEqual([1]);
  });

  it('once() fires a single time', () => {
    const bus = new EventBus<{ ping: number }>();
    const fn = vi.fn();
    bus.once('ping', fn);
    bus.emit('ping', 1);
    bus.emit('ping', 2);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('Settings', () => {
  const defaults = createDefaultSettings('low');

  it('sanitises unknown/invalid persisted data field by field', () => {
    expect(sanitizeSettings(null, defaults)).toEqual(defaults);
    expect(sanitizeSettings({ quality: 'cinematic', autoRotate: true, showStats: 'yes' }, defaults)).toEqual({
      ...defaults,
      autoRotate: true,
    });
  });

  it('persists and reloads', () => {
    const storage = new MemoryStorage();
    new SettingsStore(defaults, storage).update({ quality: 'high', showStats: true });
    const reloaded = new SettingsStore(defaults, storage);
    expect(reloaded.get().quality).toBe('high');
    expect(reloaded.get().showStats).toBe(true);
  });

  it('survives corrupted storage and missing storage', () => {
    const storage = new MemoryStorage();
    storage.setItem('tactical-blades.settings', '{not json');
    expect(new SettingsStore(defaults, storage).get()).toEqual(defaults);
    const volatile = new SettingsStore(defaults, null);
    volatile.update({ autoRotate: true });
    expect(volatile.isPersistent).toBe(false);
    expect(volatile.get().autoRotate).toBe(true);
  });
});

describe('QualityManager', () => {
  it('defaults conservatively on touch / low-memory devices', () => {
    expect(defaultQualityFor({ coarsePointer: true })).toBe('low');
    expect(defaultQualityFor({ coarsePointer: false, deviceMemory: 4 })).toBe('low');
    expect(defaultQualityFor({ coarsePointer: false, deviceMemory: 8, hardwareConcurrency: 8 })).toBe('medium');
  });

  it('presets scale monotonically', () => {
    const { low, medium, high } = QUALITY_PRESETS;
    expect(low.pixelRatioCap).toBeLessThan(medium.pixelRatioCap);
    expect(medium.pixelRatioCap).toBeLessThan(high.pixelRatioCap);
    expect(low.shadows).toBe(false);
    expect(high.shadowMapSize).toBeGreaterThan(medium.shadowMapSize);
    expect(QUALITY_PRESETS.ultra.shadowMapSize).toBeGreaterThan(high.shadowMapSize);
    expect(QUALITY_PRESETS.ultra.pixelRatioCap).toBeLessThanOrEqual(2);
  });

  it('emits once per real change, including settings reset, and flags MSAA reloads', () => {
    const bus = new EventBus<GameEvents>();
    const settings = new SettingsStore(createDefaultSettings('low'), new MemoryStorage());
    const quality = new QualityManager(settings, bus);
    const levels: string[] = [];
    bus.on('quality:changed', ({ level }) => levels.push(level));
    quality.setLevel('low');
    quality.setLevel('high');
    settings.update({ showStats: true });
    settings.reset();
    expect(levels).toEqual(['high', 'low']);
    quality.setLevel('medium');
    expect(quality.needsReload).toBe(true); // started on LOW (no MSAA)
  });
});
