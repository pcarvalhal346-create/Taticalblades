import type { SurfaceConditionId } from '../materials/SurfaceCondition';
import type { Registry } from './Registry';
import type { ItemInstance } from './types';

export class InventoryError extends Error {}

let counter = 0;
export function newInstanceId(now = Date.now()): string {
  counter = (counter + 1) % 1_000_000;
  const random = Math.floor(Math.random() * 0xffffff).toString(36);
  return `item-${now.toString(36)}-${counter.toString(36)}-${random}`;
}

/** Create a new owned instance. Multiple instances of one blade are allowed. */
export function createInstance(
  registry: Registry,
  bladeId: string,
  options: { source: ItemInstance['acquisitionSource']; variantId?: string | null; condition?: SurfaceConditionId; now?: Date },
): ItemInstance {
  const blade = registry.blade(bladeId);
  if (!blade) throw new InventoryError(`Unknown catalog entry "${bladeId}".`);
  if (!registry.isCollectible(blade)) throw new InventoryError(`“${blade.displayName}” cannot be owned: it has no available asset or is not a collectible.`);
  const variantId = options.variantId ?? null;
  if (variantId && !registry.variantsFor(blade).some((v) => v.id === variantId && v.availability === 'available')) {
    throw new InventoryError(`Variant "${variantId}" is not available for this model.`);
  }
  return {
    instanceId: newInstanceId(options.now?.getTime()),
    bladeId,
    variantId,
    condition: options.condition ?? 'factory-new',
    acquiredAt: (options.now ?? new Date()).toISOString(),
    acquisitionSource: options.source,
    favorite: false,
    customName: null,
    shelf: null,
    inspection: { count: 0, totalSeconds: 0, lastAt: null },
  };
}

/** Removal is allowed only for player-imported or developer-granted items. */
export function isRemovable(registry: Registry, item: ItemInstance): boolean {
  const blade = registry.blade(item.bladeId);
  return item.acquisitionSource === 'import' || item.acquisitionSource === 'developer' || !blade || blade.origin === 'local';
}

export function countByBlade(inventory: readonly ItemInstance[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of inventory) out.set(item.bladeId, (out.get(item.bladeId) ?? 0) + 1);
  return out;
}

export function sanitizeCustomName(name: string): string | null {
  const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, 60);
  return trimmed || null;
}
