import { availabilityOf, EMPTY_QUERY, queryCatalog, type AvailabilityFilter, type CatalogQuery, type CatalogSort } from '../../game/CatalogQuery';
import { BLADE_CATEGORIES, BLADE_CATEGORY_LABELS, type BladeDefinition, type Rarity } from '../../game/types';
import { countByBlade } from '../../game/Inventory';
import { el } from '../dom';
import { ICONS } from '../icons';
import { availabilityChip, bladeThumb, chunkedList, emptyState, rarityChip, RARITY_LABEL, screenHeader, type Screen, type ScreenContext } from './common';

const SORTS: Array<{ value: CatalogSort; label: string }> = [
  { value: 'name', label: 'Name' },
  { value: 'rarity', label: 'Rarity (fictional)' },
  { value: 'acquisition', label: 'Acquisition status' },
  { value: 'added', label: 'Date added' },
];

/** Searchable digital catalog (encyclopedia-style, not a store). */
export class CatalogScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen tb-catalog-screen' });
  private query: CatalogQuery = { ...EMPTY_QUERY };
  private filtersOpen = false;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly results = el('div', { class: 'tb-card-grid' });
  private readonly count = el('p', { class: 'tb-muted tb-result-count', attrs: { 'aria-live': 'polite' } });
  private readonly filterPanel = el('div', { class: 'tb-filters' });
  private built = false;

  constructor(private readonly ctx: ScreenContext) {}

  render(): void {
    const prefs = this.ctx.session.profile.preferences;
    this.query.hideUnavailable = prefs.hideUnavailable;
    if (!this.built) this.build();
    this.results.dataset.view = prefs.catalogView;
    this.renderFilters();
    this.renderResults();
  }

  /** External entry points (e.g. Home "favorites"). */
  applyPreset(patch: Partial<CatalogQuery>): void {
    this.query = { ...EMPTY_QUERY, hideUnavailable: this.query.hideUnavailable, ...patch };
    this.built = false;
    this.render();
  }

  private build(): void {
    this.built = true;
    const prefs = this.ctx.session.profile.preferences;
    const search = el('input', {
      class: 'tb-input tb-search',
      attrs: { type: 'search', placeholder: 'Search name, maker or #tag', 'aria-label': 'Search catalog', value: this.query.text, enterkeyhint: 'search' },
      on: {
        input: (e) => {
          clearTimeout(this.searchTimer);
          const value = (e.target as HTMLInputElement).value;
          this.searchTimer = setTimeout(() => {
            this.query.text = value;
            this.renderResults();
          }, 180);
        },
      },
    });
    const sort = el(
      'select',
      { class: 'tb-input tb-input--compact', attrs: { 'aria-label': 'Sort by' }, on: { change: (e) => ((this.query.sort = (e.target as HTMLSelectElement).value as CatalogSort), this.renderResults()) } },
      SORTS.map((s) => el('option', { attrs: { value: s.value, selected: s.value === this.query.sort }, text: s.label })),
    );
    const dir = el('button', {
      class: 'tb-btn tb-btn--secondary tb-btn--icon',
      attrs: { type: 'button', 'aria-label': 'Toggle sort direction', title: 'Toggle sort direction' },
      text: this.query.descending ? '↓' : '↑',
      on: {
        click: () => {
          this.query.descending = !this.query.descending;
          dir.textContent = this.query.descending ? '↓' : '↑';
          this.renderResults();
        },
      },
    });
    const viewToggle = (view: 'grid' | 'list', icon: string) =>
      el('button', {
        class: 'tb-btn tb-btn--secondary tb-btn--icon',
        attrs: { type: 'button', 'aria-label': `${view} view`, 'aria-pressed': String(prefs.catalogView === view) },
        html: icon,
        on: {
          click: () => {
            this.ctx.session.setPreferences({ catalogView: view });
            this.element.querySelectorAll('[aria-label$=" view"]').forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('aria-label') === `${view} view`)));
            this.results.dataset.view = view;
          },
        },
      });
    const filterButton = el('button', {
      class: 'tb-btn tb-btn--secondary',
      attrs: { type: 'button', 'aria-expanded': String(this.filtersOpen), 'aria-controls': 'tb-catalog-filters' },
      html: ICONS.filter,
      on: {
        click: () => {
          this.filtersOpen = !this.filtersOpen;
          filterButton.setAttribute('aria-expanded', String(this.filtersOpen));
          this.filterPanel.hidden = !this.filtersOpen;
        },
      },
    });
    filterButton.append(el('span', { text: 'Filters' }));
    this.filterPanel.id = 'tb-catalog-filters';
    this.filterPanel.hidden = !this.filtersOpen;

    const actions = [
      el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Import GLB', on: { click: () => this.ctx.openImport() } }),
    ];
    this.element.replaceChildren(
      screenHeader('Catalog', 'Digital collection encyclopedia. Entries without a licensed 3D asset are shown as unavailable.', actions),
      el('div', { class: 'tb-toolbar' }, [search, el('div', { class: 'tb-toolbar__group' }, [filterButton, sort, dir, viewToggle('grid', ICONS.grid), viewToggle('list', ICONS.list)])]),
      this.filterPanel,
      this.count,
      this.results,
    );
  }

  private renderFilters(): void {
    const registry = this.ctx.registry();
    // `current` is read on every click: the selection changes after render.
    const chipGroup = <T extends string>(title: string, options: Array<{ value: T; label: string }>, current: () => T[], onChange: (next: T[]) => void) =>
      el('fieldset', { class: 'tb-chipset' }, [
        el('legend', { class: 'tb-label', text: title }),
        ...options.map((o) =>
          el('button', {
            class: 'tb-filter-chip',
            attrs: { type: 'button', 'aria-pressed': String(current().includes(o.value)) },
            text: o.label,
            on: {
              click: (e) => {
                const selected = current();
                const on = !selected.includes(o.value);
                const next = on ? [...selected, o.value] : selected.filter((v) => v !== o.value);
                (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(on));
                onChange(next);
                this.renderResults();
              },
            },
          }),
        ),
      ]);
    const toggle = (label: string, key: 'favoritesOnly' | 'recentOnly' | 'ownedOnly' | 'hideUnavailable') =>
      el('label', { class: 'tb-check' }, [
        el('input', {
          attrs: { type: 'checkbox', checked: this.query[key] },
          on: {
            change: (e) => {
              this.query[key] = (e.target as HTMLInputElement).checked;
              if (key === 'hideUnavailable') this.ctx.session.setPreferences({ hideUnavailable: this.query.hideUnavailable });
              this.renderResults();
            },
          },
        }),
        el('span', { text: label }),
      ]);
    const makers = [...registry.manufacturers.values()].map((m) => ({ value: m.id, label: m.displayName }));
    const collections = [...registry.collections.values()].map((c) => ({ value: c.id, label: c.name }));
    this.filterPanel.replaceChildren(
      el('div', { class: 'tb-filters__toggles' }, [toggle('Favorites', 'favoritesOnly'), toggle('Recently inspected', 'recentOnly'), toggle('Owned', 'ownedOnly'), toggle('Hide unavailable', 'hideUnavailable')]),
      chipGroup('Category', BLADE_CATEGORIES.map((c) => ({ value: c, label: BLADE_CATEGORY_LABELS[c] })), () => this.query.categories, (v) => (this.query.categories = v)),
      chipGroup('Maker / group', makers, () => this.query.manufacturers, (v) => (this.query.manufacturers = v)),
      chipGroup('Collection', collections, () => this.query.collections, (v) => (this.query.collections = v)),
      chipGroup<AvailabilityFilter>('Availability', [{ value: 'available', label: 'Available' }, { value: 'catalog-only', label: 'Awaiting asset' }, { value: 'unavailable', label: 'Unavailable' }], () => this.query.availability, (v) => (this.query.availability = v)),
      chipGroup<Rarity>('Rarity (fictional)', (Object.keys(RARITY_LABEL) as Rarity[]).map((r) => ({ value: r, label: RARITY_LABEL[r] })), () => this.query.rarities, (v) => (this.query.rarities = v)),
      el('p', { class: 'tb-field__hint', text: 'Maker groups are proposed catalog groupings only — no partnership or endorsement is implied.' }),
      el('button', {
        class: 'tb-btn tb-btn--link',
        attrs: { type: 'button' },
        text: 'Clear all filters',
        on: {
          click: () => {
            this.query = { ...EMPTY_QUERY, text: this.query.text, sort: this.query.sort, descending: this.query.descending };
            this.ctx.session.setPreferences({ hideUnavailable: false });
            this.renderFilters();
            this.renderResults();
          },
        },
      }),
    );
  }

  private renderResults(): void {
    const ctx = this.ctx;
    const registry = ctx.registry();
    const results = queryCatalog({ registry, profile: ctx.session.profile, inventory: ctx.session.inventory }, this.query);
    const total = registry.blades.size;
    this.count.textContent = `${results.length} of ${total} entries`;
    if (!results.length) {
      this.results.replaceChildren(emptyState('No entries match', 'Try clearing filters or changing the search.', { label: 'Clear search', onClick: () => this.applyPreset({}) }));
      return;
    }
    const owned = countByBlade(ctx.session.inventory);
    const favorites = new Set(ctx.session.profile.favoriteBladeIds);
    chunkedList(this.results, results, (blade) => this.card(blade, owned.get(blade.id) ?? 0, favorites.has(blade.id)));
  }

  private card(blade: BladeDefinition, ownedCount: number, favorite: boolean): HTMLElement {
    const ctx = this.ctx;
    const available = availabilityOf(ctx.registry(), blade) === 'available';
    return el(
      'button',
      {
        class: `tb-card${available ? '' : ' is-unavailable'}`,
        attrs: { type: 'button', 'data-blade': blade.id, 'aria-label': `${blade.displayName}${available ? '' : ' (unavailable)'}` },
        on: { click: () => ctx.openBlade(blade.id) },
      },
      [
        bladeThumb(ctx, blade, 'md', !available),
        el('span', { class: 'tb-card__body' }, [
          el('span', { class: 'tb-card__name', text: blade.displayName }),
          el('span', { class: 'tb-card__meta', text: `${ctx.registry().manufacturerName(blade)} · ${BLADE_CATEGORY_LABELS[blade.category]}` }),
          el('span', { class: 'tb-card__chips' }, [
            availabilityChip(ctx, blade),
            rarityChip(blade.rarity),
            ownedCount ? el('span', { class: 'tb-chip', attrs: { 'data-owned': 'true' }, text: `OWNED ×${ownedCount}` }) : null,
          ]),
        ]),
        favorite ? el('span', { class: 'tb-card__fav', html: ICONS.starFilled, attrs: { title: 'Favorite' } }) : null,
      ],
    );
  }
}
