import { SURFACE_CONDITIONS, findCondition, type SurfaceConditionId } from '../../materials/SurfaceCondition';
import { InventoryError } from '../../game/Inventory';
import { BLADE_CATEGORY_LABELS, type BladeDefinition, type ItemInstance, type VerifiedText } from '../../game/types';
import { el, section } from '../dom';
import { ICONS } from '../icons';
import { availabilityChip, bladeThumb, formatDuration, itemName, rarityChip, relativeTime, type ScreenContext } from './common';

const STATUS_TEXT = { verified: 'Verified', unverified: 'Unverified', unknown: 'Unknown' } as const;

function verifiedRow(label: string, value: VerifiedText | null): HTMLElement[] {
  if (!value || !value.text.trim()) {
    return [el('dt', { text: label }), el('dd', {}, [el('span', { class: 'tb-verify', attrs: { 'data-status': 'unknown' }, text: 'UNKNOWN' }), ' Not documented.'])];
  }
  return [
    el('dt', { text: label }),
    el('dd', {}, [el('span', { class: 'tb-verify', attrs: { 'data-status': value.status }, text: STATUS_TEXT[value.status].toUpperCase() }), ' ', value.text]),
  ];
}

/** Catalog entry detail + encyclopedia (verified facts kept apart from fiction). */
export function openBladeDetail(ctx: ScreenContext, bladeId: string): void {
  const registry = ctx.registry();
  const blade = registry.blade(bladeId);
  if (!blade) {
    ctx.toast('This catalog entry no longer exists.', 'warn');
    return;
  }
  ctx.session.recordDiscovery(blade.id);
  const render = () => ctx.modal.open({ title: 'Catalog entry', content: bladeDetailContent(ctx, blade, render) });
  render();
}

function bladeDetailContent(ctx: ScreenContext, blade: BladeDefinition, rerender: () => void): HTMLElement {
  const registry = ctx.registry();
  const available = registry.isAvailable(blade);
  const collectible = registry.isCollectible(blade);
  const asset = registry.asset(blade.assetId);
  const owned = ctx.session.itemsForBlade(blade.id);
  const favorite = ctx.session.profile.favoriteBladeIds.includes(blade.id);
  const variants = registry.variantsFor(blade).filter((v) => v.availability === 'available');
  let chosenVariant: string | null = null;

  const actions: HTMLElement[] = [];
  if (available) {
    actions.push(el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Inspect', on: { click: () => (ctx.modal.close(), ctx.inspect(blade.id, null)) } }));
  }
  if (collectible) {
    const variantSelect = el(
      'select',
      { class: 'tb-input tb-input--compact', attrs: { 'aria-label': 'Finish for the new item' }, on: { change: (e) => (chosenVariant = (e.target as HTMLSelectElement).value || null) } },
      [el('option', { attrs: { value: '' }, text: 'Original finish' }), ...variants.map((v) => el('option', { attrs: { value: v.id }, text: v.displayName }))],
    );
    actions.push(
      el('div', { class: 'tb-acquire' }, [
        variantSelect,
        el('button', {
          class: 'tb-btn tb-btn--secondary',
          attrs: { type: 'button' },
          text: owned.length ? 'Add another copy' : 'Add to inventory',
          on: {
            click: () => {
              try {
                ctx.session.acquire(blade.id, 'catalog-claim', chosenVariant);
                ctx.toast(`Added “${blade.displayName}” to your inventory.`);
                rerender();
              } catch (error) {
                ctx.toast(error instanceof InventoryError ? error.message : 'Could not add the item.', 'error');
              }
            },
          },
        }),
      ]),
    );
  }
  const favButton = el('button', {
    class: 'tb-btn tb-btn--secondary',
    attrs: { type: 'button', 'aria-pressed': String(favorite) },
    html: favorite ? ICONS.starFilled : ICONS.star,
    on: { click: () => (ctx.session.toggleBladeFavorite(blade.id), rerender()) },
  });
  favButton.append(el('span', { text: favorite ? 'Favorite' : 'Add favorite' }));
  actions.push(favButton);

  const notices: HTMLElement[] = [];
  if (!available) notices.push(el('p', { class: 'tb-notice tb-notice--muted', text: blade.origin === 'synthetic' ? 'Synthetic test entry generated for performance testing. Not real content.' : 'No licensed 3D asset is available for this entry yet. It cannot be inspected or owned.' }));
  if (available && !blade.collectible) notices.push(el('p', { class: 'tb-notice', text: 'Demonstration object: inspectable, but not a collectible item.' }));
  const group = registry.manufacturers.get(blade.manufacturerId);
  if (group?.kind === 'proposed-brand-group') notices.push(el('p', { class: 'tb-notice tb-notice--muted', text: group.note }));

  const collections = blade.collectionIds.map((id) => registry.collections.get(id)?.name).filter(Boolean).join(', ');

  return el('div', { class: 'tb-detail' }, [
    el('div', { class: 'tb-detail__hero' }, [
      bladeThumb(ctx, blade, 'lg', !available),
      el('div', { class: 'tb-detail__head' }, [
        el('span', { class: 'tb-label', text: BLADE_CATEGORY_LABELS[blade.category] }),
        el('h2', { class: 'tb-detail__title', text: blade.displayName }),
        el('span', { class: 'tb-muted', text: registry.manufacturerName(blade) }),
        el('span', { class: 'tb-card__chips' }, [availabilityChip(ctx, blade), rarityChip(blade.rarity), owned.length ? el('span', { class: 'tb-chip', attrs: { 'data-owned': 'true' }, text: `OWNED ×${owned.length}` }) : null]),
      ]),
    ]),
    ...notices,
    el('div', { class: 'tb-actions' }, actions),
    section('Game description (fictional)', [
      el('p', { class: 'tb-info__desc', text: blade.gameDescription || '—' }),
      el('dl', { class: 'tb-kv' }, [
        el('dt', { text: 'Fictional rarity' }),
        el('dd', { text: blade.rarity }),
        el('dt', { text: 'Fictional collection value' }),
        el('dd', { text: blade.collectionValue ? `${blade.collectionValue.toLocaleString('en-US')} cr` : '—' }),
        el('dt', { text: 'Collections' }),
        el('dd', { text: collections || '—' }),
        el('dt', { text: 'Tags' }),
        el('dd', { text: blade.tags.join(', ') || '—' }),
      ]),
    ]),
    section('Encyclopedia', [
      el('p', { class: 'tb-field__hint', text: 'Real-world information is shown only with its verification status. Unknown means not documented — nothing is invented.' }),
      el('dl', { class: 'tb-kv tb-kv--stack' }, [
        ...verifiedRow('Historical period', blade.historicalPeriod),
        ...verifiedRow('Country of origin', blade.countryOfOrigin),
        ...verifiedRow('History', blade.history),
        ...verifiedRow('Design heritage', blade.designHeritage),
        el('dt', { text: 'Visual characteristics (digital model)' }),
        el('dd', { text: blade.visualCharacteristics || '—' }),
      ]),
      blade.sources.length
        ? el('ul', { class: 'tb-sources' }, blade.sources.map((s) => el('li', {}, [s.url ? el('a', { attrs: { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, text: s.label }) : s.label, s.accessedAt ? ` (accessed ${s.accessedAt})` : ''])))
        : el('p', { class: 'tb-muted', text: 'No source references.' }),
    ]),
    section('Asset & attribution', [
      el('dl', { class: 'tb-kv' }, [
        el('dt', { text: 'Asset' }),
        el('dd', { text: asset ? asset.id : 'None' }),
        el('dt', { text: 'Author' }),
        el('dd', { text: asset?.author ?? 'Unknown' }),
        el('dt', { text: 'Licence' }),
        el('dd', { text: asset?.license ?? 'Unknown' }),
        el('dt', { text: 'Licence status' }),
        el('dd', { text: asset ? asset.licenseStatus : '—' }),
        el('dt', { text: 'Source' }),
        el('dd', {}, [asset?.sourceURL ? el('a', { attrs: { href: asset.sourceURL, target: '_blank', rel: 'noopener noreferrer' }, text: asset.sourceURL }) : 'Unknown']),
        el('dt', { text: 'Attribution' }),
        el('dd', { text: asset?.attribution ?? '—' }),
      ]),
    ]),
    owned.length
      ? section(`Your items (${owned.length})`, [
          el('ul', { class: 'tb-linklist' }, owned.map((item) => el('li', {}, [el('button', { class: 'tb-btn tb-btn--link', attrs: { type: 'button' }, text: `${itemName(ctx, item)} · acquired ${relativeTime(item.acquiredAt)}`, on: { click: () => ctx.openItem(item.instanceId) } })]))),
        ])
      : null,
  ].filter((n): n is HTMLElement => !!n));
}

/** Inventory item detail: rename, favorite, shelf, finish, condition, history, removal. */
export function openItemDetail(ctx: ScreenContext, instanceId: string): void {
  const render = () => {
    const item = ctx.session.item(instanceId);
    if (!item) return ctx.modal.close();
    const registry = ctx.registry();
    const blade = registry.blade(item.bladeId);
    const variants = blade ? registry.variantsFor(blade).filter((v) => v.availability === 'available') : [];
    const nameInput = el('input', { class: 'tb-input', attrs: { 'aria-label': 'Custom name', maxlength: 60, placeholder: blade?.displayName ?? '' } });
    nameInput.value = item.customName ?? '';
    nameInput.addEventListener('change', () => ctx.session.renameItem(item.instanceId, nameInput.value));
    const shelves = [...new Set(ctx.session.inventory.map((i) => i.shelf).filter((s): s is string => !!s))];
    const shelfInput = el('input', { class: 'tb-input', attrs: { 'aria-label': 'Shelf', list: 'tb-shelves', placeholder: 'e.g. Display case A', maxlength: 40 } });
    shelfInput.value = item.shelf ?? '';
    shelfInput.addEventListener('change', () => ctx.session.setItemShelf(item.instanceId, shelfInput.value));
    const removable = ctx.session.isRemovable(item.instanceId);

    ctx.modal.open({
      title: 'Inventory item',
      content: el('div', { class: 'tb-detail' }, [
        el('div', { class: 'tb-detail__hero' }, [
          blade ? bladeThumb(ctx, blade, 'lg') : el('div', { class: 'tb-thumb tb-thumb--lg is-missing' }),
          el('div', { class: 'tb-detail__head' }, [
            el('h2', { class: 'tb-detail__title', text: itemName(ctx, item) }),
            el('span', { class: 'tb-muted', text: blade ? `${blade.displayName} · ${registry.manufacturerName(blade)}` : 'Catalog entry missing — the model cannot be shown.' }),
            el('span', { class: 'tb-mono tb-muted', text: item.instanceId }),
          ]),
        ]),
        el('div', { class: 'tb-actions' }, [
          blade && registry.isAvailable(blade)
            ? el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Inspect', on: { click: () => (ctx.modal.close(), ctx.inspect(item.bladeId, item.instanceId)) } })
            : null,
          el('button', {
            class: 'tb-btn tb-btn--secondary',
            attrs: { type: 'button', 'aria-pressed': String(item.favorite) },
            html: item.favorite ? ICONS.starFilled : ICONS.star,
            on: { click: () => (ctx.session.setItemFavorite(item.instanceId, !item.favorite), render()) },
          }),
          blade ? el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Catalog entry', on: { click: () => ctx.openBlade(blade.id) } }) : null,
        ].filter((n): n is HTMLButtonElement => !!n)),
        section('Organise', [
          el('div', { class: 'tb-field' }, [el('label', { class: 'tb-field__label', text: 'Custom name' }), nameInput]),
          el('div', { class: 'tb-field' }, [el('label', { class: 'tb-field__label', text: 'Shelf' }), shelfInput, el('datalist', { attrs: { id: 'tb-shelves' } }, shelves.map((s) => el('option', { attrs: { value: s } })))]),
          el('div', { class: 'tb-field' }, [
            el('label', { class: 'tb-field__label', text: 'Cosmetic finish (visual only)' }),
            el(
              'select',
              {
                class: 'tb-input',
                attrs: { 'aria-label': 'Cosmetic finish' },
                on: {
                  change: (e) => {
                    try {
                      ctx.session.setItemVariant(item.instanceId, (e.target as HTMLSelectElement).value || null);
                    } catch (error) {
                      ctx.toast(error instanceof Error ? error.message : String(error), 'error');
                    }
                  },
                },
              },
              [el('option', { attrs: { value: '' }, text: 'Original finish' }), ...variants.map((v) => el('option', { attrs: { value: v.id, selected: v.id === item.variantId }, text: v.displayName }))],
            ),
          ]),
          el('div', { class: 'tb-field' }, [
            el('label', { class: 'tb-field__label', text: 'Surface condition (visual only)' }),
            el(
              'select',
              { class: 'tb-input', attrs: { 'aria-label': 'Surface condition' }, on: { change: (e) => ctx.session.setItemCondition(item.instanceId, (e.target as HTMLSelectElement).value as SurfaceConditionId) } },
              SURFACE_CONDITIONS.map((c) => el('option', { attrs: { value: c.id, selected: c.id === item.condition }, text: c.label })),
            ),
          ]),
        ]),
        operationsSection(ctx, item),
        section('History', [
          el('dl', { class: 'tb-kv' }, [
            el('dt', { text: 'Acquired' }),
            el('dd', { text: new Date(item.acquiredAt).toLocaleString() }),
            el('dt', { text: 'Source (fictional)' }),
            el('dd', { text: item.acquisitionSource }),
            el('dt', { text: 'Inspections' }),
            el('dd', { text: String(item.inspection.count) }),
            el('dt', { text: 'Time inspected' }),
            el('dd', { text: formatDuration(item.inspection.totalSeconds) }),
            el('dt', { text: 'Last inspected' }),
            el('dd', { text: relativeTime(item.inspection.lastAt) }),
            el('dt', { text: 'Condition' }),
            el('dd', { text: findCondition(item.condition).label }),
          ]),
        ]),
        removable
          ? section('Remove', [
              el('p', { class: 'tb-muted', text: 'Removes this item from your inventory. The catalog entry and its 3D asset are not affected.' }),
              el('button', {
                class: 'tb-btn tb-btn--danger',
                attrs: { type: 'button' },
                text: 'Remove item…',
                on: {
                  click: () =>
                    ctx.modal.open({
                      title: 'Remove item?',
                      tone: 'error',
                      content: el('p', { text: `“${itemName(ctx, item)}” will be removed from your inventory. This cannot be undone.` }),
                      actions: [
                        { label: 'Remove', primary: true, onClick: () => (ctx.session.removeItem(item.instanceId), ctx.modal.close(), ctx.toast('Item removed.')) },
                        { label: 'Keep item', onClick: render },
                      ],
                    }),
                },
              }),
            ])
          : el('p', { class: 'tb-field__hint', text: 'Collection items are protected and cannot be removed. Only items from imported or developer assets can be removed.' }),
      ]),
    });
  };
  render();
}

/** Phase M5: the mission knife type an item issues, and a shortcut to carry it. */
function operationsSection(ctx: ScreenContext, item: ItemInstance): HTMLElement {
  const knives = ctx.session.knivesForItem(item);
  if (!knives.length) {
    return section('Operations', [el('p', { class: 'tb-muted', text: 'This item’s category has no mission knife type yet, so it cannot be carried into missions.' })]);
  }
  const loadout = ctx.session.loadout();
  const carried = loadout.item?.instanceId === item.instanceId;
  return section('Operations', [
    el('p', { class: 'tb-muted', text: `Issues the ${knives.map((k) => k.name).join(' / ')} in missions. Its name and finish come with it; the mission uses the placeholder knife model.` }),
    el('div', { class: 'tb-actions' }, [
      carried
        ? el('span', { class: 'tb-label', text: 'Carried into missions' })
        : el('button', {
            class: 'tb-btn tb-btn--secondary',
            attrs: { type: 'button', 'data-carry': item.instanceId },
            text: 'Carry into missions',
            on: {
              click: () => {
                ctx.session.equipKnife(knives[0].id, item.instanceId);
                ctx.toast(`${itemName(ctx, item)} equipped for Operations.`);
                ctx.modal.close();
                ctx.navigate('missions');
              },
            },
          }),
    ]),
  ]);
}
