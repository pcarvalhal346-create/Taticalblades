import type { CollectionProgress } from '../../game/Collections';
import { el } from '../dom';
import { bladeThumb, emptyState, itemName, progressBar, screenHeader, type Screen, type ScreenContext } from './common';

/** Lightweight collection room (2D). A 3D exhibition room is a later phase. */
export class CollectionsScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen' });

  constructor(private readonly ctx: ScreenContext) {}

  render(): void {
    const ctx = this.ctx;
    const progress = ctx.session.collections();
    const completed = progress.filter((p) => p.complete);
    const featured = [...progress].filter((p) => !p.complete && p.members.length).sort((a, b) => b.ratio - a.ratio || a.unavailableIds.length - b.unavailableIds.length)[0] ?? null;
    const recent = [...ctx.session.inventory].sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt)).slice(0, 8);
    const favorites = ctx.session.inventory.filter((i) => i.favorite).slice(0, 8);

    const itemStrip = (items: typeof recent, empty: string) =>
      items.length
        ? el(
            'div',
            { class: 'tb-strip' },
            items.map((item) => {
              const blade = ctx.registry().blade(item.bladeId);
              return el('button', { class: 'tb-strip__item', attrs: { type: 'button' }, on: { click: () => ctx.openItem(item.instanceId) } }, [
                blade ? bladeThumb(ctx, blade, 'sm') : el('div', { class: 'tb-thumb tb-thumb--sm is-missing' }),
                el('span', { text: itemName(ctx, item) }),
              ]);
            }),
          )
        : el('p', { class: 'tb-muted', text: empty });

    const nodes: Array<HTMLElement | null> = [
      screenHeader('Collections', 'Collection progress counts each model once. Entries awaiting assets cannot be acquired yet.'),
      featured ? el('section', { class: 'tb-featured' }, [el('h2', { class: 'tb-label', text: 'Featured collection' }), this.card(featured, true)]) : null,
      el('section', {}, [el('h2', { class: 'tb-label', text: 'All collections' }), el('div', { class: 'tb-collection-grid' }, progress.map((p) => this.card(p, false)))]),
      el('section', {}, [el('h2', { class: 'tb-label', text: `Completed (${completed.length})` }), completed.length ? el('div', { class: 'tb-collection-grid' }, completed.map((p) => this.card(p, false))) : el('p', { class: 'tb-muted', text: 'No completed collections yet.' })]),
      el('section', {}, [el('h2', { class: 'tb-label', text: 'Recently acquired' }), itemStrip(recent, 'No items yet.')]),
      el('section', {}, [el('h2', { class: 'tb-label', text: 'Favorite items' }), itemStrip(favorites, 'Mark items as favorites in the inventory.')]),
      el('p', { class: 'tb-field__hint', text: 'A walk-through 3D exhibition room is planned for a later phase.' }),
    ];
    this.element.replaceChildren(...nodes.filter((n): n is HTMLElement => !!n));
  }

  private card(p: CollectionProgress, large: boolean): HTMLElement {
    const ctx = this.ctx;
    const owned = new Set(p.ownedIds);
    const unavailable = new Set(p.unavailableIds);
    const members = p.members.slice(0, large ? 12 : 6);
    return el('article', { class: `tb-collection${large ? ' tb-collection--large' : ''}${p.complete ? ' is-complete' : ''}` }, [
      el('header', { class: 'tb-collection__head' }, [
        el('div', {}, [el('h3', { class: 'tb-collection__name', text: p.collection.name }), el('p', { class: 'tb-muted', text: p.collection.description })]),
        el('span', { class: 'tb-collection__pct', text: p.complete ? 'COMPLETE' : `${p.ownedIds.length}/${p.members.length}` }),
      ]),
      progressBar(p.ratio, `${p.collection.name} progress`),
      p.collection.requiredVariantIds.length ? el('p', { class: 'tb-field__hint', text: `Requires finish: ${p.collection.requiredVariantIds.map((v) => ctx.registry().variants.get(v)?.displayName ?? v).join(', ')}` }) : null,
      members.length
        ? el(
            'div',
            { class: 'tb-collection__members' },
            members.map((b) =>
              el('button', { class: 'tb-member', attrs: { type: 'button', title: b.displayName, 'data-state': owned.has(b.id) ? 'owned' : unavailable.has(b.id) ? 'unavailable' : 'missing' }, on: { click: () => ctx.openBlade(b.id) } }, [bladeThumb(ctx, b, 'sm', !owned.has(b.id))]),
            ),
          )
        : emptyState('No members yet', 'Assign catalog entries to this collection in the developer catalog manager.'),
      p.unavailableIds.length ? el('p', { class: 'tb-field__hint', text: `${p.unavailableIds.length} member(s) awaiting a licensed asset — completion is not possible until they are available.` }) : null,
      el('p', { class: 'tb-field__hint', text: `Reward: ${p.collection.reward.xp} XP${p.collection.reward.title ? ` · title “${p.collection.reward.title}”` : ''}` }),
    ]);
  }
}
