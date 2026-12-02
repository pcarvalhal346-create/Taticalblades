import type { CosmeticVariant } from '../data/catalogTypes';
import { SURFACE_CONDITIONS, type SurfaceConditionId } from '../materials/SurfaceCondition';
import { el, section } from './dom';

export interface SurfacePanelActions {
  onCondition: (id: SurfaceConditionId) => void;
  onVariant: (id: string | null) => void;
}

/** Visual surface condition and catalog cosmetic finishes. */
export class SurfacePanel {
  readonly element = el('div', { class: 'tb-surface' });

  constructor(private readonly actions: SurfacePanelActions) {}

  render(state: { condition: SurfaceConditionId; variants: readonly CosmeticVariant[]; variantId: string | null; hasModel: boolean }): void {
    if (!state.hasModel) {
      this.element.replaceChildren(el('p', { class: 'tb-muted', text: 'No object loaded.' }));
      return;
    }
    const conditions = el(
      'div',
      { class: 'tb-condition-list', attrs: { role: 'radiogroup', 'aria-label': 'Surface condition' } },
      SURFACE_CONDITIONS.map((c) =>
        el(
          'button',
          {
            class: 'tb-condition',
            attrs: { type: 'button', role: 'radio', 'aria-checked': String(c.id === state.condition) },
            on: { click: () => this.actions.onCondition(c.id) },
          },
          [el('strong', { text: c.label }), el('small', { text: c.description })],
        ),
      ),
    );

    const options = [{ id: null as string | null, name: 'Original', swatch: '' }, ...state.variants];
    const variants = state.variants.length
      ? el(
          'div',
          { class: 'tb-swatches', attrs: { role: 'radiogroup', 'aria-label': 'Cosmetic finish' } },
          options.map((v) =>
            el(
              'button',
              {
                class: 'tb-swatch',
                attrs: { type: 'button', role: 'radio', 'aria-checked': String(v.id === state.variantId), title: v.name },
                on: { click: () => this.actions.onVariant(v.id) },
              },
              [
                el('span', { class: `tb-swatch__dot${v.swatch ? '' : ' tb-swatch__dot--original'}`, attrs: v.swatch ? { style: `background:${v.swatch}` } : {} }),
                el('span', { class: 'tb-swatch__name', text: v.name }),
              ],
            ),
          ),
        )
      : el('p', { class: 'tb-muted', text: 'No catalog finishes are defined for this asset. Use the Materials tab for manual edits.' });

    this.element.replaceChildren(
      section('Surface condition', [
        conditions,
        el('small', { class: 'tb-field__hint', text: 'Purely cosmetic and reversible. Approximated with texture masks (scratches, scuffs, dust, discoloration); the original asset is never modified.' }),
      ]),
      section('Cosmetic finish', [variants]),
    );
  }
}
