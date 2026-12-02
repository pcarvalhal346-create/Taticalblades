import { RARITY_ORDER, type ItemInstance } from '../../game/types';
import { el } from '../dom';
import { ICONS } from '../icons';
import { bladeThumb, chunkedList, emptyState, itemName, rarityChip, relativeTime, screenHeader, type Screen, type ScreenContext } from './common';

type ItemSort = 'newest' | 'oldest' | 'name' | 'rarity';

/** Player inventory: individual owned instances (duplicates allowed). */
export class InventoryScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen' });
  private sort: ItemSort = 'newest';
  private favoritesOnly = false;
  private shelf = '';
  private text = '';
  private readonly grid = el('div', { class: 'tb-card-grid', attrs: { 'data-view': 'grid' } });
  private readonly count = el('p', { class: 'tb-muted tb-result-count', attrs: { 'aria-live': 'polite' } });

  constructor(private readonly ctx: ScreenContext) {}

  render(): void {
    const inventory = this.ctx.session.inventory;
    const shelves = [...new Set(inventory.map((i) => i.shelf).filter((s): s is string => !!s))].sort();
    if (this.shelf && !shelves.includes(this.shelf)) this.shelf = '';
    const toolbar = el('div', { class: 'tb-toolbar' }, [
      el('input', {
        class: 'tb-input tb-search',
        attrs: { type: 'search', placeholder: 'Search your items', 'aria-label': 'Search inventory', value: this.text },
        on: { input: (e) => ((this.text = (e.target as HTMLInputElement).value), this.renderItems()) },
      }),
      el('div', { class: 'tb-toolbar__group' }, [
        el('label', { class: 'tb-check' }, [
          el('input', { attrs: { type: 'checkbox', checked: this.favoritesOnly }, on: { change: (e) => ((this.favoritesOnly = (e.target as HTMLInputElement).checked), this.renderItems()) } }),
          el('span', { text: 'Favorites' }),
        ]),
        el(
          'select',
          { class: 'tb-input tb-input--compact', attrs: { 'aria-label': 'Shelf' }, on: { change: (e) => ((this.shelf = (e.target as HTMLSelectElement).value), this.renderItems()) } },
          [el('option', { attrs: { value: '' }, text: 'All shelves' }), ...shelves.map((s) => el('option', { attrs: { value: s, selected: s === this.shelf }, text: s }))],
        ),
        el(
          'select',
          { class: 'tb-input tb-input--compact', attrs: { 'aria-label': 'Sort items' }, on: { change: (e) => ((this.sort = (e.target as HTMLSelectElement).value as ItemSort), this.renderItems()) } },
          (
            [
              ['newest', 'Newest first'],
              ['oldest', 'Oldest first'],
              ['name', 'Name'],
              ['rarity', 'Rarity'],
            ] as const
          ).map(([v, l]) => el('option', { attrs: { value: v, selected: v === this.sort }, text: l })),
        ),
      ]),
    ]);
    this.element.replaceChildren(
      screenHeader('Inventory', 'Your individual digital collectibles. Several items can share one model.'),
      toolbar,
      this.count,
      this.grid,
    );
    this.renderItems();
  }

  private renderItems(): void {
    const ctx = this.ctx;
    const registry = ctx.registry();
    const all = ctx.session.inventory;
    if (!all.length) {
      this.count.textContent = '';
      const anyCollectible = registry.listBlades().some((b) => registry.isCollectible(b));
      this.grid.replaceChildren(
        emptyState(
          'Your inventory is empty',
          anyCollectible
            ? 'Open an available entry in the catalog and choose “Add to inventory”.'
            : 'No collectible models are available yet: the catalog has no licensed knife assets. Developers can import a GLB and save it to create an available entry.',
          { label: 'Open catalog', onClick: () => ctx.navigate('catalog') },
        ),
      );
      return;
    }
    const text = this.text.trim().toLowerCase();
    const items = all.filter((i) => (!this.favoritesOnly || i.favorite) && (!this.shelf || i.shelf === this.shelf) && (!text || itemName(ctx, i).toLowerCase().includes(text)));
    const rarity = (i: ItemInstance) => RARITY_ORDER[registry.blade(i.bladeId)?.rarity ?? 'standard'];
    const sorted = [...items].sort((a, b) => {
      switch (this.sort) {
        case 'oldest':
          return a.acquiredAt.localeCompare(b.acquiredAt);
        case 'name':
          return itemName(ctx, a).localeCompare(itemName(ctx, b));
        case 'rarity':
          return rarity(b) - rarity(a) || b.acquiredAt.localeCompare(a.acquiredAt);
        default:
          return b.acquiredAt.localeCompare(a.acquiredAt);
      }
    });
    this.count.textContent = `${sorted.length} of ${all.length} items`;
    if (!sorted.length) {
      this.grid.replaceChildren(emptyState('No items match', 'Change the search or filters.'));
      return;
    }
    chunkedList(this.grid, sorted, (item) => {
      const blade = registry.blade(item.bladeId);
      const variant = item.variantId ? registry.variants.get(item.variantId)?.displayName : null;
      return el('button', { class: 'tb-card', attrs: { type: 'button', 'data-item': item.instanceId }, on: { click: () => ctx.openItem(item.instanceId) } }, [
        blade ? bladeThumb(ctx, blade) : el('div', { class: 'tb-thumb tb-thumb--md is-missing' }),
        el('span', { class: 'tb-card__body' }, [
          el('span', { class: 'tb-card__name', text: itemName(ctx, item) }),
          el('span', { class: 'tb-card__meta', text: `${variant ?? 'Original finish'} · ${relativeTime(item.acquiredAt)}` }),
          el('span', { class: 'tb-card__chips' }, [blade ? rarityChip(blade.rarity) : el('span', { class: 'tb-chip', text: 'MISSING ENTRY' }), item.shelf ? el('span', { class: 'tb-chip', text: item.shelf }) : null]),
        ]),
        item.favorite ? el('span', { class: 'tb-card__fav', html: ICONS.starFilled }) : null,
      ]);
    });
  }
}
