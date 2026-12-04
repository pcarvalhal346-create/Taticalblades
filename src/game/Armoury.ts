import type { KnifeDefinition } from './mission/knives';
import type { MissionRank } from './mission/rating';
import type { Registry } from './Registry';
import type {
  ArmouryState,
  CosmeticVariantDefinition,
  ItemInstance,
  MissionRecord,
  MissionRecordRank,
  Rarity,
} from './types';

/**
 * Phase M5 — the link between the workshop and Operations. Pure functions
 * over the profile's armoury, the inventory and the mission data:
 *  - which mission knives the player can equip (issued, requisitioned with
 *    credits, or issued through an owned inventory item of a linked category),
 *  - which finishes can be applied in missions (bought, or carried over from
 *    an owned item in that finish),
 *  - mission rewards (idempotent ledger keys) and saved results.
 * Credits are a fictional game currency earned only by playing.
 */

/** Finish prices by rarity (credits). */
export const FINISH_PRICE: Record<Rarity, number> = { standard: 100, uncommon: 200, rare: 350, epic: 600, collector: 1000 };

/** A workshop finish usable on the placeholder mission knife (visual only). */
export interface MissionFinish {
  id: string;
  name: string;
  description: string;
  swatch: string;
  rarity: Rarity;
  price: number;
  color: string | null;
  metalness: number | null;
  roughness: number | null;
}

/**
 * Whole-object workshop finishes (`*` on every material, compatible with any
 * asset) map onto the mission knife; asset-specific ones do not.
 */
export function missionFinishes(variants: readonly CosmeticVariantDefinition[]): MissionFinish[] {
  const out: MissionFinish[] = [];
  for (const v of variants) {
    if (v.availability !== 'available' || !v.compatibleAssetIds.includes('*') || !v.overrides.length) continue;
    if (!v.overrides.every((o) => o.materialMatch === '*')) continue;
    const o = v.overrides[0];
    out.push({
      id: v.id,
      name: v.displayName,
      description: v.description,
      swatch: v.swatch,
      rarity: v.rarity,
      price: FINISH_PRICE[v.rarity],
      color: o.color ?? null,
      metalness: o.metalness ?? null,
      roughness: o.roughness ?? null,
    });
  }
  return out;
}

export function createArmoury(knives: readonly KnifeDefinition[]): ArmouryState {
  const starters = knives.filter((k) => k.price === 0).map((k) => k.id);
  return { credits: 0, ownedKnifeIds: starters, ownedFinishIds: [], knifeFinish: {}, loadout: { knifeId: starters[0] ?? knives[0]?.id ?? '', instanceId: null } };
}

/** Whether an owned inventory item issues this knife type (its catalog category is linked). */
export function itemLinksKnife(registry: Registry, item: ItemInstance, knife: KnifeDefinition): boolean {
  const blade = registry.blade(item.bladeId);
  return !!blade && knife.workshopCategories.includes(blade.category);
}

export function linkedItems(registry: Registry, inventory: readonly ItemInstance[], knife: KnifeDefinition): ItemInstance[] {
  return inventory.filter((i) => itemLinksKnife(registry, i, knife));
}

export interface KnifeOwnership {
  owned: boolean;
  /** Issued free or bought with credits. */
  armoury: boolean;
  /** At least one inventory item of a linked category. */
  collection: boolean;
}

export function knifeOwnership(armoury: ArmouryState, registry: Registry, inventory: readonly ItemInstance[], knife: KnifeDefinition): KnifeOwnership {
  const fromArmoury = knife.price === 0 || armoury.ownedKnifeIds.includes(knife.id);
  const collection = inventory.some((i) => itemLinksKnife(registry, i, knife));
  return { owned: fromArmoury || collection, armoury: fromArmoury, collection };
}

export interface FinishOwnership {
  owned: boolean;
  bought: boolean;
  /** Carried over: the player owns a workshop item in this finish. */
  collection: boolean;
}

export function finishOwnership(armoury: ArmouryState, inventory: readonly ItemInstance[], finish: MissionFinish): FinishOwnership {
  const bought = armoury.ownedFinishIds.includes(finish.id);
  const collection = inventory.some((i) => i.variantId === finish.id);
  return { owned: bought || collection, bought, collection };
}

export interface ResolvedLoadout {
  knife: KnifeDefinition;
  finish: MissionFinish | null;
  /** Inventory item carried into the mission (name + finish), if any. */
  item: ItemInstance | null;
  itemName: string | null;
}

/**
 * The loadout actually used: unknown or no-longer-owned choices fall back to
 * an owned knife; an item's finish wins over the knife's armoury finish.
 */
export function resolveLoadout(
  armoury: ArmouryState,
  registry: Registry,
  inventory: readonly ItemInstance[],
  knives: readonly KnifeDefinition[],
  finishes: readonly MissionFinish[],
): ResolvedLoadout {
  const owns = (k: KnifeDefinition) => knifeOwnership(armoury, registry, inventory, k).owned;
  const chosen = knives.find((k) => k.id === armoury.loadout.knifeId);
  const knife = (chosen && owns(chosen) ? chosen : knives.find(owns)) ?? knives[0];
  const candidate = armoury.loadout.instanceId ? inventory.find((i) => i.instanceId === armoury.loadout.instanceId) : undefined;
  const item = candidate && itemLinksKnife(registry, candidate, knife) ? candidate : null;
  let finish: MissionFinish | null = null;
  if (item) finish = finishes.find((f) => f.id === item.variantId) ?? null;
  else {
    const id = armoury.knifeFinish[knife.id];
    const f = id ? finishes.find((x) => x.id === id) : undefined;
    finish = f && finishOwnership(armoury, inventory, f).owned ? f : null;
  }
  const itemName = item ? item.customName ?? registry.blade(item.bladeId)?.displayName ?? null : null;
  return { knife, finish, item, itemName };
}

// ---------------------------------------------------------------- rewards

export interface RewardValue {
  xp: number;
  credits: number;
}

/** Default first-completion reward when a level does not declare one. */
export const DEFAULT_MISSION_REWARD: RewardValue = { xp: 100, credits: 100 };

export const MISSION_REWARDS = {
  /** First time a mission is finished at this rank or better (cumulative). */
  rank: { shadow: { xp: 75, credits: 100 }, ghost: { xp: 125, credits: 150 } } as Record<'shadow' | 'ghost', RewardValue>,
  /** First extraction with each intel item. */
  intel: { xp: 25, credits: 50 } as RewardValue,
  /** Every completed run (credits only), keyed per run. */
  fieldPay: { professional: 50, shadow: 75, ghost: 100 } as Record<MissionRecordRank, number>,
} as const;

export interface RewardGrant extends RewardValue {
  /** Stable ledger key: the same key is never paid twice. */
  key: string;
  label: string;
}

const RANK_ORDER: Record<MissionRecordRank, number> = { professional: 0, shadow: 1, ghost: 2 };

export function isRecordRank(rank: MissionRank | string): rank is MissionRecordRank {
  return rank in RANK_ORDER;
}

/**
 * Rewards a finished run may pay. Failed runs pay nothing. `runId` is unique
 * per deployment so the field pay is granted once per run.
 */
export function missionRewards(input: {
  missionId: string;
  completed: boolean;
  rank: MissionRank;
  intelIds: readonly string[];
  runId: string;
  completion?: RewardValue;
}): RewardGrant[] {
  if (!input.completed || !isRecordRank(input.rank)) return [];
  const id = input.missionId;
  const first = input.completion ?? DEFAULT_MISSION_REWARD;
  const out: RewardGrant[] = [{ key: `mission:${id}:complete`, label: 'First completion', ...first }];
  const order = RANK_ORDER[input.rank];
  if (order >= RANK_ORDER.shadow) out.push({ key: `mission:${id}:rank:shadow`, label: 'First Shadow rank', ...MISSION_REWARDS.rank.shadow });
  if (order >= RANK_ORDER.ghost) out.push({ key: `mission:${id}:rank:ghost`, label: 'First Ghost rank', ...MISSION_REWARDS.rank.ghost });
  for (const intel of input.intelIds) out.push({ key: `mission:${id}:intel:${intel}`, label: 'Intel extracted', ...MISSION_REWARDS.intel });
  out.push({ key: `mission:${id}:run:${input.runId}`, label: 'Field pay', xp: 0, credits: MISSION_REWARDS.fieldPay[input.rank] });
  return out;
}

// ---------------------------------------------------------------- records

export function emptyMissionRecord(missionId: string): MissionRecord {
  return { missionId, attempts: 0, completions: 0, failures: 0, bestRank: null, bestScore: 0, bestTime: null, intelFound: [], lastPlayedAt: null, lastResult: null };
}

export interface MissionRun {
  missionId: string;
  completed: boolean;
  rank: MissionRank;
  score: number;
  time: number;
  intelIds: readonly string[];
  knifeId: string;
  at: string;
}

export interface RecordUpdate {
  record: MissionRecord;
  firstCompletion: boolean;
  newBestRank: boolean;
  newBestScore: boolean;
  newBestTime: boolean;
}

/** Find (or create) the mission's record in `records` and fold the run into it. */
export function recordMissionRun(records: MissionRecord[], run: MissionRun): RecordUpdate {
  let record = records.find((r) => r.missionId === run.missionId);
  if (!record) {
    record = emptyMissionRecord(run.missionId);
    records.push(record);
  }
  record.lastPlayedAt = run.at;
  const rank = run.completed && isRecordRank(run.rank) ? run.rank : null;
  record.lastResult = { outcome: rank ? 'complete' : 'failed', rank: rank ?? 'compromised', score: rank ? run.score : 0, time: run.time, knifeId: run.knifeId, at: run.at };
  if (!rank) {
    record.failures++;
    return { record, firstCompletion: false, newBestRank: false, newBestScore: false, newBestTime: false };
  }
  const firstCompletion = record.completions === 0;
  record.completions++;
  const newBestRank = record.bestRank === null || RANK_ORDER[rank] > RANK_ORDER[record.bestRank];
  if (newBestRank) record.bestRank = rank;
  const newBestScore = firstCompletion || run.score > record.bestScore;
  if (newBestScore) record.bestScore = Math.max(record.bestScore, run.score);
  const newBestTime = record.bestTime === null || run.time < record.bestTime;
  if (newBestTime) record.bestTime = run.time;
  record.intelFound = [...new Set([...record.intelFound, ...run.intelIds])];
  return { record, firstCompletion, newBestRank, newBestScore, newBestTime };
}
