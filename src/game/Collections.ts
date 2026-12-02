import type { Registry } from './Registry';
import type { BladeDefinition, CollectionDefinition, ItemInstance } from './types';

export interface CollectionProgress {
  collection: CollectionDefinition;
  members: BladeDefinition[];
  ownedIds: string[];
  missingIds: string[];
  /** Members that cannot be owned yet (no asset). */
  unavailableIds: string[];
  /** Owned ÷ members (placeholders count as missing). */
  ratio: number;
  complete: boolean;
}

/**
 * Collection completion rules (see docs/PROGRESSION_SYSTEM.md):
 * - A member counts once it is owned at least once; duplicates never count twice.
 * - If the collection requires a variant, an owned instance must have it.
 * - Catalog-only / unavailable members are never "acquired": a collection
 *   with such members cannot be completed until real assets exist.
 * - Empty collections are never complete.
 */
export function computeCollectionProgress(registry: Registry, collection: CollectionDefinition, inventory: readonly ItemInstance[]): CollectionProgress {
  const members = registry.collectionMembers(collection);
  const owned = new Set<string>();
  for (const item of inventory) {
    const blade = registry.blade(item.bladeId);
    if (!blade || !registry.isCollectible(blade)) continue; // invalid or no longer available references
    if (collection.requiredVariantIds.length && !collection.requiredVariantIds.includes(item.variantId ?? '')) continue;
    owned.add(item.bladeId);
  }
  const ownedIds = members.filter((b) => owned.has(b.id)).map((b) => b.id);
  const unavailableIds = members.filter((b) => !registry.isAvailable(b)).map((b) => b.id);
  const missingIds = members.filter((b) => !owned.has(b.id)).map((b) => b.id);
  return {
    collection,
    members,
    ownedIds,
    missingIds,
    unavailableIds,
    ratio: members.length ? ownedIds.length / members.length : 0,
    complete: members.length > 0 && missingIds.length === 0 && unavailableIds.length === 0,
  };
}

export function computeAllCollections(registry: Registry, inventory: readonly ItemInstance[]): CollectionProgress[] {
  return [...registry.collections.values()].map((c) => computeCollectionProgress(registry, c, inventory));
}
