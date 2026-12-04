import { SURFACE_CONDITIONS, type SurfaceConditionId } from '../materials/SurfaceCondition';
import type { ArmouryState, ItemInstance, MissionRecord, MissionRecordRank, PlayerProfile, SaveGame } from '../game/types';
import { createArmoury } from '../game/Armoury';
import { KNIVES } from '../data/knives';

/** Current save-game schema version. Bump + add a migration for any shape change. */
export const SAVE_VERSION = 3;
export const BACKUP_SCHEMA = 'tactical-blades.backup';
export const BACKUP_VERSION = 1;

export function createProfile(now = new Date(), displayName = 'Collector'): PlayerProfile {
  const iso = now.toISOString();
  return {
    displayName,
    xp: 0,
    createdAt: iso,
    lastPlayedAt: iso,
    totalInspectionSeconds: 0,
    inspectedBladeIds: [],
    discoveredBladeIds: [],
    favoriteBladeIds: [],
    recent: [],
    achievements: [],
    completedCollectionIds: [],
    rewardLedger: [],
    presentationModesUsed: [],
    photosCaptured: 0,
    onboardingDone: false,
    preferences: { catalogView: 'grid', hideUnavailable: false },
    armoury: createArmoury(KNIVES),
    missions: [],
  };
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, fallback: string, max = 200) => (typeof v === 'string' ? v.slice(0, max) : fallback);
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);
const strList = (v: unknown, max = 10_000) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))].slice(0, max) : []);
const iso = (v: unknown, fallback: string) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : fallback);
const CONDITIONS = new Set<string>(SURFACE_CONDITIONS.map((c) => c.id));
const SOURCES = new Set(['starter', 'catalog-claim', 'import', 'developer', 'restored-backup']);
const ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const idList = (v: unknown, max = 200) => strList(v, max).filter((id) => ID_RE.test(id));
const RANKS = new Set<string>(['professional', 'shadow', 'ghost']);
const recordRank = (v: unknown): MissionRecordRank | null => (typeof v === 'string' && RANKS.has(v) ? (v as MissionRecordRank) : null);

/** Phase M5 armoury: unknown shapes fall back to a fresh armoury; starter knives are always owned. */
export function sanitizeArmoury(raw: unknown): ArmouryState {
  const base = createArmoury(KNIVES);
  if (!isObj(raw)) return base;
  const finishes: Record<string, string | null> = {};
  if (isObj(raw.knifeFinish)) {
    for (const [k, v] of Object.entries(raw.knifeFinish).slice(0, 200)) {
      if (ID_RE.test(k)) finishes[k] = typeof v === 'string' && ID_RE.test(v) ? v : null;
    }
  }
  const loadout = isObj(raw.loadout) ? raw.loadout : {};
  return {
    credits: Math.floor(Math.min(num(raw.credits), 10_000_000)),
    ownedKnifeIds: [...new Set([...base.ownedKnifeIds, ...idList(raw.ownedKnifeIds)])],
    ownedFinishIds: idList(raw.ownedFinishIds),
    knifeFinish: finishes,
    loadout: {
      knifeId: typeof loadout.knifeId === 'string' && ID_RE.test(loadout.knifeId) ? loadout.knifeId : base.loadout.knifeId,
      instanceId: typeof loadout.instanceId === 'string' ? loadout.instanceId.slice(0, 80) : null,
    },
  };
}

/** Phase M5 mission records; invalid entries are dropped, duplicates keep the first. */
export function sanitizeMissionRecords(raw: unknown, fallbackDate: string): MissionRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: MissionRecord[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, 500)) {
    if (!isObj(r) || typeof r.missionId !== 'string' || !ID_RE.test(r.missionId) || seen.has(r.missionId)) continue;
    seen.add(r.missionId);
    const last = isObj(r.lastResult) ? r.lastResult : null;
    const lastRank = last ? recordRank(last.rank) : null;
    const lastOutcome = last?.outcome === 'complete' && lastRank ? 'complete' : 'failed';
    out.push({
      missionId: r.missionId,
      attempts: Math.floor(num(r.attempts)),
      completions: Math.floor(num(r.completions)),
      failures: Math.floor(num(r.failures)),
      bestRank: recordRank(r.bestRank),
      bestScore: Math.floor(num(r.bestScore)),
      bestTime: typeof r.bestTime === 'number' && Number.isFinite(r.bestTime) && r.bestTime >= 0 ? r.bestTime : null,
      intelFound: idList(r.intelFound),
      lastPlayedAt: typeof r.lastPlayedAt === 'string' && !Number.isNaN(Date.parse(r.lastPlayedAt)) ? r.lastPlayedAt : null,
      lastResult: last
        ? {
            outcome: lastOutcome,
            rank: lastOutcome === 'complete' && lastRank ? lastRank : 'compromised',
            score: Math.floor(num(last.score)),
            time: num(last.time),
            knifeId: str(last.knifeId, '', 80),
            at: iso(last.at, fallbackDate),
          }
        : null,
    });
  }
  return out;
}

export class SaveValidationError extends Error {}

/** Validates/repairs a profile field by field. Throws only if it is not an object. */
export function sanitizeProfile(raw: unknown, now = new Date()): PlayerProfile {
  if (!isObj(raw)) throw new SaveValidationError('Profile is missing or not an object.');
  const base = createProfile(now);
  const prefs = isObj(raw.preferences) ? raw.preferences : {};
  return {
    displayName: str(raw.displayName, base.displayName, 40).trim() || base.displayName,
    xp: Math.floor(num(raw.xp)),
    createdAt: iso(raw.createdAt, base.createdAt),
    lastPlayedAt: iso(raw.lastPlayedAt, base.lastPlayedAt),
    totalInspectionSeconds: num(raw.totalInspectionSeconds),
    inspectedBladeIds: strList(raw.inspectedBladeIds),
    discoveredBladeIds: strList(raw.discoveredBladeIds),
    favoriteBladeIds: strList(raw.favoriteBladeIds),
    recent: Array.isArray(raw.recent)
      ? raw.recent.filter((r): r is { bladeId: string; at: string } => isObj(r) && typeof r.bladeId === 'string').map((r) => ({ bladeId: r.bladeId, at: iso(r.at, base.createdAt) })).slice(0, 30)
      : [],
    achievements: Array.isArray(raw.achievements)
      ? raw.achievements.filter((a): a is { id: string; unlockedAt: string } => isObj(a) && typeof a.id === 'string').map((a) => ({ id: a.id, unlockedAt: iso(a.unlockedAt, base.createdAt) }))
      : [],
    completedCollectionIds: strList(raw.completedCollectionIds),
    rewardLedger: strList(raw.rewardLedger, 100_000),
    presentationModesUsed: strList(raw.presentationModesUsed, 10),
    photosCaptured: Math.floor(num(raw.photosCaptured)),
    onboardingDone: raw.onboardingDone === true,
    preferences: {
      catalogView: prefs.catalogView === 'list' ? 'list' : 'grid',
      hideUnavailable: prefs.hideUnavailable === true,
    },
    armoury: sanitizeArmoury(raw.armoury),
    missions: sanitizeMissionRecords(raw.missions, base.createdAt),
  };
}

/** Returns a valid instance or null (invalid items are dropped, never guessed). */
export function sanitizeItem(raw: unknown, fallbackDate: string): ItemInstance | null {
  if (!isObj(raw) || typeof raw.instanceId !== 'string' || typeof raw.bladeId !== 'string') return null;
  const insp = isObj(raw.inspection) ? raw.inspection : {};
  return {
    instanceId: raw.instanceId.slice(0, 80),
    bladeId: raw.bladeId.slice(0, 120),
    variantId: typeof raw.variantId === 'string' ? raw.variantId : null,
    condition: (CONDITIONS.has(raw.condition as string) ? raw.condition : 'factory-new') as SurfaceConditionId,
    acquiredAt: iso(raw.acquiredAt, fallbackDate),
    acquisitionSource: (SOURCES.has(raw.acquisitionSource as string) ? raw.acquisitionSource : 'restored-backup') as ItemInstance['acquisitionSource'],
    favorite: raw.favorite === true,
    customName: typeof raw.customName === 'string' ? raw.customName.slice(0, 60) || null : null,
    shelf: typeof raw.shelf === 'string' ? raw.shelf.slice(0, 40) || null : null,
    inspection: { count: Math.floor(num(insp.count)), totalSeconds: num(insp.totalSeconds), lastAt: typeof insp.lastAt === 'string' ? insp.lastAt : null },
  };
}

/**
 * Ordered save migrations: MIGRATIONS[v] upgrades version v → v+1.
 * v1 (early Phase 03 builds) lacked the reward ledger; rebuilding it from
 * past first-inspections prevents those rewards from being granted again.
 */
export const SAVE_MIGRATIONS: Record<number, (save: Raw) => Raw> = {
  1: (save) => {
    const profile = isObj(save.profile) ? { ...save.profile } : {};
    const inspected = strList(profile.inspectedBladeIds);
    const ledger = new Set(strList(profile.rewardLedger));
    for (const id of inspected) ledger.add(`inspect:${id}`);
    profile.rewardLedger = [...ledger];
    profile.presentationModesUsed ??= [];
    profile.photosCaptured ??= 0;
    return { ...save, profile, version: 2 };
  },
  /** Phase M5: add the armoury (starter knives, no credits) and empty mission records. */
  2: (save) => {
    const profile = isObj(save.profile) ? { ...save.profile } : {};
    profile.armoury ??= createArmoury(KNIVES);
    profile.missions ??= [];
    return { ...save, profile, version: 3 };
  },
};

export function migrateSave(raw: unknown): Raw {
  if (!isObj(raw)) throw new SaveValidationError('Save data is not an object.');
  let save: Raw = { ...raw };
  let version = typeof save.version === 'number' ? save.version : 1;
  if (version > SAVE_VERSION) throw new SaveValidationError(`Save version ${version} is newer than this game (${SAVE_VERSION}). Update the game first.`);
  while (version < SAVE_VERSION) {
    const step = SAVE_MIGRATIONS[version];
    if (!step) throw new SaveValidationError(`No migration from save version ${version}.`);
    save = step(save);
    version = save.version as number;
  }
  return save;
}

/** Full validation pipeline used for stored saves and imported backups. */
export function parseSave(raw: unknown, now = new Date()): SaveGame {
  const save = migrateSave(raw);
  const profile = sanitizeProfile(save.profile, now);
  const seen = new Set<string>();
  const inventory: ItemInstance[] = [];
  if (save.inventory !== undefined && !Array.isArray(save.inventory)) throw new SaveValidationError('Inventory is not a list.');
  for (const item of (save.inventory as unknown[] | undefined) ?? []) {
    const clean = sanitizeItem(item, profile.createdAt);
    if (clean && !seen.has(clean.instanceId)) {
      seen.add(clean.instanceId);
      inventory.push(clean);
    }
  }
  return { schema: 'tactical-blades.save', version: SAVE_VERSION, savedAt: iso(save.savedAt, now.toISOString()), profile, inventory };
}

// ---------------------------------------------------------------- backups

export interface BackupFile {
  schema: typeof BACKUP_SCHEMA;
  version: typeof BACKUP_VERSION;
  createdAt: string;
  appVersion: string;
  /** Explicit: player data only. Imported GLB files are NOT included. */
  includesAssetFiles: false;
  save: SaveGame;
  settings: unknown;
  /** Developer catalog entries stored in this browser (metadata only). */
  catalogLocal: unknown[];
  /** Imported GLBs referenced by this save, to re-import after restore. */
  assetIndex: Array<{ recordId: string; fileName: string; displayName: string; byteLength: number }>;
}

export function createBackup(input: Omit<BackupFile, 'schema' | 'version' | 'includesAssetFiles' | 'createdAt'>, now = new Date()): BackupFile {
  return { schema: BACKUP_SCHEMA, version: BACKUP_VERSION, createdAt: now.toISOString(), includesAssetFiles: false, ...input };
}

export interface ParsedBackup {
  backup: BackupFile;
  save: SaveGame;
  warnings: string[];
}

/** Validates an untrusted backup file. Throws SaveValidationError with a readable message. */
export function parseBackup(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SaveValidationError('The file is not valid JSON.');
  }
  if (!isObj(raw) || raw.schema !== BACKUP_SCHEMA) throw new SaveValidationError('This is not a Tactical Blades backup file.');
  if (raw.version !== BACKUP_VERSION) throw new SaveValidationError(`Unsupported backup version ${String(raw.version)}.`);
  const save = parseSave(raw.save);
  const warnings: string[] = [];
  const rawItems = isObj(raw.save) && Array.isArray(raw.save.inventory) ? raw.save.inventory.length : 0;
  if (rawItems !== save.inventory.length) warnings.push(`${rawItems - save.inventory.length} invalid inventory item(s) were skipped.`);
  const assetIndex = Array.isArray(raw.assetIndex) ? (raw.assetIndex.filter(isObj) as BackupFile['assetIndex']) : [];
  if (assetIndex.length) warnings.push(`${assetIndex.length} imported GLB file(s) are referenced but not included; re-import them to restore their models.`);
  return {
    backup: {
      schema: BACKUP_SCHEMA,
      version: BACKUP_VERSION,
      createdAt: iso(raw.createdAt, new Date(0).toISOString()),
      appVersion: str(raw.appVersion, 'unknown', 40),
      includesAssetFiles: false,
      save,
      settings: raw.settings ?? null,
      catalogLocal: Array.isArray(raw.catalogLocal) ? raw.catalogLocal : [],
      assetIndex,
    },
    save,
    warnings,
  };
}
