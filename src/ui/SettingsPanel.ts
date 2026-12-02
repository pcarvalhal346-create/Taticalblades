import { QUALITY_PRESETS, type QualityLevel, type QualityManager } from '../rendering/QualityManager';
import type { SettingsStore } from '../state/SettingsStore';
import { el } from './dom';

export interface SettingsEnvironmentInfo {
  version: string;
  maxTextureSize: number;
  fullscreenSupported: boolean;
}

/** Builds the settings content (rendered inside a Modal). */
export function buildSettingsContent(
  settings: SettingsStore,
  quality: QualityManager,
  info: SettingsEnvironmentInfo,
  rerender: () => void,
): HTMLElement {
  const s = settings.get();
  const levels: QualityLevel[] = ['low', 'medium', 'high'];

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

  const toggle = (key: 'autoRotate' | 'showStats' | 'reduceMotion', label: string, hint: string) => {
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
    ]),
    el('section', { class: 'tb-settings__section' }, [
      el('h3', { class: 'tb-label', text: 'Inspection' }),
      toggle('autoRotate', 'Turntable rotation', 'Slowly orbit the object when idle'),
      toggle('reduceMotion', 'Reduce motion', 'Skip animated camera transitions'),
      toggle('showStats', 'Performance overlay', 'FPS, frame time, draw calls, triangles, textures'),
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
      ]),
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
