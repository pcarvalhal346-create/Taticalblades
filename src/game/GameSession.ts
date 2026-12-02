import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { SurfaceConditionId } from '../materials/SurfaceCondition';
import type { SaveSystem } from '../state/SaveSystem';
import { createProfile } from '../state/SaveGame';
import { ACHIEVEMENTS, newlyUnlocked } from './Achievements';
import { computeAllCollections, type CollectionProgress } from './Collections';
import { createInstance, InventoryError, isRemovable, sanitizeCustomName } from './Inventory';
import { grantReward, levelForXp, tierForLevel, XP_RULES } from './Progression';
import type { Registry } from './Registry';
import type { ItemInstance, PlayerProfile, SaveGame } from './types';

const RECENT_LIMIT = 20;

/**
 * Single owner of player state (profile + inventory). Every mutation:
 * updates state synchronously (duplicate-safe), re-evaluates collections and
 * achievements, emits typed events and schedules an autosave.
 */
export class GameSession {
  private state: SaveGame;
  private collectionsCache: CollectionProgress[] | null = null;

  constructor(
    private registry: Registry,
    initial: SaveGame,
    private readonly bus: EventBus<GameEvents>,
    private readonly saves: SaveSystem,
  ) {
    this.state = initial;
  }

  get profile(): Readonly<PlayerProfile> {
    return this.state.profile;
  }

  get inventory(): readonly ItemInstance[] {
    return this.state.inventory;
  }

  get catalog(): Registry {
    return this.registry;
  }

  get level(): number {
    return levelForXp(this.state.profile.xp);
  }

  snapshot(): SaveGame {
    return { ...this.state, savedAt: new Date().toISOString(), profile: structuredClone(this.state.profile), inventory: structuredClone(this.state.inventory) as ItemInstance[] };
  }

  setRegistry(registry: Registry): void {
    this.registry = registry;
    this.changed(false);
    this.bus.emit('REGISTRY_CHANGED', undefined);
  }

  collections(): CollectionProgress[] {
    this.collectionsCache ??= computeAllCollections(this.registry, this.state.inventory);
    return this.collectionsCache;
  }

  item(instanceId: string): ItemInstance | undefined {
    return this.state.inventory.find((i) => i.instanceId === instanceId);
  }

  itemsForBlade(bladeId: string): ItemInstance[] {
    return this.state.inventory.filter((i) => i.bladeId === bladeId);
  }

  // ---------------------------------------------------------------- actions

  /** Called when a model finished loading in the inspection scene. */
  recordInspection(bladeId: string, instanceId: string | null = null): void {
    const p = this.state.profile;
    const blade = this.registry.blade(bladeId);
    if (!blade || !this.registry.isAvailable(blade)) return;
    const first = !p.inspectedBladeIds.includes(bladeId);
    if (first) p.inspectedBladeIds.push(bladeId);
    p.recent = [{ bladeId, at: new Date().toISOString() }, ...p.recent.filter((r) => r.bladeId !== bladeId)].slice(0, RECENT_LIMIT);
    if (instanceId) {
      const item = this.item(instanceId);
      if (item) {
        item.inspection.count++;
        item.inspection.lastAt = new Date().toISOString();
      }
    }
    this.reward(`inspect:${bladeId}`, XP_RULES.firstInspection);
    this.bus.emit('MODEL_INSPECTED', { bladeId, first });
    this.changed();
  }

  /** Opening the details of an available entry counts as discovering it. */
  recordDiscovery(bladeId: string): void {
    const blade = this.registry.blade(bladeId);
    if (!blade || blade.origin === 'synthetic' || !this.registry.isAvailable(blade)) return;
    const p = this.state.profile;
    if (p.discoveredBladeIds.includes(bladeId)) return;
    p.discoveredBladeIds.push(bladeId);
    this.reward(`discover:${bladeId}`, XP_RULES.discovery);
    this.changed();
  }

  addInspectionTime(seconds: number, instanceId: string | null): void {
    if (!(seconds > 0)) return;
    this.state.profile.totalInspectionSeconds += seconds;
    if (instanceId) {
      const item = this.item(instanceId);
      if (item) item.inspection.totalSeconds += seconds;
    }
    this.saves.schedule(() => this.snapshot());
  }

  acquire(bladeId: string, source: ItemInstance['acquisitionSource'], variantId: string | null = null): ItemInstance {
    const item = createInstance(this.registry, bladeId, { source, variantId });
    this.state.inventory.push(item);
    this.bus.emit('ITEM_ACQUIRED', { instanceId: item.instanceId, bladeId });
    this.changed();
    return item;
  }

  removeItem(instanceId: string): void {
    const item = this.item(instanceId);
    if (!item) return;
    if (!isRemovable(this.registry, item)) throw new InventoryError('This item cannot be removed.');
    this.state.inventory = this.state.inventory.filter((i) => i.instanceId !== instanceId);
    this.bus.emit('ITEM_REMOVED', { instanceId, bladeId: item.bladeId });
    this.changed();
  }

  isRemovable(instanceId: string): boolean {
    const item = this.item(instanceId);
    return !!item && isRemovable(this.registry, item);
  }

  setItemFavorite(instanceId: string, favorite: boolean): void {
    const item = this.item(instanceId);
    if (!item || item.favorite === favorite) return;
    item.favorite = favorite;
    this.bus.emit('FAVORITE_CHANGED', { target: 'item', id: instanceId, favorite });
    this.changed();
  }

  toggleBladeFavorite(bladeId: string): boolean {
    const list = this.state.profile.favoriteBladeIds;
    const favorite = !list.includes(bladeId);
    this.state.profile.favoriteBladeIds = favorite ? [...list, bladeId] : list.filter((id) => id !== bladeId);
    this.bus.emit('FAVORITE_CHANGED', { target: 'blade', id: bladeId, favorite });
    this.changed();
    return favorite;
  }

  renameItem(instanceId: string, name: string): void {
    const item = this.item(instanceId);
    if (!item) return;
    item.customName = sanitizeCustomName(name);
    this.changed(false);
  }

  setItemShelf(instanceId: string, shelf: string): void {
    const item = this.item(instanceId);
    if (!item) return;
    item.shelf = sanitizeCustomName(shelf);
    this.changed(false);
  }

  setItemVariant(instanceId: string, variantId: string | null): void {
    const item = this.item(instanceId);
    if (!item) return;
    const blade = this.registry.blade(item.bladeId);
    if (variantId && (!blade || !this.registry.variantsFor(blade).some((v) => v.id === variantId && v.availability === 'available'))) {
      throw new InventoryError('This finish is not available for the model.');
    }
    item.variantId = variantId;
    this.bus.emit('COSMETIC_VARIANT_CHANGED', { instanceId, variantId });
    this.changed();
  }

  setItemCondition(instanceId: string, condition: SurfaceConditionId): void {
    const item = this.item(instanceId);
    if (!item) return;
    item.condition = condition;
    this.changed(false);
  }

  recordPresentationMode(mode: string): void {
    const used = this.state.profile.presentationModesUsed;
    if (used.includes(mode)) return;
    used.push(mode);
    this.changed();
  }

  recordPhoto(): void {
    this.state.profile.photosCaptured++;
    this.changed();
  }

  /** A GLB saved through the import workflow with metadata. */
  recordImport(assetId: string, bladeId: string): void {
    this.reward(`import:${assetId}`, XP_RULES.validImport);
    this.bus.emit('MODEL_IMPORTED', { assetId, bladeId });
    this.changed();
  }

  setDisplayName(name: string): void {
    this.state.profile.displayName = sanitizeCustomName(name)?.slice(0, 40) ?? 'Collector';
    this.changed(false);
  }

  setPreferences(patch: Partial<PlayerProfile['preferences']>): void {
    this.state.profile.preferences = { ...this.state.profile.preferences, ...patch };
    this.changed(false);
  }

  completeOnboarding(): void {
    this.state.profile.onboardingDone = true;
    this.changed(false);
  }

  /** Replace all player data (backup restore). */
  replace(save: SaveGame): void {
    this.state = save;
    this.changed(false);
    void this.saves.write(this.snapshot());
  }

  async resetProgress(): Promise<void> {
    await this.saves.clear();
    const profile = createProfile();
    profile.onboardingDone = true;
    this.state = { schema: 'tactical-blades.save', version: this.state.version, savedAt: new Date().toISOString(), profile, inventory: [] };
    this.changed(false);
    await this.saves.write(this.snapshot());
  }

  saveNow(): Promise<void> {
    return this.saves.write(this.snapshot());
  }

  // ---------------------------------------------------------------- internals

  private reward(key: string, xp: number): void {
    const result = grantReward(this.state.profile, key, xp);
    if (!result.granted) return;
    this.bus.emit('EXPERIENCE_GRANTED', { key, xp, total: this.state.profile.xp });
    if (result.levelAfter > result.levelBefore) {
      this.bus.emit('PLAYER_LEVEL_CHANGED', { level: result.levelAfter, previous: result.levelBefore, tier: tierForLevel(result.levelAfter) });
    }
  }

  /** Re-evaluate derived progress, emit events, autosave. */
  private changed(evaluate = true): void {
    this.collectionsCache = null;
    if (evaluate) this.evaluate();
    this.bus.emit('GAME_STATE_CHANGED', undefined);
    this.saves.schedule(() => this.snapshot());
  }

  private evaluate(): void {
    const p = this.state.profile;
    // Collections → once per collection, guarded by the ledger.
    for (const progress of this.collections()) {
      if (!progress.complete || p.completedCollectionIds.includes(progress.collection.id)) continue;
      p.completedCollectionIds.push(progress.collection.id);
      this.reward(`collection:${progress.collection.id}`, progress.collection.reward.xp);
      this.bus.emit('COLLECTION_COMPLETED', { collectionId: progress.collection.id, name: progress.collection.name });
    }
    // Achievements may unlock other achievements' conditions: loop until stable.
    for (let guard = 0; guard < ACHIEVEMENTS.length; guard++) {
      const discoveredAvailable = p.discoveredBladeIds.filter((id) => {
        const b = this.registry.blade(id);
        return !!b && this.registry.isAvailable(b) && b.origin !== 'synthetic';
      }).length;
      const unlocked = newlyUnlocked({ profile: p, inventory: this.state.inventory, discoveredAvailable, completedCollections: p.completedCollectionIds.length });
      if (!unlocked.length) break;
      for (const a of unlocked) {
        p.achievements.push({ id: a.id, unlockedAt: new Date().toISOString() });
        this.reward(`achievement:${a.id}`, a.xp);
        this.bus.emit('ACHIEVEMENT_UNLOCKED', { id: a.id, name: a.name, xp: a.xp });
      }
    }
  }
}
