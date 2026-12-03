import type { CatalogEntry } from '../data/catalogTypes';
import type { QualityLevel } from '../rendering/QualityManager';
import type { ModelStats } from '../assets/ModelPreparer';
import type { AssetReport } from '../assets/AssetAnalyzer';
import type { AssetPresentation } from '../data/presentation';

/** Where the displayed model came from. */
export type ModelSource = 'demo' | 'catalog' | 'library' | 'import';

export interface LoadProgress {
  /** Bytes received so far. */
  loaded: number;
  /** Total bytes, or 0 when the server did not send a length. */
  total: number;
  /** 0..1, or -1 when indeterminate. */
  ratio: number;
  stage: 'download' | 'parse' | 'prepare';
}

export interface AppError {
  title: string;
  message: string;
  detail?: string;
  /** Whether repeating the same action may succeed (e.g. network failure). */
  retryable: boolean;
}

/** All events that cross system boundaries. */
export interface GameEvents {
  'quality:changed': { level: QualityLevel };
  'model:loading': { label: string; cancellable: boolean };
  'model:progress': LoadProgress;
  'model:loaded': { entry: CatalogEntry; stats: ModelStats; report: AssetReport | null; source: ModelSource; libraryId: string | null };
  'model:cleared': undefined;
  'model:failed': { error: AppError; entry: CatalogEntry | null };
  'model:cancelled': undefined;
  'camera:autorotate': { enabled: boolean };
  'renderer:contextlost': undefined;
  'renderer:contextrestored': undefined;
  'settings:changed': undefined;
  'materials:changed': undefined;
  'presentation:changed': { presentation: AssetPresentation };
  'library:changed': undefined;
  'photo:captured': { fileName: string; method: 'download' | 'share' };

  // ---- Phase 03 game systems
  MODEL_IMPORTED: { assetId: string; bladeId: string };
  MODEL_VALIDATED: { assetId: string; errors: number; warnings: number };
  MODEL_INSPECTED: { bladeId: string; first: boolean };
  ITEM_ACQUIRED: { instanceId: string; bladeId: string };
  ITEM_REMOVED: { instanceId: string; bladeId: string };
  FAVORITE_CHANGED: { target: 'item' | 'blade'; id: string; favorite: boolean };
  COLLECTION_COMPLETED: { collectionId: string; name: string };
  EXPERIENCE_GRANTED: { key: string; xp: number; total: number };
  PLAYER_LEVEL_CHANGED: { level: number; previous: number; tier: string };
  ACHIEVEMENT_UNLOCKED: { id: string; name: string; xp: number };
  COSMETIC_VARIANT_CHANGED: { instanceId: string; variantId: string | null };
  THUMBNAIL_GENERATED: { key: string; assetId: string };
  SAVE_COMPLETED: { savedAt: string; items: number };
  SAVE_FAILED: { message: string };
  GAME_STATE_CHANGED: undefined;
  REGISTRY_CHANGED: undefined;
  'ui:toast': { message: string; tone?: 'info' | 'warn' | 'error' };

  // ---- Operations (missions, Phases M1–M3)
  MISSION_STARTED: { missionId: string; knifeId: string };
  MISSION_ENDED: { missionId: string; outcome: 'complete' | 'failed' | 'abandoned'; rank: string | null; time: number };
  MISSION_PHASE_CHANGED: { missionId: string; phase: 'normal' | 'caution' | 'alert' };
  /** Phase M4: a piece of intel was collected (stable id per level). */
  MISSION_INTEL_FOUND: { missionId: string; intelId: string };
  /** Phase M5: a finished run was saved to the mission record. */
  MISSION_RECORDED: { missionId: string; outcome: 'complete' | 'failed'; rank: string; score: number; newBestScore: boolean; newBestRank: boolean };
  /** Phase M5: fictional credits changed (rewards or purchases). */
  CREDITS_CHANGED: { credits: number; delta: number; reason: string };
  ARMOURY_PURCHASED: { kind: 'knife' | 'finish'; id: string; cost: number };
  LOADOUT_CHANGED: { knifeId: string; finishId: string | null; instanceId: string | null };
  TAKEDOWN_PERFORMED: { missionId: string; npcId: string; kind: 'eliminate' | 'neutralize' | 'disarm'; knifeId: string; moveId: string; target: boolean };
}
