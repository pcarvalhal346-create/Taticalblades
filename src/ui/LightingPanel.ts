import { LIGHTING_PRESETS, LIGHTING_PRESET_ORDER, type LightingPresetId } from '../rendering/LightingPresets';
import type { PresentationMode } from '../rendering/StudioStage';
import type { LightingState } from '../scenes/InspectionScene';
import { el, rangeField, section, segmented } from './dom';

export interface LightingPanelState {
  lighting: LightingState;
  mode: PresentationMode;
  reflectionSource: string;
}

export interface LightingPanelActions {
  onPreset: (id: LightingPresetId) => void;
  onMode: (mode: PresentationMode) => void;
  onLighting: (patch: Partial<LightingState>) => void;
  onLoadHdri: () => void;
  onClearHdri: () => void;
}

/** Lighting presets, presentation mode, exposure and reflection controls. */
export class LightingPanel {
  readonly element = el('div', { class: 'tb-lighting' });

  constructor(private readonly actions: LightingPanelActions) {}

  render(state: LightingPanelState, customHdri: string | null): void {
    const presets = el(
      'div',
      { class: 'tb-preset-grid', attrs: { role: 'radiogroup', 'aria-label': 'Lighting preset' } },
      LIGHTING_PRESET_ORDER.map((id) => {
        const p = LIGHTING_PRESETS[id];
        return el(
          'button',
          {
            class: 'tb-preset',
            attrs: { type: 'button', role: 'radio', 'aria-checked': String(state.lighting.preset === id), 'data-preset': id },
            on: { click: () => this.actions.onPreset(id) },
          },
          [
            el('span', { class: 'tb-preset__swatch', attrs: { style: `background: radial-gradient(circle at 50% 40%, ${p.background.inner}, ${p.background.outer})` } }),
            el('strong', { text: p.label }),
            el('small', { text: p.description }),
          ],
        );
      }),
    );

    const fmtEv = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} EV`;
    const fmtDeg = (v: number) => `${Math.round((v * 180) / Math.PI)}°`;

    this.element.replaceChildren(
      section('Lighting preset', [presets]),
      section('Presentation', [
        segmented<PresentationMode>({
          label: 'Presentation mode',
          value: state.mode,
          options: [
            { value: 'bench', label: 'BENCH', title: 'Object rests on the workbench' },
            { value: 'floating', label: 'FLOATING', title: 'Object floats in a neutral studio' },
          ],
          onChange: (mode) => this.actions.onMode(mode),
        }),
      ]),
      section('Exposure & reflections', [
        rangeField({ label: 'Exposure', min: -1.5, max: 1.5, step: 0.1, value: state.lighting.exposureEv, format: fmtEv, onInput: (v) => this.actions.onLighting({ exposureEv: v }) }),
        rangeField({ label: 'Reflection intensity', min: 0, max: 2, step: 0.05, value: state.lighting.environmentScale, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => this.actions.onLighting({ environmentScale: v }) }),
        rangeField({ label: 'Environment rotation', min: -Math.PI, max: Math.PI, step: 0.05, value: state.lighting.environmentRotation, format: fmtDeg, onInput: (v) => this.actions.onLighting({ environmentRotation: v }) }),
      ]),
      section('Reflection source', [
        el('p', { class: 'tb-muted', text: customHdri ? `Custom HDRI: ${customHdri}` : state.reflectionSource }),
        el('div', { class: 'tb-actions' }, [
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Load .hdr from device', on: { click: () => this.actions.onLoadHdri() } }),
          customHdri
            ? el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Use studio', on: { click: () => this.actions.onClearHdri() } })
            : null,
        ]),
        el('small', { class: 'tb-field__hint', text: 'HDRI files stay on this device for the session. Use only environment maps you have the right to use (e.g. CC0).' }),
      ]),
    );
  }
}
