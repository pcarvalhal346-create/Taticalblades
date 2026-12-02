import type { Registry } from './Registry';
import { RARITY_ORDER, type BladeCategory, type BladeDefinition, type ItemInstance, type PlayerProfile, type Rarity } from './types';

export type CatalogSort = 'name' | 'rarity' | 'acquisition' | 'added';
export type AvailabilityFilter = 'available' | 'catalog-only' | 'unavailable';

export interface CatalogQuery {
  text: string;
  categories: BladeCategory[];
  manufacturers: string[];
  collections: string[];
  availability: AvailabilityFilter[];
  rarities: Rarity[];
  favoritesOnly: boolean;
  recentOnly: boolean;
  ownedOnly: boolean;
  hideUnavailable: boolean;
  sort: CatalogSort;
  descending: boolean;
}

export const EMPTY_QUERY: CatalogQuery = {
  text: '',
  categories: [],
  manufacturers: [],
  collections: [],
  availability: [],
  rarities: [],
  favoritesOnly: false,
  recentOnly: false,
  ownedOnly: false,
  hideUnavailable: false,
  sort: 'name',
  descending: false,
};

export interface QueryContext {
  registry: Registry;
  profile: Pick<PlayerProfile, 'favoriteBladeIds' | 'recent'>;
  inventory: readonly ItemInstance[];
}

/** Effective availability shown in the UI (invalid asset references count as unavailable). */
export function availabilityOf(registry: Registry, blade: BladeDefinition): AvailabilityFilter {
  if (registry.isAvailable(blade)) return 'available';
  return blade.availability === 'catalog-only' ? 'catalog-only' : 'unavailable';
}

/**
 * Pure, combinable catalog filtering and sorting. Text matches name,
 * maker and tags; a term starting with "#" matches tags only.
 */
export function queryCatalog(ctx: QueryContext, query: CatalogQuery): BladeDefinition[] {
  const { registry } = ctx;
  const terms = query.text.toLowerCase().split(/\s+/).filter(Boolean);
  const favorites = new Set(ctx.profile.favoriteBladeIds);
  const recent = new Set(ctx.profile.recent.map((r) => r.bladeId));
  const ownedAt = new Map<string, string>();
  for (const item of ctx.inventory) {
    const prev = ownedAt.get(item.bladeId);
    if (!prev || item.acquiredAt < prev) ownedAt.set(item.bladeId, item.acquiredAt);
  }
  const set = <T>(values: T[]) => (values.length ? new Set(values) : null);
  const categories = set(query.categories);
  const makers = set(query.manufacturers);
  const collections = set(query.collections);
  const availability = set(query.availability);
  const rarities = set(query.rarities);

  const result = registry.listBlades().filter((blade) => {
    const avail = availabilityOf(registry, blade);
    if (query.hideUnavailable && avail !== 'available') return false;
    if (categories && !categories.has(blade.category)) return false;
    if (makers && !makers.has(blade.manufacturerId)) return false;
    if (collections && !blade.collectionIds.some((c) => collections.has(c))) return false;
    if (availability && !availability.has(avail)) return false;
    if (rarities && !rarities.has(blade.rarity)) return false;
    if (query.favoritesOnly && !favorites.has(blade.id)) return false;
    if (query.recentOnly && !recent.has(blade.id)) return false;
    if (query.ownedOnly && !ownedAt.has(blade.id)) return false;
    if (terms.length) {
      const tags = blade.tags.map((t) => t.toLowerCase());
      const haystack = `${blade.displayName} ${registry.manufacturerName(blade)} ${tags.join(' ')}`.toLowerCase();
      for (const term of terms) {
        if (term.startsWith('#')) {
          const tag = term.slice(1);
          if (!tags.some((t) => t.startsWith(tag))) return false;
        } else if (!haystack.includes(term)) return false;
      }
    }
    return true;
  });

  const recentRank = new Map(ctx.profile.recent.map((r, i) => [r.bladeId, i]));
  const byName = (a: BladeDefinition, b: BladeDefinition) => a.displayName.localeCompare(b.displayName, 'en', { numeric: true });
  const compare: Record<CatalogSort, (a: BladeDefinition, b: BladeDefinition) => number> = {
    name: byName,
    rarity: (a, b) => RARITY_ORDER[a.rarity] - RARITY_ORDER[b.rarity] || byName(a, b),
    // Owned first (earliest acquisition first), then not owned by name.
    acquisition: (a, b) => {
      const ao = ownedAt.get(a.id);
      const bo = ownedAt.get(b.id);
      if (ao && bo) return ao.localeCompare(bo) || byName(a, b);
      if (ao) return -1;
      if (bo) return 1;
      return byName(a, b);
    },
    added: (a, b) => a.addedAt.localeCompare(b.addedAt) || byName(a, b),
  };
  const cmp = query.recentOnly && query.sort === 'name' ? (a: BladeDefinition, b: BladeDefinition) => (recentRank.get(a.id)! - recentRank.get(b.id)!) : compare[query.sort];
  result.sort(cmp);
  if (query.descending) result.reverse();
  return result;
}
