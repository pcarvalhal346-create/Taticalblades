import { QUALITY_LEVELS, QUALITY_PRESETS, type QualityManager } from '../rendering/QualityManager';
import type { SettingsStore } from '../state/SettingsStore';
import { el, formatBytes, rangeField } from './dom';

export interface SettingsEnvironmentInfo {
  version: string;
  maxTextureSize: number;
  fullscreenSupported: boolean;
  /** Browser storage usage, when the Storage API is available. */
  storage: { usage: number; quota: number; persisted: boolean | null } | null;
  libraryAvailable: boolean;
  onRequestPersistence: () => void;
}

/** Builds the settings content (rendered inside a Modal). */
export function buildSettingsContent(
  settings: SettingsStore,
  quality: QualityManager,
  info: SettingsEnvironmentInfo,
  rerender: () => void,
): HTMLElement {
  const s = settings.get();
  const levels = QUALITY_LEVELS;

  const qualityGroup = el(
    'div',
    { class: 'tb-segmented', attrs: { role: 'radiogroup', 'aria-label': 'Graphics quality' } },
    levels.map((level) =>
      el('button', {
        class: 'tb-segmented__opt',
        attrs: { type: 'button', role: 'radio', 'aria-checked': String(quality.level === level), 'data-level': level },
        text: QUALITY_PRESETS[level].label.toUpperCase(),
        on: {
          click: () => {
            quality.setLevel(level);
            rerender();
          },
        },
      }),
    ),
  );

  const preset = quality.preset;
  const reloadNotice = quality.needsReload
    ? el('div', { class: 'tb-notice' }, [
        el('span', { text: 'Anti-aliasing changes apply after a reload. ' }),
        el('button', {
          class: 'tb-btn tb-btn--link',
          attrs: { type: 'button' },
          text: 'Reload now',
          on: { click: () => location.reload() },
        }),
      ])
    : null;

  const toggle = (key: 'autoRotate' | 'showStats' | 'reduceMotion' | 'adaptiveQuality' | 'developerMode' | 'bloodEffects' | 'visionCones' | 'radar', label: string, hint: string) => {
    const id = `tb-setting-${key}`;
    const input = el('input', {
      attrs: { type: 'checkbox', id, role: 'switch', checked: s[key] },
      on: {
        change: (event) => {
          settings.update({ [key]: (event.target as HTMLInputElement).checked });
        },
      },
    });
    return el('label', { class: 'tb-toggle', attrs: { for: id } }, [
      el('span', { class: 'tb-toggle__text' }, [el('strong', { text: label }), el('small', { text: hint })]),
      input,
      el('span', { class: 'tb-toggle__track', attrs: { 'aria-hidden': 'true' } }),
    ]);
  };

  return el('div', { class: 'tb-settings' }, [
    el('section', { class: 'tb-settings__section' }, [
      el('h3', { class: 'tb-label', text: 'Graphics quality' }),
      qualityGroup,
      el('p', { class: 'tb-muted', text: preset.description }),
      el('dl', { class: 'tb-kv tb-kv--compact' }, [
        el('dt', { text: 'Resolution cap' }),
        el('dd', { text: `${preset.pixelRatioCap}× DPR · ${Math.round(preset.renderScale * 100)}% scale` }),
        el('dt', { text: 'Dynamic shadows' }),
        el('dd', { text: preset.shadows ? `On · ${preset.shadowMapSize}px` : 'Off (baked contact shadow)' }),
        el('dt', { text: 'Anti-aliasing' }),
        el('dd', { text: preset.antialias ? 'MSAA' : 'Off' }),
      ]),
      reloadNotice,
      toggle('adaptiveQuality', 'Adaptive quality', 'Lower the preset automatically if rendering stays slow'),
    ]),
    el('section', { class: 'tb-settings__section' }, [
      el('h3', { class: 'tb-label', text: 'Inspection' }),
      toggle('autoRotate', 'Turntable rotation', 'Slowly orbit the object when idle'),
      toggle('reduceMotion', 'Reduce motion', 'Skip animated camera transitions; no camera motion in missions'),
      toggle('showStats', 'Performance overlay', 'FPS, frame time, draw calls, triangles, textures'),
    ]),
    el('section', { class: 'tb-settings__section' }, [
      el('h3', { class: 'tb-label', text: 'Operations' }),
      toggle('bloodEffects', 'Blood effects', 'Stylised particles on eliminations (off: neutral impact flash only)'),
      toggle('visionCones', 'Guard vision cones', 'Show where guards are looking'),
      toggle('radar', 'Radar', 'Nearby guards, walls and exits in a corner of the screen'),
      rangeField({ label: 'Look sensitivity', min: 0.4, max: 2.5, step: 0.1, value: s.lookSensitivity, format: (v) => `${v.toFixed(1)}×`, onInput: (v) => settings.update({ lookSensitivity: v }) }),
      rangeField({ label: 'Camera motion', min: 0, max: 1, step: 0.05, value: s.cameraMotion, format: (v) => (v < 0.05 ? 'Off' : `${Math.round(v * 100)}%`), onInput: (v) => settings.update({ cameraMotion: v }) }),
    ]),
    el('section', { class: 'tb-settings__section' }, [
      el('h3', { class: 'tb-label', text: 'Sound' }),
      rangeField({ label: 'Sound volume', min: 0, max: 1, step: 0.05, value: s.soundVolume, format: (v) => (v < 0.05 ? 'Off' : `${Math.round(v * 100)}%`), onInput: (v) => settings.update({ soundVolume: v }) }),
      rangeField({ label: 'Ambience', min: 0, max: 1, step: 0.05, value: s.ambienceVolume, format: (v) => (v < 0.05 ? 'Off' : `${Math.round(v * 100)}%`), onInput: (v) => settings.update({ ambienceVolume: v }) }),
    ]),
    el('section', { class: 'tb-settings__section' }, [
      el('h3', { class: 'tb-label', text: 'Development' }),
      toggle('developerMode', 'Developer tools', 'Catalog manager, manifest export/import, synthetic test data'),
    ]),
    el('section', { class: 'tb-settings__section' }, [
      el('h3', { class: 'tb-label', text: 'System' }),
      el('dl', { class: 'tb-kv tb-kv--compact' }, [
        el('dt', { text: 'Build' }),
        el('dd', { text: info.version }),
        el('dt', { text: 'Renderer' }),
        el('dd', { text: `WebGL 2 · max texture ${info.maxTextureSize}px` }),
        el('dt', { text: 'Fullscreen' }),
        el('dd', { text: info.fullscreenSupported ? 'Supported' : 'Not supported by this browser' }),
        el('dt', { text: 'Settings storage' }),
        el('dd', { text: settings.isPersistent ? 'Saved on this device' : 'Unavailable (private mode?) — not saved' }),
        el('dt', { text: 'Asset library' }),
        el('dd', { text: info.libraryAvailable ? 'IndexedDB available' : 'Unavailable in this browser' }),
        el('dt', { text: 'Storage used' }),
        el('dd', { text: info.storage ? `${formatBytes(info.storage.usage)} of ~${formatBytes(info.storage.quota)}` : 'Unknown' }),
        el('dt', { text: 'Protected from eviction' }),
        el('dd', { text: info.storage?.persisted === true ? 'Yes' : info.storage?.persisted === false ? 'No' : 'Unknown' }),
      ]),
      el('p', { class: 'tb-muted', text: 'Browser data (settings and saved assets) can be removed by the browser, the operating system or you. Keep your original GLB files.' }),
      info.storage?.persisted === false
        ? el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Request persistent storage', on: { click: () => info.onRequestPersistence() } })
        : null,
      el('button', {
        class: 'tb-btn tb-btn--secondary',
        attrs: { type: 'button' },
        text: 'Restore defaults',
        on: {
          click: () => {
            settings.reset();
            rerender();
          },
        },
      }),
    ]),
  ]);
}
