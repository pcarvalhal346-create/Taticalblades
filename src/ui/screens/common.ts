import type { EventBus } from '../../core/EventBus';
import type { GameEvents } from '../../core/GameEvents';
import { availabilityOf } from '../../game/CatalogQuery';
import type { GameSession } from '../../game/GameSession';
import type { Registry } from '../../game/Registry';
import { BLADE_CATEGORY_LABELS, type BladeDefinition, type ItemInstance, type Rarity } from '../../game/types';
import type { SettingsStore } from '../../state/SettingsStore';
import type { ThumbnailService } from '../../systems/ThumbnailService';
import type { Modal } from '../Modal';
import type { NavSection } from '../AppShell';
import { el } from '../dom';
import { ICONS } from '../icons';

/** Everything a screen may use. Screens never reach into the 3D engine directly. */
export interface ScreenContext {
  session: GameSession;
  registry: () => Registry;
  thumbnails: ThumbnailService;
  bus: EventBus<GameEvents>;
  modal: Modal;
  settings: SettingsStore;
  toast: (message: string, tone?: 'info' | 'warn' | 'error') => void;
  navigate: (section: NavSection) => void;
  /** Open a model in the inspection scene (optionally as an owned item). */
  inspect: (bladeId: string, instanceId?: string | null) => void;
  /** Open the catalog entry detail / encyclopedia. */
  openBlade: (bladeId: string) => void;
  openItem: (instanceId: string) => void;
  openImport: () => void;
  isDeveloper: () => boolean;
}

export interface Screen {
  readonly element: HTMLElement;
  /** Re-render from current state (called on show and on relevant events). */
  render(): void;
}

export const RARITY_LABEL: Record<Rarity, string> = { standard: 'Standard', uncommon: 'Uncommon', rare: 'Rare', epic: 'Epic', collector: 'Collector' };

export function rarityChip(rarity: Rarity): HTMLElement {
  return el('span', { class: 'tb-rarity', attrs: { 'data-rarity': rarity }, text: RARITY_LABEL[rarity].toUpperCase() });
}

export function availabilityChip(ctx: ScreenContext, blade: BladeDefinition): HTMLElement {
  const a = availabilityOf(ctx.registry(), blade);
  const label = blade.origin === 'synthetic' ? 'TEST DATA' : a === 'available' ? (blade.collectible ? 'AVAILABLE' : 'DEMO') : a === 'catalog-only' ? 'AWAITING ASSET' : 'UNAVAILABLE';
  return el('span', { class: 'tb-chip', attrs: { 'data-availability': a, 'data-origin': blade.origin }, text: label });
}

let observer: IntersectionObserver | null = null;
const pendingThumbs = new WeakMap<Element, () => void>();

/** Lazy thumbnail: rendered only when scrolled into view, cached afterwards. */
export function bladeThumb(ctx: ScreenContext, blade: BladeDefinition, size: 'sm' | 'md' | 'lg' = 'md', silhouette = false): HTMLElement {
  const box = el('div', { class: `tb-thumb tb-thumb--${size}${silhouette ? ' is-missing' : ''}` });
  const fallback = () => box.replaceChildren(el('span', { class: 'tb-thumb__icon', html: blade.category === 'demonstration' ? ICONS.cube : ICONS.blade }));
  const registry = ctx.registry();
  const asset = registry.asset(blade.assetId);
  if (blade.thumbnailPath) {
    box.append(el('img', { attrs: { src: `${import.meta.env.BASE_URL}${blade.thumbnailPath}`, alt: '', loading: 'lazy', decoding: 'async' } }));
    return box;
  }
  if (!asset || !registry.isAvailable(blade)) {
    fallback();
    return box;
  }
  const cached = ctx.thumbnails.cached(asset);
  if (cached) {
    box.append(el('img', { attrs: { src: cached, alt: '', decoding: 'async' } }));
    return box;
  }
  fallback();
  box.classList.add('is-loading');
  const load = () =>
    void ctx.thumbnails.get(asset).then((url) => {
      box.classList.remove('is-loading');
      if (url) box.replaceChildren(el('img', { attrs: { src: url, alt: '', decoding: 'async' } }));
    });
  if (typeof IntersectionObserver === 'undefined') {
    load();
    return box;
  }
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer!.unobserve(entry.target);
        pendingThumbs.get(entry.target)?.();
        pendingThumbs.delete(entry.target);
      }
    },
    { rootMargin: '200px' },
  );
  pendingThumbs.set(box, load);
  observer.observe(box);
  return box;
}

export function progressBar(ratio: number, label?: string): HTMLElement {
  const pct = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
  return el('div', { class: 'tb-progress', attrs: { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct, 'aria-label': label ?? 'Progress' } }, [
    el('span', { class: 'tb-progress__fill', attrs: { style: `width:${pct}%` } }),
  ]);
}

export function emptyState(title: string, text: string, action?: { label: string; onClick: () => void }): HTMLElement {
  return el('div', { class: 'tb-empty' }, [
    el('strong', { text: title }),
    el('p', { text }),
    action ? el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: action.label, on: { click: action.onClick } }) : null,
  ]);
}

export function screenHeader(title: string, subtitle: string, actions: HTMLElement[] = []): HTMLElement {
  return el('header', { class: 'tb-screen__header' }, [
    el('div', {}, [el('h1', { class: 'tb-screen__title', text: title }), el('p', { class: 'tb-muted', text: subtitle })]),
    actions.length ? el('div', { class: 'tb-actions' }, actions) : null,
  ]);
}

export function categoryLabel(blade: BladeDefinition): string {
  return BLADE_CATEGORY_LABELS[blade.category];
}

export function itemName(ctx: ScreenContext, item: ItemInstance): string {
  return item.customName ?? ctx.registry().blade(item.bladeId)?.displayName ?? 'Missing catalog entry';
}

/**
 * Renders a long list in chunks as the user scrolls (lazy rendering), so a
 * catalog with thousands of entries does not create thousands of nodes at once.
 */
export function chunkedList<T>(container: HTMLElement, items: readonly T[], renderItem: (item: T) => HTMLElement, chunk = 48): void {
  container.replaceChildren();
  let index = 0;
  const sentinel = el('div', { class: 'tb-sentinel', attrs: { 'aria-hidden': 'true' } });
  const more = () => {
    const end = Math.min(index + chunk, items.length);
    const frag = document.createDocumentFragment();
    for (; index < end; index++) frag.append(renderItem(items[index]));
    container.append(frag);
    if (index < items.length) container.append(sentinel);
    else sentinel.remove();
  };
  more();
  if (index < items.length && typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        sentinel.remove();
        more();
        if (index >= items.length) io.disconnect();
      }
    }, { rootMargin: '400px' });
    io.observe(sentinel);
  }
}

export function relativeTime(isoDate: string | null): string {
  if (!isoDate) return '—';
  const diff = Date.now() - Date.parse(isoDate);
  const min = Math.round(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(isoDate).toLocaleDateString();
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
