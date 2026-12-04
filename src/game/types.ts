/**
 * Phase 03 data architecture. Each concept has its own type with stable ids
 * and a schema version, so catalogs and saves can grow to thousands of
 * entries without UI code per model. See docs/DATA_ARCHITECTURE.md.
 *
 * Historical/real-world information is always separated from fictional
 * gameplay attributes and carries an explicit verification status.
 */
import type { AssetPresentation } from '../data/presentation';
import type { MaterialOverride } from '../data/catalogTypes';
import type { SurfaceConditionId } from '../materials/SurfaceCondition';

export const DATA_SCHEMA_VERSION = 1;

export const BLADE_CATEGORIES = [
  'karambit',
  'tracker',
  'tactical-fixed-blade',
  'folding-knife',
  'survival',
  'military-historical',
  'modern-tactical',
  'custom-design',
  'collector-edition',
] as const;
export type BladeCategory = (typeof BLADE_CATEGORIES)[number] | 'demonstration';

export const BLADE_CATEGORY_LABELS: Record<BladeCategory, string> = {
  karambit: 'Karambit',
  tracker: 'Tracker-style',
  'tactical-fixed-blade': 'Tactical Fixed Blade',
  'folding-knife': 'Folding Knife',
  survival: 'Survival',
  'military-historical': 'Military Historical',
  'modern-tactical': 'Modern Tactical',
  'custom-design': 'Custom Design',
  'collector-edition': 'Collector Edition',
  demonstration: 'Demonstration',
};

export type Rarity = 'standard' | 'uncommon' | 'rare' | 'epic' | 'collector';
export const RARITY_ORDER: Record<Rarity, number> = { standard: 0, uncommon: 1, rare: 2, epic: 3, collector: 4 };

/** Verification of real-world statements. Unknown ≠ false: it means not checked. */
export type VerificationStatus = 'verified' | 'unverified' | 'unknown';

export interface SourceReference {
  label: string;
  /** https URL of a real, checked source. Never invented. */
  url: string | null;
  accessedAt: string | null;
}

export interface VerifiedText {
  text: string;
  status: VerificationStatus;
  sources: SourceReference[];
}

/** Proposed catalog group; NOT a partnership or endorsement. */
export interface ManufacturerGroup {
  id: string;
  displayName: string;
  kind: 'proposed-brand-group' | 'historical' | 'fictional' | 'unassigned';
  /** Permission status for using the name/designs in a release. */
  permission: 'not-requested' | 'requested' | 'granted' | 'not-required';
  note: string;
}

export type BladeAvailability = 'available' | 'catalog-only' | 'unavailable';
export type BladeOrigin = 'builtin' | 'manifest' | 'local' | 'synthetic';

export type UnlockRequirement =
  | { kind: 'none' }
  | { kind: 'level'; level: number }
  | { kind: 'collection'; collectionId: string }
  | { kind: 'achievement'; achievementId: string };

/** A digital collectible model (what the player collects). */
export interface BladeDefinition {
  id: string;
  displayName: string;
  manufacturerId: string;
  /** Free-text maker/collection label (local entries); overrides the group name. */
  manufacturerLabel?: string;
  collectionIds: string[];
  category: BladeCategory;
  historicalPeriod: VerifiedText | null;
  countryOfOrigin: VerifiedText | null;
  /** Real-world history / heritage (verified or explicitly unverified). */
  history: VerifiedText | null;
  designHeritage: VerifiedText | null;
  /** Visual characteristics of the *digital model* (not product specs). */
  visualCharacteristics: string;
  /** Fictional in-game flavour text. */
  gameDescription: string;
  assetId: string | null;
  thumbnailPath: string | null;
  variantIds: string[];
  /** Fictional gameplay attributes. */
  rarity: Rarity;
  collectionValue: number;
  unlock: UnlockRequirement;
  availability: BladeAvailability;
  /** False for demonstration objects that may be inspected but not owned. */
  collectible: boolean;
  tags: string[];
  metadataStatus: VerificationStatus;
  sources: SourceReference[];
  addedAt: string;
  origin: BladeOrigin;
}

export type AssetStorage =
  | { kind: 'bundled'; path: string }
  | { kind: 'library'; recordId: string }
  | { kind: 'procedural'; builder: 'demo-specimen' };

export interface AssetStats {
  triangles: number;
  vertices: number;
  meshes: number;
  materials: number;
  textures: number;
  maxTextureSize: number;
}

/** The visual file behind one or more blades, with licensing. */
export interface AssetDefinition {
  id: string;
  bladeIds: string[];
  storage: AssetStorage;
  fileSize: number | null;
  stats: AssetStats | null;
  author: string | null;
  sourceURL: string | null;
  license: string | null;
  attribution: string | null;
  importedAt: string | null;
  /** Developer review of the asset for a commercial release. */
  validation: 'unreviewed' | 'in-review' | 'approved' | 'rejected';
  licenseStatus: VerificationStatus;
  presentation: Partial<AssetPresentation>;
  /** Changes when the asset changes (thumbnail cache key). */
  revision: string;
}

/** Visual-only finish applicable to compatible assets. */
export interface CosmeticVariantDefinition {
  id: string;
  displayName: string;
  description: string;
  /** Asset ids, or ['*'] for any asset. */
  compatibleAssetIds: string[];
  overrides: MaterialOverride[];
  swatch: string;
  thumbnailPath: string | null;
  rarity: Rarity;
  unlock: UnlockRequirement;
  availability: 'available' | 'unavailable';
}

/**
 * members: blades listing the collection in `collectionIds`.
 * all-collectible: every non-synthetic collectible catalog entry, including
 * entries still awaiting an asset (which block completion until available).
 */
export type CollectionRule = { kind: 'members' } | { kind: 'all-collectible' };

export interface CollectionDefinition {
  id: string;
  name: string;
  description: string;
  coverBladeId: string | null;
  rule: CollectionRule;
  /** Required finishes, e.g. Black Edition needs the black variant. */
  requiredVariantIds: string[];
  reward: { xp: number; title: string | null };
}

/** One owned digital collectible. Many instances may share one blade/asset. */
export interface ItemInstance {
  instanceId: string;
  bladeId: string;
  variantId: string | null;
  condition: SurfaceConditionId;
  acquiredAt: string;
  acquisitionSource: 'starter' | 'catalog-claim' | 'import' | 'developer' | 'restored-backup';
  favorite: boolean;
  customName: string | null;
  /** Player-defined shelf / grouping. */
  shelf: string | null;
  inspection: { count: number; totalSeconds: number; lastAt: string | null };
}

export interface UnlockedAchievement {
  id: string;
  unlockedAt: string;
}

export interface PlayerPreferences {
  catalogView: 'grid' | 'list';
  hideUnavailable: boolean;
}

/** Ranks a completed mission can earn (failed runs are never recorded as a best). */
export type MissionRecordRank = 'professional' | 'shadow' | 'ghost';

/** Phase M5: the player's saved results for one mission. */
export interface MissionRecord {
  missionId: string;
  /** Deployments started (the briefing's Deploy). */
  attempts: number;
  completions: number;
  failures: number;
  bestRank: MissionRecordRank | null;
  bestScore: number;
  /** Fastest completed run, seconds. */
  bestTime: number | null;
  /** Intel ids ever extracted with (completed runs only). */
  intelFound: string[];
  lastPlayedAt: string | null;
  lastResult: { outcome: 'complete' | 'failed'; rank: MissionRecordRank | 'compromised'; score: number; time: number; knifeId: string; at: string } | null;
}

/**
 * Phase M5: mission equipment. Credits are a fictional in-game currency
 * earned only by playing (no real money). Knives owned here are mission
 * knife types; an inventory item of a linked catalog category also issues
 * its knife type (see game/Armoury.ts).
 */
export interface ArmouryState {
  credits: number;
  ownedKnifeIds: string[];
  /** Mission finishes bought with credits. */
  ownedFinishIds: string[];
  /** Chosen finish per knife id (null = factory placeholder colours). */
  knifeFinish: Record<string, string | null>;
  /** Equipped knife; instanceId carries an inventory item's name and finish. */
  loadout: { knifeId: string; instanceId: string | null };
}

export interface PlayerProfile {
  displayName: string;
  xp: number;
  createdAt: string;
  lastPlayedAt: string;
  totalInspectionSeconds: number;
  /** Blades inspected at least once (first-inspection rewards). */
  inspectedBladeIds: string[];
  /** Available catalog entries whose details were opened. */
  discoveredBladeIds: string[];
  favoriteBladeIds: string[];
  recent: Array<{ bladeId: string; at: string }>;
  achievements: UnlockedAchievement[];
  completedCollectionIds: string[];
  /** Idempotency keys of every reward ever granted. */
  rewardLedger: string[];
  presentationModesUsed: string[];
  photosCaptured: number;
  onboardingDone: boolean;
  preferences: PlayerPreferences;
  /** Phase M5 (save v3). */
  armoury: ArmouryState;
  /** Phase M5 (save v3): one record per mission played. */
  missions: MissionRecord[];
}

export interface SaveGame {
  schema: 'tactical-blades.save';
  version: number;
  savedAt: string;
  profile: PlayerProfile;
  inventory: ItemInstance[];
}
