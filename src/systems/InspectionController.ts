import type { Object3D } from 'three';
import type { Engine } from '../core/Engine';
import type { EventBus } from '../core/EventBus';
import type { AppError, GameEvents } from '../core/GameEvents';
import { AssetLoadError, isAbortError } from '../assets/AssetErrors';
import { LARGE_IMPORT_BYTES, type AssetManager } from '../assets/AssetManager';
import { createDemoSpecimen } from '../assets/DemoSpecimen';
import { applyCosmeticVariant } from '../assets/MaterialVariants';
import { prepareModel, type PreparedModel } from '../assets/ModelPreparer';
import { disposeObject3D } from '../assets/dispose';
import type { CatalogEntry } from '../data/catalogTypes';
import { DEMO_ENTRY_ID, findCatalogEntry } from '../data/catalog';
import { DISPLAY_SIZE, type InspectionScene } from '../scenes/InspectionScene';

interface Displayed {
  entry: CatalogEntry;
  model: PreparedModel;
  /** Cache key when the model belongs to the AssetManager cache. */
  cacheUrl: string | null;
  variantId: string | null;
}

/** Hard cap on any single load, independent of network stall detection. */
const LOAD_WATCHDOG_MS = 120_000;

export function toAppError(error: unknown): AppError {
  if (error instanceof AssetLoadError) {
    const titles: Record<AssetLoadError['kind'], string> = {
      network: 'Network error',
      http: 'Server error',
      'not-found': 'Model not found',
      timeout: 'Download timed out',
      aborted: 'Loading cancelled',
      'invalid-file': 'Unsupported file',
      decode: 'Model could not be decoded',
    };
    return { title: titles[error.kind], message: error.message, detail: error.detail, retryable: error.retryable };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { title: 'Unexpected error', message: 'Something went wrong while preparing the model.', detail: message, retryable: true };
}

/**
 * Glue between UI intents, the asset manager and the inspection scene:
 * selects catalog entries, imports local files, applies variants and
 * guarantees every load ends in "loaded", "failed" or "cancelled".
 */
export class InspectionController {
  private current: Displayed | null = null;
  private abort: AbortController | null = null;
  private token = 0;
  private lastRequest: (() => Promise<void>) | null = null;

  constructor(
    private readonly engine: Engine,
    private readonly scene: InspectionScene,
    private readonly assets: AssetManager,
    private readonly bus: EventBus<GameEvents>,
  ) {}

  get entry(): CatalogEntry | null {
    return this.current?.entry ?? null;
  }

  get variantId(): string | null {
    return this.current?.variantId ?? null;
  }

  get isLoading(): boolean {
    return this.abort !== null;
  }

  /** Show a catalog entry. Placeholder slots are rejected with a message. */
  select(entry: CatalogEntry): Promise<void> {
    if (entry.id === DEMO_ENTRY_ID) return this.showDemo();
    if (entry.assetStatus === 'placeholder' || !entry.modelPath) {
      this.bus.emit('ui:toast', { message: 'This slot has no licensed model yet.', tone: 'warn' });
      return Promise.resolve();
    }
    const url = this.assets.resolve(entry.modelPath);
    const run = () =>
      this.runLoad(entry, entry.displayName, true, async (signal, onProgress) => {
        const gltf = await this.assets.load(url, { signal, onProgress });
        return { root: gltf.scene, cacheUrl: url };
      });
    this.lastRequest = run;
    return run();
  }

  /** Import a GLB chosen by the player. */
  importFile(file: File): Promise<void> {
    if (!/\.(glb|gltf)$/i.test(file.name)) {
      this.fail(null, {
        title: 'Unsupported file',
        message: `"${file.name}" is not a .glb or .gltf file.`,
        retryable: false,
      });
      return Promise.resolve();
    }
    if (file.size > LARGE_IMPORT_BYTES) {
      this.bus.emit('ui:toast', {
        message: `Large file (${(file.size / 1048576).toFixed(1)} MB) — may be slow on mobile devices.`,
        tone: 'warn',
      });
    }
    const entry: CatalogEntry = {
      id: `import-${Date.now().toString(36)}`,
      displayName: file.name.replace(/\.(glb|gltf)$/i, ''),
      manufacturer: 'Unknown',
      category: 'imported',
      description: 'Model imported from this device for this session only. It is not saved and its licence is not verified.',
      modelPath: null,
      thumbnailPath: null,
      cosmeticVariants: [],
      rarity: 'standard',
      assetAuthor: null,
      sourceURL: null,
      license: 'Unverified — check before distributing',
      attribution: null,
      assetStatus: 'user-imported',
      display: { autoOrient: true },
    };
    const run = () =>
      this.runLoad(entry, file.name, true, async (signal, onProgress) => {
        const gltf = await this.assets.loadFile(file, { signal, onProgress });
        return { root: gltf.scene, cacheUrl: null };
      });
    this.lastRequest = run;
    return run();
  }

  showDemo(): Promise<void> {
    const entry = findCatalogEntry(DEMO_ENTRY_ID)!;
    const run = () =>
      this.runLoad(entry, entry.displayName, false, async () => ({ root: createDemoSpecimen(), cacheUrl: null }));
    this.lastRequest = run;
    return run();
  }

  retry(): Promise<void> {
    return this.lastRequest ? this.lastRequest() : this.showDemo();
  }

  cancel(): void {
    if (!this.abort) return;
    this.abort.abort();
  }

  /** Apply a cosmetic variant by id (null = original materials). */
  setVariant(variantId: string | null): void {
    const current = this.current;
    if (!current) return;
    const variant = current.entry.cosmeticVariants.find((v) => v.id === variantId) ?? null;
    const changed = applyCosmeticVariant(current.model.root, variant);
    if (variant && changed === 0) {
      this.bus.emit('ui:toast', { message: 'This variant does not match any material in the model.', tone: 'warn' });
    }
    current.variantId = variant ? variant.id : null;
    this.engine.invalidate();
  }

  dispose(): void {
    this.cancel();
    this.release();
  }

  private async runLoad(
    entry: CatalogEntry,
    label: string,
    cancellable: boolean,
    loader: (
      signal: AbortSignal,
      onProgress: (p: GameEvents['model:progress']) => void,
    ) => Promise<{ root: Object3D; cacheUrl: string | null }>,
  ): Promise<void> {
    this.abort?.abort();
    const token = ++this.token;
    const abort = new AbortController();
    this.abort = abort;
    const watchdog = setTimeout(() => abort.abort(new AssetLoadError('timeout', 'Loading took too long and was stopped.')), LOAD_WATCHDOG_MS);

    this.bus.emit('model:loading', { label, cancellable });
    try {
      const { root, cacheUrl } = await loader(abort.signal, (p) => {
        if (token === this.token) this.bus.emit('model:progress', p);
      });
      if (abort.signal.aborted) {
        if (!cacheUrl) disposeObject3D(root);
        throw abort.signal.reason instanceof AssetLoadError ? abort.signal.reason : new AssetLoadError('aborted', 'Loading was cancelled.');
      }
      if (token !== this.token) {
        if (!cacheUrl) disposeObject3D(root);
        return; // superseded by a newer request
      }

      this.bus.emit('model:progress', { loaded: 1, total: 1, ratio: -1, stage: 'prepare' });
      this.release();
      const model = prepareModel(root, { displaySize: DISPLAY_SIZE, ...entry.display });
      this.current = { entry, model, cacheUrl, variantId: null };
      this.assets.pin(cacheUrl);
      this.scene.show(model);
      this.bus.emit('model:loaded', { entry, stats: model.stats });
    } catch (error) {
      if (token !== this.token) return;
      const reason = abort.signal.reason;
      if (reason instanceof AssetLoadError && reason.kind === 'timeout') {
        this.fail(entry, toAppError(reason));
      } else if (isAbortError(error) || (abort.signal.aborted && !(error instanceof AssetLoadError && error.kind !== 'aborted'))) {
        this.bus.emit('model:cancelled', undefined);
      } else {
        console.error('[Inspection] load failed', error);
        this.fail(entry, toAppError(error));
      }
    } finally {
      clearTimeout(watchdog);
      if (this.abort === abort) this.abort = null;
    }
  }

  private fail(entry: CatalogEntry | null, error: AppError): void {
    this.bus.emit('model:failed', { error, entry });
  }

  /** Remove the displayed model and free it unless the cache owns it. */
  private release(): void {
    const current = this.current;
    if (!current) return;
    applyCosmeticVariant(current.model.root, null);
    this.scene.hide();
    current.model.detach();
    if (!current.cacheUrl) disposeObject3D(current.model.root);
    this.current = null;
    this.assets.pin(null);
    this.bus.emit('model:cleared', undefined);
  }
}
