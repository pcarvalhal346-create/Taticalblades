import { CATEGORY_LABELS, type AssetStatus, type CatalogCategory, type CatalogEntry } from '../data/catalogTypes';
import type { StoredAssetRecord } from '../state/AssetLibrary';
import { el, formatNumber } from './dom';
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
  onSelectLibrary: (record: StoredAssetRecord) => void;
}

/** Catalog list grouped by category; empty slots are visible but disabled. */
export class CatalogPanel {
  readonly element: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private activeId: string | null = null;
  private imported: CatalogEntry | null = null;
  private library: StoredAssetRecord[] = [];
  private libraryState: 'loading' | 'ready' | 'unavailable' = 'loading';
  private objectUrls: string[] = [];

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

  setActive(entry: CatalogEntry | null, libraryId: string | null = null): void {
    this.activeId = libraryId ?? entry?.id ?? null;
    this.imported = entry?.id.startsWith('import-') ? entry : null;
    this.render();
  }

  setLibrary(records: StoredAssetRecord[] | null): void {
    this.library = records ?? [];
    this.libraryState = records ? 'ready' : 'unavailable';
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

    for (const url of this.objectUrls) URL.revokeObjectURL(url);
    this.objectUrls = [];
    const sections: HTMLElement[] = [this.renderLibrary()];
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

  private renderLibrary(): HTMLElement {
    const items =
      this.libraryState === 'unavailable'
        ? [el('li', { class: 'tb-muted tb-catalog__empty', text: 'Local storage is unavailable in this browser.' })]
        : this.libraryState === 'loading'
          ? [el('li', { class: 'tb-muted tb-catalog__empty', text: 'Loading…' })]
          : this.library.length === 0
            ? [el('li', { class: 'tb-muted tb-catalog__empty', text: 'No saved assets yet. Import a GLB and save it to the library.' })]
            : this.library.map((record) => {
                let thumb: HTMLElement;
                if (record.thumbnail) {
                  const url = URL.createObjectURL(record.thumbnail);
                  this.objectUrls.push(url);
                  thumb = el('img', { class: 'tb-catalog__thumb', attrs: { src: url, alt: '', loading: 'lazy' } });
                } else {
                  thumb = el('span', { class: 'tb-catalog__thumb', html: ICONS.cube });
                }
                return el('li', {}, [
                  el(
                    'button',
                    {
                      class: 'tb-catalog__item',
                      attrs: { type: 'button', 'aria-current': this.activeId === record.id ? 'true' : undefined, 'data-status': record.entry.assetStatus },
                      on: { click: () => this.callbacks.onSelectLibrary(record) },
                    },
                    [
                      thumb,
                      el('span', { class: 'tb-catalog__meta' }, [
                        el('span', { class: 'tb-catalog__name', text: record.entry.displayName }),
                        el('span', { class: 'tb-catalog__sub', text: `${formatNumber(record.stats.triangles)} tris · ${record.entry.manufacturer || 'Unspecified'}` }),
                      ]),
                      el('span', { class: 'tb-chip', attrs: { 'data-status': record.entry.assetStatus }, text: STATUS_LABEL[record.entry.assetStatus] }),
                    ],
                  ),
                ]);
              });
    return el('section', { class: 'tb-catalog__group' }, [
      el('h3', { class: 'tb-label', text: 'My library (this device)' }),
      el('ul', { class: 'tb-catalog__items', attrs: { role: 'list' } }, items),
    ]);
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
