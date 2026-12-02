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
  'ui:toast': { message: string; tone?: 'info' | 'warn' | 'error' };
}
