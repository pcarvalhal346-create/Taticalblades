import { LIGHTING_PRESETS, LIGHTING_PRESET_ORDER, type LightingPresetId } from '../rendering/LightingPresets';
import type { BackgroundOption } from '../rendering/StudioStage';
import { el, rangeField } from './dom';
import { ICONS } from './icons';

export interface PhotoModeActions {
  onPreset: (id: LightingPresetId) => void;
  onBackground: (option: BackgroundOption) => void;
  onExposure: (ev: number) => void;
  onCapture: () => Promise<void>;
  onExit: () => void;
}

const BACKGROUNDS: Array<{ id: BackgroundOption; label: string; swatch: string }> = [
  { id: 'preset', label: 'Preset', swatch: 'linear-gradient(135deg,#17181b,#0a0b0c)' },
  { id: 'graphite', label: 'Graphite', swatch: '#1d1f22' },
  { id: 'black', label: 'Black', swatch: '#000' },
  { id: 'grey', label: 'Grey', swatch: '#8d8e8f' },
  { id: 'white', label: 'White', swatch: '#f2f2f0' },
  { id: 'environment', label: 'Environment', swatch: 'linear-gradient(135deg,#555,#bbb)' },
];

/** Minimal photography toolbar shown while the regular interface is hidden. */
export class PhotoModeUI {
  readonly element: HTMLDivElement;
  private readonly captureButton: HTMLButtonElement;

  constructor(host: HTMLElement, private readonly actions: PhotoModeActions) {
    this.captureButton = el('button', { class: 'tb-photo__shutter', attrs: { type: 'button', 'aria-label': 'Capture photo' }, on: { click: () => void this.capture() } });
    this.captureButton.innerHTML = ICONS.camera;
    this.element = el('div', { class: 'tb-photo', attrs: { hidden: true, role: 'toolbar', 'aria-label': 'Photography mode' } });
    host.append(this.element);
  }

  open(state: { preset: LightingPresetId; background: BackgroundOption; exposureEv: number }): void {
    const chips = <T extends string>(items: Array<{ id: T; label: string; swatch?: string }>, current: T, onPick: (id: T) => void) =>
      el(
        'div',
        { class: 'tb-photo__chips', attrs: { role: 'radiogroup' } },
        items.map((item) => {
          const b = el(
            'button',
            {
              class: 'tb-photo__chip',
              attrs: { type: 'button', role: 'radio', 'aria-checked': String(item.id === current) },
              on: {
                click: () => {
                  b.parentElement?.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
                  onPick(item.id);
                },
              },
            },
            [item.swatch ? el('span', { class: 'tb-photo__swatch', attrs: { style: `background:${item.swatch}` } }) : null, el('span', { text: item.label })],
          );
          return b;
        }),
      );

    const exit = el('button', { class: 'tb-btn tb-btn--secondary tb-photo__exit', attrs: { type: 'button' }, text: 'Exit photo mode', on: { click: () => this.actions.onExit() } });
    this.element.replaceChildren(
      el('div', { class: 'tb-photo__top' }, [el('span', { class: 'tb-label', text: 'Photography mode' }), exit]),
      el('div', { class: 'tb-photo__panel' }, [
        el('div', { class: 'tb-photo__row' }, [
          el('span', { class: 'tb-label', text: 'Light' }),
          chips(LIGHTING_PRESET_ORDER.map((id) => ({ id, label: LIGHTING_PRESETS[id].label.split(' ')[0] })), state.preset, (id) => this.actions.onPreset(id)),
        ]),
        el('div', { class: 'tb-photo__row' }, [el('span', { class: 'tb-label', text: 'Backdrop' }), chips(BACKGROUNDS, state.background, (id) => this.actions.onBackground(id))]),
        el('div', { class: 'tb-photo__row tb-photo__row--bottom' }, [
          rangeField({ label: 'Exposure', min: -1.5, max: 1.5, step: 0.1, value: state.exposureEv, format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} EV`, onInput: (v) => this.actions.onExposure(v) }),
          this.captureButton,
        ]),
      ]),
    );
    this.element.hidden = false;
  }

  close(): void {
    this.element.hidden = true;
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  private async capture(): Promise<void> {
    this.captureButton.disabled = true;
    this.element.classList.add('is-capturing');
    try {
      await this.actions.onCapture();
    } finally {
      this.captureButton.disabled = false;
      setTimeout(() => this.element.classList.remove('is-capturing'), 180);
    }
  }
}
