import type { Material, Object3D } from 'three';
import type { Engine } from '../core/Engine';
import type { EventBus } from '../core/EventBus';
import type { AppError, GameEvents, ModelSource } from '../core/GameEvents';
import { AssetLoadError, isAbortError } from '../assets/AssetErrors';
import { LARGE_IMPORT_BYTES, type AssetManager, type LoadedAsset } from '../assets/AssetManager';
import type { AssetReport } from '../assets/AssetAnalyzer';
import { createDemoSpecimen } from '../assets/DemoSpecimen';
import { prepareModel, type PreparedModel } from '../assets/ModelPreparer';
import { disposeObject3D } from '../assets/dispose';
import type { CatalogEntry } from '../data/catalogTypes';
import { DEMO_ENTRY_ID, findCatalogEntry } from '../data/catalog';
import { DEFAULT_PRESENTATION, sanitizePresentation, type AssetPresentation } from '../data/presentation';
import { MaterialManager } from '../materials/MaterialManager';
import type { TextureLibrary } from '../materials/TextureLibrary';
import {
  createWearTexture,
  createWearUniforms,
  findCondition,
  installWear,
  isPristine,
  setConditionUniforms,
  type SurfaceConditionId,
} from '../materials/SurfaceCondition';
import type { AssetLibrary, StoredAssetRecord } from '../state/AssetLibrary';
import { DISPLAY_SIZE, type InspectionScene } from '../scenes/InspectionScene';
import { libraryCacheKey } from './ThumbnailService';

export interface DisplayedModel {
  entry: CatalogEntry;
  model: PreparedModel;
  /** Cache key when the AssetManager owns the model, else null (we own it). */
  cacheKey: string | null;
  report: AssetReport | null;
  presentation: AssetPresentation;
  source: ModelSource;
  libraryId: string | null;
  variantId: string | null;
  condition: SurfaceConditionId;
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

interface LoadResult {
  root: Object3D;
  cacheKey: string | null;
  report: AssetReport | null;
  /** Source file of a local import (kept so it can be saved to the library). */
  file?: File;
}

/**
 * Glue between UI intents, assets, materials and the inspection scene.
 * Guarantees every load ends in "loaded", "failed" or "cancelled", keeps
 * materials non-destructive (clones) and frees GPU resources on switch.
 */
export class InspectionController {
  readonly materials: MaterialManager;
  private current: DisplayedModel | null = null;
  private abort: AbortController | null = null;
  private token = 0;
  private lastRequest: (() => Promise<void>) | null = null;
  private readonly wearUniforms = createWearUniforms();
  private wearEnabled = false;
  /** File of the most recent local import (for saving to the library). */
  private pendingFile: File | null = null;

  constructor(
    private readonly engine: Engine,
    private readonly scene: InspectionScene,
    private readonly assets: AssetManager,
    private readonly bus: EventBus<GameEvents>,
    textures: TextureLibrary,
    private readonly library: AssetLibrary | null,
  ) {
    this.materials = new MaterialManager(textures);
    this.materials.setMaterialHook((m) => this.onMaterialCreated(m));
  }

  get displayed(): Readonly<DisplayedModel> | null {
    return this.current;
  }

  get entry(): CatalogEntry | null {
    return this.current?.entry ?? null;
  }

  get variantId(): string | null {
    return this.current?.variantId ?? null;
  }

  get isLoading(): boolean {
    return this.abort !== null;
  }

  get importedFile(): File | null {
    return this.current?.source === 'import' ? this.pendingFile : null;
  }

  select(entry: CatalogEntry): Promise<void> {
    if (entry.id === DEMO_ENTRY_ID) return this.showDemo();
    if (entry.assetStatus === 'placeholder' || !entry.modelPath) {
      this.bus.emit('ui:toast', { message: 'This slot has no licensed model yet.', tone: 'warn' });
      return Promise.resolve();
    }
    const url = this.assets.resolve(entry.modelPath);
    return this.request(() =>
      this.runLoad(entry, 'catalog', null, entry.displayName, true, async (signal, onProgress) => {
        const asset = await this.assets.load(url, { signal, onProgress });
        return this.fromAsset(asset, url);
      }),
    );
  }

  /** Show an asset saved in the local library. */
  showLibraryAsset(record: StoredAssetRecord): Promise<void> {
    if (!this.library) return Promise.resolve();
    const library = this.library;
    const key = libraryCacheKey(record.id, String(record.updatedAt));
    const entry = { ...record.entry, presentation: record.presentation };
    return this.request(() =>
      this.runLoad(entry, 'library', record.id, entry.displayName, true, async (signal, onProgress) => {
        const blob = await library.getFile(record.id);
        const asset = await this.assets.loadBlob(key, blob, record.fileName, { signal, onProgress });
        return this.fromAsset(asset, key);
      }),
    );
  }

  /** Import a GLB chosen by the player (session only until saved to the library). */
  importFile(file: File): Promise<void> {
    if (!/\.(glb|gltf)$/i.test(file.name)) {
      this.fail(null, { title: 'Unsupported file', message: `"${file.name}" is not a .glb or .gltf file.`, retryable: false });
      return Promise.resolve();
    }
    if (file.size > LARGE_IMPORT_BYTES) {
      this.bus.emit('ui:toast', { message: `Large file (${(file.size / 1048576).toFixed(1)} MB) — may be slow on mobile devices.`, tone: 'warn' });
    }
    const entry: CatalogEntry = {
      id: `import-${Date.now().toString(36)}`,
      displayName: file.name.replace(/\.(glb|gltf)$/i, ''),
      manufacturer: 'Unknown',
      category: 'imported',
      description: 'Model imported from this device. Not saved until added to the library; licence not verified.',
      modelPath: null,
      thumbnailPath: null,
      cosmeticVariants: [],
      rarity: 'standard',
      assetAuthor: null,
      sourceURL: null,
      license: null,
      attribution: null,
      assetStatus: 'user-imported',
      presentation: { autoOrient: true },
    };
    return this.request(() =>
      this.runLoad(entry, 'import', null, file.name, true, async (signal, onProgress) => {
        const asset = await this.assets.loadFile(file, { signal, onProgress });
        return { root: asset.gltf.scene, cacheKey: null, report: asset.report, file };
      }),
    );
  }

  showDemo(): Promise<void> {
    const entry = findCatalogEntry(DEMO_ENTRY_ID)!;
    return this.request(() => this.runLoad(entry, 'demo', null, entry.displayName, false, async () => ({ root: createDemoSpecimen(), cacheKey: null, report: null })));
  }

  retry(): Promise<void> {
    return this.lastRequest ? this.lastRequest() : this.showDemo();
  }

  cancel(): void {
    this.abort?.abort();
  }

  /** Change in-game presentation (non-destructive) and re-place the model. */
  updatePresentation(patch: Partial<AssetPresentation>, reframe = true): void {
    const current = this.current;
    if (!current) return;
    const presentation = sanitizePresentation({ ...current.presentation, ...patch });
    const geometryChanged =
      presentation.autoOrient !== current.presentation.autoOrient ||
      presentation.centerMode !== current.presentation.centerMode ||
      presentation.scale !== current.presentation.scale ||
      presentation.rotationDeg.some((v, i) => v !== current.presentation.rotationDeg[i]);
    current.presentation = presentation;
    if (geometryChanged) {
      this.scene.hide();
      current.model.detach();
      current.model = this.prepare(current.model.root, presentation);
      this.scene.show(current.model, { defaultView: presentation.defaultView, framingMargin: presentation.framingMargin, animateCamera: true });
    } else {
      this.scene.show(current.model, { defaultView: presentation.defaultView, framingMargin: presentation.framingMargin, animateCamera: reframe });
    }
    this.bus.emit('presentation:changed', { presentation });
  }

  setVariant(variantId: string | null): void {
    const current = this.current;
    if (!current) return;
    const variant = current.entry.cosmeticVariants.find((v) => v.id === variantId) ?? null;
    const changed = this.materials.applyVariant(variant);
    if (variant && changed === 0) {
      this.bus.emit('ui:toast', { message: 'This variant does not match any material in the model.', tone: 'warn' });
    }
    current.variantId = variant ? variant.id : null;
    this.materialsChanged();
  }

  /** Visual-only surface condition (reversible). */
  setCondition(id: SurfaceConditionId): void {
    const condition = findCondition(id);
    if (!isPristine(condition.params) && !this.wearEnabled) {
      this.wearEnabled = true;
      this.wearUniforms.uTbWearMap.value ??= createWearTexture(256);
      this.materials.forEachCurrent((m) => installWear(m, this.wearUniforms));
    }
    setConditionUniforms(this.wearUniforms, condition.params);
    if (this.current) this.current.condition = condition.id;
    this.engine.invalidate();
  }

  /** Notify UI + redraw after any material change. */
  materialsChanged(): void {
    this.bus.emit('materials:changed', undefined);
    this.engine.invalidate();
  }

  dispose(): void {
    this.cancel();
    this.release();
    this.wearUniforms.uTbWearMap.value?.dispose();
  }

  private onMaterialCreated(material: Material): void {
    if (this.wearEnabled) installWear(material, this.wearUniforms);
  }

  private fromAsset(asset: LoadedAsset, cacheKey: string): LoadResult {
    return { root: asset.gltf.scene, cacheKey, report: asset.report };
  }

  private request(run: () => Promise<void>): Promise<void> {
    this.lastRequest = run;
    return run();
  }

  private prepare(root: Object3D, presentation: AssetPresentation): PreparedModel {
    return prepareModel(root, {
      displaySize: DISPLAY_SIZE * presentation.scale,
      autoOrient: presentation.autoOrient,
      rotationDeg: presentation.rotationDeg,
      centerMode: presentation.centerMode,
    });
  }

  private async runLoad(
    entry: CatalogEntry,
    source: ModelSource,
    libraryId: string | null,
    label: string,
    cancellable: boolean,
    loader: (signal: AbortSignal, onProgress: (p: GameEvents['model:progress']) => void) => Promise<LoadResult>,
  ): Promise<void> {
    this.abort?.abort();
    const token = ++this.token;
    const abort = new AbortController();
    this.abort = abort;
    const watchdog = setTimeout(() => abort.abort(new AssetLoadError('timeout', 'Loading took too long and was stopped.')), LOAD_WATCHDOG_MS);

    this.bus.emit('model:loading', { label, cancellable });
    try {
      const { root, cacheKey, report, file } = await loader(abort.signal, (p) => {
        if (token === this.token) this.bus.emit('model:progress', p);
      });
      if (abort.signal.aborted) {
        if (!cacheKey) disposeObject3D(root);
        throw abort.signal.reason instanceof AssetLoadError ? abort.signal.reason : new AssetLoadError('aborted', 'Loading was cancelled.');
      }
      if (token !== this.token) {
        if (!cacheKey) disposeObject3D(root);
        return; // superseded by a newer request
      }

      this.bus.emit('model:progress', { loaded: 1, total: 1, ratio: -1, stage: 'prepare' });
      this.release();
      this.pendingFile = file ?? null;
      const presentation = sanitizePresentation({ ...DEFAULT_PRESENTATION, ...entry.presentation });
      const model = this.prepare(root, presentation);
      this.materials.attach(root);
      this.current = { entry, model, cacheKey, report, presentation, source, libraryId, variantId: null, condition: 'factory-new' };
      this.assets.pin(cacheKey);
      setConditionUniforms(this.wearUniforms, findCondition('factory-new').params);
      this.scene.show(model, { defaultView: presentation.defaultView, framingMargin: presentation.framingMargin });
      this.bus.emit('model:loaded', { entry, stats: model.stats, report, source, libraryId });
    } catch (error) {
      if (token !== this.token) return;
      const reason = abort.signal.reason;
      if (reason instanceof AssetLoadError && reason.kind === 'timeout') {
        this.fail(entry, toAppError(reason));
      } else if (isAbortError(error) || (abort.signal.aborted && !(error instanceof AssetLoadError && error.kind !== 'aborted'))) {
        this.bus.emit('model:cancelled', undefined);
      } else {
        // Expected failures (bad file, 404…) are user-facing, not app errors.
        if (error instanceof AssetLoadError) console.warn('[Inspection] load failed:', error.message);
        else console.error('[Inspection] load failed', error);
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

  /** Remove the displayed model, restore original materials, free what we own. */
  private release(): void {
    const current = this.current;
    if (!current) return;
    this.scene.hide();
    this.materials.detach();
    current.model.detach();
    if (!current.cacheKey) disposeObject3D(current.model.root);
    this.current = null;
    this.assets.pin(null);
    this.bus.emit('model:cleared', undefined);
  }
}
