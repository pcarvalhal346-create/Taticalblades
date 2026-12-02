import { CATEGORY_LABELS, type AssetStatus, type CatalogCategory, type CatalogEntry } from '../data/catalogTypes';
import { el } from './dom';
import { ICONS } from './icons';

export const STATUS_LABEL: Record<AssetStatus, string> = {
  demo: 'DEMO',
  placeholder: 'EMPTY SLOT',
  'in-review': 'IN REVIEW',
  licensed: 'LICENSED',
  'user-imported': 'IMPORTED',
};

export interface CatalogPanelCallbacks {
  onSelect: (entry: CatalogEntry) => void;
  onImport: () => void;
}

/** Catalog list grouped by category; empty slots are visible but disabled. */
export class CatalogPanel {
  readonly element: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private activeId: string | null = null;
  private imported: CatalogEntry | null = null;

  constructor(
    private readonly entries: readonly CatalogEntry[],
    private readonly callbacks: CatalogPanelCallbacks,
  ) {
    this.list = el('div', { class: 'tb-catalog__list' });
    const importCard = el(
      'button',
      { class: 'tb-catalog__import', attrs: { type: 'button' }, on: { click: () => callbacks.onImport() } },
      [
        el('span', { class: 'tb-catalog__import-icon', html: ICONS.import }),
        el('span', { class: 'tb-catalog__import-text' }, [
          el('strong', { text: 'Import local GLB' }),
          el('small', { text: 'Inspect a model from this device' }),
        ]),
      ],
    );
    this.element = el('div', { class: 'tb-catalog' }, [importCard, this.list]);
    this.render();
  }

  setActive(entry: CatalogEntry | null): void {
    this.activeId = entry?.id ?? null;
    if (entry?.assetStatus === 'user-imported') this.imported = entry;
    this.render();
  }

  private render(): void {
    const groups = new Map<CatalogCategory, CatalogEntry[]>();
    const all = this.imported ? [this.imported, ...this.entries] : this.entries;
    for (const entry of all) {
      const list = groups.get(entry.category) ?? [];
      list.push(entry);
      groups.set(entry.category, list);
    }

    const sections: HTMLElement[] = [];
    for (const [category, items] of groups) {
      sections.push(
        el('section', { class: 'tb-catalog__group' }, [
          el('h3', { class: 'tb-label', text: CATEGORY_LABELS[category] }),
          el('ul', { class: 'tb-catalog__items', attrs: { role: 'list' } }, items.map((e) => this.renderItem(e))),
        ]),
      );
    }
    this.list.replaceChildren(...sections);
  }

  private renderItem(entry: CatalogEntry): HTMLLIElement {
    const unavailable = entry.assetStatus === 'placeholder';
    const imported = entry.assetStatus === 'user-imported';
    const active = entry.id === this.activeId;
    const thumb = entry.thumbnailPath
      ? el('img', { class: 'tb-catalog__thumb', attrs: { src: entry.thumbnailPath, alt: '', loading: 'lazy' } })
      : el('span', { class: 'tb-catalog__thumb', html: entry.category === 'demonstration' || imported ? ICONS.cube : ICONS.blade });

    const button = el(
      'button',
      {
        class: 'tb-catalog__item',
        attrs: {
          type: 'button',
          'aria-current': active ? 'true' : undefined,
          'aria-disabled': unavailable || (imported && !active) ? 'true' : undefined,
          'data-status': entry.assetStatus,
        },
        on: {
          click: () => {
            if (imported) return;
            this.callbacks.onSelect(entry);
          },
        },
      },
      [
        thumb,
        el('span', { class: 'tb-catalog__meta' }, [
          el('span', { class: 'tb-catalog__name', text: entry.displayName.replace(/ — Empty Slot$/, '') }),
          el('span', { class: 'tb-catalog__sub', text: unavailable ? 'No licensed asset' : entry.manufacturer }),
        ]),
        el('span', { class: 'tb-chip', attrs: { 'data-status': entry.assetStatus }, text: STATUS_LABEL[entry.assetStatus] }),
      ],
    );
    return el('li', {}, [button]);
  }
}
