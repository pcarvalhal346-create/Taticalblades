import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { SurfaceConditionId } from '../materials/SurfaceCondition';
import type { SaveSystem } from '../state/SaveSystem';
import { createProfile } from '../state/SaveGame';
import { ACHIEVEMENTS, newlyUnlocked } from './Achievements';
import { computeAllCollections, type CollectionProgress } from './Collections';
import { createInstance, InventoryError, isRemovable, sanitizeCustomName } from './Inventory';
import { grantReward, levelForXp, tierForLevel, XP_RULES } from './Progression';
import {
  emptyMissionRecord,
  finishOwnership,
  itemLinksKnife,
  knifeOwnership,
  missionRewards,
  recordMissionRun,
  resolveLoadout,
  type MissionFinish,
  type MissionRun,
  type RecordUpdate,
  type ResolvedLoadout,
  type RewardGrant,
  type RewardValue,
} from './Armoury';
import type { KnifeDefinition } from './mission/knives';
import type { Registry } from './Registry';
import type { ItemInstance, MissionRecord, PlayerProfile, SaveGame } from './types';

/** Mission data the session needs for the armoury (injected: game data, not player state). */
export interface ArmouryCatalog {
  knives: readonly KnifeDefinition[];
  finishes: readonly MissionFinish[];
  /** Name and intel count per mission (records, Full Dossier achievement). */
  missions: ReadonlyArray<{ id: string; name: string; intel: number }>;
}

export class ArmouryError extends Error {}

/** What a finished run changed: the record and the rewards actually paid. */
export interface MissionResultSummary extends RecordUpdate {
  granted: RewardGrant[];
  xp: number;
  credits: number;
}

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
    private readonly armouryCatalog: ArmouryCatalog = { knives: [], finishes: [], missions: [] },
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

  // ---------------------------------------------------------------- armoury (Phase M5)

  get credits(): number {
    return this.state.profile.armoury.credits;
  }

  get knives(): readonly KnifeDefinition[] {
    return this.armouryCatalog.knives;
  }

  missionName(missionId: string): string {
    return this.armouryCatalog.missions.find((m) => m.id === missionId)?.name ?? missionId;
  }

  get finishes(): readonly MissionFinish[] {
    return this.armouryCatalog.finishes;
  }

  loadout(): ResolvedLoadout {
    const { knives, finishes } = this.armouryCatalog;
    return resolveLoadout(this.state.profile.armoury, this.registry, this.state.inventory, knives, finishes);
  }

  knifeOwnership(knife: KnifeDefinition) {
    return knifeOwnership(this.state.profile.armoury, this.registry, this.state.inventory, knife);
  }

  finishOwnership(finish: MissionFinish) {
    return finishOwnership(this.state.profile.armoury, this.state.inventory, finish);
  }

  /** Inventory items that issue this knife type. */
  linkedItems(knife: KnifeDefinition): ItemInstance[] {
    return this.state.inventory.filter((i) => itemLinksKnife(this.registry, i, knife));
  }

  /** Mission knife types an inventory item issues (empty when its category has no link). */
  knivesForItem(item: ItemInstance): KnifeDefinition[] {
    return this.armouryCatalog.knives.filter((k) => itemLinksKnife(this.registry, item, k));
  }

  missionRecord(missionId: string): MissionRecord | undefined {
    return this.state.profile.missions.find((r) => r.missionId === missionId);
  }

  hasReward(key: string): boolean {
    return this.state.profile.rewardLedger.includes(key);
  }

  /** Equip a knife, optionally carrying an inventory item of a linked category. */
  equipKnife(knifeId: string, instanceId: string | null = null): void {
    const knife = this.armouryCatalog.knives.find((k) => k.id === knifeId);
    if (!knife) throw new ArmouryError('Unknown knife.');
    if (!this.knifeOwnership(knife).owned) throw new ArmouryError(`${knife.name} has not been requisitioned yet.`);
    if (instanceId) {
      const item = this.item(instanceId);
      if (!item || !itemLinksKnife(this.registry, item, knife)) throw new ArmouryError('That item does not match this knife type.');
    }
    this.state.profile.armoury.loadout = { knifeId, instanceId };
    this.loadoutChanged();
  }

  /** Choose the finish for a knife in the armoury (null = factory colours). */
  setKnifeFinish(knifeId: string, finishId: string | null): void {
    if (finishId) {
      const finish = this.armouryCatalog.finishes.find((f) => f.id === finishId);
      if (!finish || !this.finishOwnership(finish).owned) throw new ArmouryError('This finish is not unlocked.');
    }
    this.state.profile.armoury.knifeFinish[knifeId] = finishId;
    this.loadoutChanged();
  }

  purchaseKnife(knifeId: string): void {
    const knife = this.armouryCatalog.knives.find((k) => k.id === knifeId);
    if (!knife) throw new ArmouryError('Unknown knife.');
    const a = this.state.profile.armoury;
    if (knife.price === 0 || a.ownedKnifeIds.includes(knifeId)) throw new ArmouryError(`${knife.name} is already in the armoury.`);
    this.spend(knife.price, `knife:${knifeId}`);
    a.ownedKnifeIds.push(knifeId);
    this.bus.emit('ARMOURY_PURCHASED', { kind: 'knife', id: knifeId, cost: knife.price });
    this.changed();
  }

  purchaseFinish(finishId: string): void {
    const finish = this.armouryCatalog.finishes.find((f) => f.id === finishId);
    if (!finish) throw new ArmouryError('Unknown finish.');
    const a = this.state.profile.armoury;
    if (a.ownedFinishIds.includes(finishId)) throw new ArmouryError(`${finish.name} is already unlocked.`);
    this.spend(finish.price, `finish:${finishId}`);
    a.ownedFinishIds.push(finishId);
    this.bus.emit('ARMOURY_PURCHASED', { kind: 'finish', id: finishId, cost: finish.price });
    this.changed();
  }

  /** Developer tools only: add credits without a reward (labelled in the UI). */
  developerGrantCredits(amount: number): void {
    const a = this.state.profile.armoury;
    const delta = Math.max(0, Math.floor(amount));
    if (!delta) return;
    a.credits += delta;
    this.bus.emit('CREDITS_CHANGED', { credits: a.credits, delta, reason: 'developer' });
    this.changed(false);
  }

  /** A deployment started (counts an attempt). */
  recordMissionStart(missionId: string): void {
    const records = this.state.profile.missions;
    let record = records.find((r) => r.missionId === missionId);
    if (!record) {
      record = emptyMissionRecord(missionId);
      records.push(record);
    }
    record.attempts++;
    record.lastPlayedAt = new Date().toISOString();
    this.state.profile.lastPlayedAt = record.lastPlayedAt;
    this.changed(false);
  }

  /**
   * Save a finished run and pay its rewards. Every reward has a ledger key
   * (first completion, rank, intel, per-run field pay), so a repeated call
   * for the same run pays nothing more.
   */
  recordMissionResult(run: Omit<MissionRun, 'at'> & { runId: string; completion?: RewardValue }): MissionResultSummary {
    const at = new Date().toISOString();
    const update = recordMissionRun(this.state.profile.missions, { ...run, at });
    const granted: RewardGrant[] = [];
    let xp = 0;
    let credits = 0;
    for (const reward of missionRewards({ missionId: run.missionId, completed: run.completed, rank: run.rank, intelIds: run.intelIds, runId: run.runId, completion: run.completion })) {
      const r = this.reward(reward.key, reward.xp, reward.credits);
      if (!r) continue;
      granted.push(reward);
      xp += r.xp;
      credits += r.credits;
    }
    if (credits) this.bus.emit('CREDITS_CHANGED', { credits: this.credits, delta: credits, reason: `mission:${run.missionId}` });
    this.bus.emit('MISSION_RECORDED', {
      missionId: run.missionId,
      outcome: run.completed ? 'complete' : 'failed',
      rank: update.record.lastResult?.rank ?? 'compromised',
      score: update.record.lastResult?.score ?? 0,
      newBestScore: update.newBestScore,
      newBestRank: update.newBestRank,
    });
    this.changed();
    return { ...update, granted, xp, credits };
  }

  // ---------------------------------------------------------------- internals

  private spend(cost: number, reason: string): void {
    const a = this.state.profile.armoury;
    if (a.credits < cost) throw new ArmouryError(`Not enough credits (${a.credits} of ${cost}).`);
    a.credits -= cost;
    this.bus.emit('CREDITS_CHANGED', { credits: a.credits, delta: -cost, reason });
  }

  private loadoutChanged(): void {
    const l = this.loadout();
    this.bus.emit('LOADOUT_CHANGED', { knifeId: l.knife?.id ?? '', finishId: l.finish?.id ?? null, instanceId: l.item?.instanceId ?? null });
    this.changed(false);
  }

  private reward(key: string, xp: number, credits = 0): { xp: number; credits: number } | null {
    const result = grantReward(this.state.profile, key, xp, credits);
    if (!result.granted) return null;
    if (result.xp) this.bus.emit('EXPERIENCE_GRANTED', { key, xp: result.xp, total: this.state.profile.xp });
    if (result.levelAfter > result.levelBefore) {
      this.bus.emit('PLAYER_LEVEL_CHANGED', { level: result.levelAfter, previous: result.levelBefore, tier: tierForLevel(result.levelAfter) });
    }
    return { xp: result.xp, credits: result.credits };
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
      const fullDossiers = this.armouryCatalog.missions.filter((m) => m.intel > 0 && (this.missionRecord(m.id)?.intelFound.length ?? 0) >= m.intel).length;
      const unlocked = newlyUnlocked({ profile: p, inventory: this.state.inventory, discoveredAvailable, completedCollections: p.completedCollectionIds.length, fullDossiers });
      if (!unlocked.length) break;
      for (const a of unlocked) {
        p.achievements.push({ id: a.id, unlockedAt: new Date().toISOString() });
        this.reward(`achievement:${a.id}`, a.xp);
        this.bus.emit('ACHIEVEMENT_UNLOCKED', { id: a.id, name: a.name, xp: a.xp });
      }
    }
  }
}
