import type { ModelStats } from '../assets/ModelPreparer';
import { CATEGORY_LABELS, type CatalogEntry } from '../data/catalogTypes';
import { STATUS_LABEL } from './CatalogPanel';
import { el, formatNumber } from './dom';

/** Object information: identity, technical data, provenance and variants. */
export class InfoPanel {
  readonly element: HTMLDivElement;

  constructor(private readonly onVariant: (variantId: string | null) => void) {
    this.element = el('div', { class: 'tb-info' });
    this.renderEmpty();
  }

  renderEmpty(message = 'No object on the bench.'): void {
    this.element.replaceChildren(el('p', { class: 'tb-muted', text: message }));
  }

  render(entry: CatalogEntry, stats: ModelStats, activeVariant: string | null): void {
    const [sx, sy, sz] = stats.sourceSize;
    const mm = (m: number) => `${(m * 1000).toFixed(m < 0.1 ? 1 : 0)} mm`;
    const dims = `${mm(sx)} × ${mm(sy)} × ${mm(sz)}`;

    const header = el('div', { class: 'tb-info__header' }, [
      el('div', { class: 'tb-info__eyebrow' }, [
        el('span', { class: 'tb-label', text: CATEGORY_LABELS[entry.category] }),
        el('span', { class: 'tb-chip', attrs: { 'data-status': entry.assetStatus }, text: STATUS_LABEL[entry.assetStatus] }),
      ]),
      el('h2', { class: 'tb-info__title', text: entry.displayName }),
      el('div', { class: 'tb-info__maker', text: entry.manufacturer }),
    ]);

    const notices: HTMLElement[] = [];
    if (entry.assetStatus === 'demo') {
      notices.push(el('p', { class: 'tb-notice', text: 'Demonstration object — not a knife and not a collectible asset.' }));
    }
    if (entry.assetStatus === 'user-imported') {
      notices.push(el('p', { class: 'tb-notice', text: 'Imported for this session only. Licence not verified.' }));
    }

    const spec = this.table('Technical data', [
      ['Triangles', formatNumber(stats.triangles)],
      ['Vertices', formatNumber(stats.vertices)],
      ['Meshes', formatNumber(stats.meshes)],
      ['Materials', formatNumber(stats.materials)],
      ['Textures', formatNumber(stats.textures)],
      ['Bounds (file units as m)', dims],
    ]);

    const source = entry.sourceURL
      ? el('a', { text: entry.sourceURL, attrs: { href: entry.sourceURL, target: '_blank', rel: 'noopener noreferrer' } })
      : '—';
    const provenance = this.table('Asset provenance', [
      ['Author', entry.assetAuthor ?? '—'],
      ['Source', source],
      ['Licence', entry.license ?? '—'],
      ['Attribution', entry.attribution ?? '—'],
      ['Rarity', entry.rarity.toUpperCase()],
    ]);

    const sections: HTMLElement[] = [header, ...notices, el('p', { class: 'tb-info__desc', text: entry.description })];

    if (entry.cosmeticVariants.length) {
      const options = [{ id: null as string | null, name: 'Original', swatch: '' }, ...entry.cosmeticVariants];
      sections.push(
        el('section', { class: 'tb-info__section' }, [
          el('h3', { class: 'tb-label', text: 'Cosmetic finish' }),
          el(
            'div',
            { class: 'tb-swatches', attrs: { role: 'radiogroup', 'aria-label': 'Cosmetic finish' } },
            options.map((v) =>
              el(
                'button',
                {
                  class: 'tb-swatch',
                  attrs: { type: 'button', role: 'radio', 'aria-checked': String(v.id === activeVariant), title: v.name },
                  on: { click: () => this.onVariant(v.id) },
                },
                [
                  el('span', {
                    class: `tb-swatch__dot${v.swatch ? '' : ' tb-swatch__dot--original'}`,
                    attrs: v.swatch ? { style: `background:${v.swatch}` } : {},
                  }),
                  el('span', { class: 'tb-swatch__name', text: v.name }),
                ],
              ),
            ),
          ),
        ]),
      );
    }
    sections.push(spec, provenance);
    this.element.replaceChildren(...sections);
  }

  private table(title: string, rows: Array<[string, string | Node]>): HTMLElement {
    return el('section', { class: 'tb-info__section' }, [
      el('h3', { class: 'tb-label', text: title }),
      el(
        'dl',
        { class: 'tb-kv' },
        rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', {}, [v])]),
      ),
    ]);
  }
}
