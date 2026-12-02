import type { WebGLRenderer } from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader, DRACO_GLTF_CONFIG } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { LoadProgress } from '../core/GameEvents';
import { AssetLoadError } from './AssetErrors';
import { disposeObject3D } from './dispose';
import { fetchWithProgress } from './fetchWithProgress';
import { externalResourceUris, inspectModelBuffer } from './glbValidation';
import { analyzeGltf, type AssetReport } from './AssetAnalyzer';

/** A parsed model plus the analysis taken before any display changes. */
export interface LoadedAsset {
  gltf: GLTF;
  report: AssetReport;
}

export interface LoadOptions {
  signal?: AbortSignal;
  onProgress?: (progress: LoadProgress) => void;
}

interface CacheRecord {
  asset: LoadedAsset;
  lastUsed: number;
}

/** Above this size a local import is refused (mobile memory safety). */
export const MAX_IMPORT_BYTES = 150 * 1024 * 1024;
/** Above this size the user is warned that mobile devices may struggle. */
export const LARGE_IMPORT_BYTES = 25 * 1024 * 1024;

/**
 * Loads glTF/GLB with DRACO, Meshopt and KTX2 support, streaming progress,
 * cancellation, a small LRU cache and explicit GPU cleanup.
 *
 * Decoders are bundled by Vite (three.js resolves them via import.meta.url)
 * but their WASM files are only fetched when a model actually uses that
 * compression, so uncompressed models cost nothing extra.
 */
export class AssetManager {
  private readonly loader: GLTFLoader;
  private readonly draco: DRACOLoader;
  private readonly ktx2: KTX2Loader;
  private readonly cache = new Map<string, CacheRecord>();
  private readonly pinned = new Set<string>();

  constructor(
    renderer: WebGLRenderer,
    private readonly cacheSize = 2,
    private readonly baseUrl: string = import.meta.env.BASE_URL,
  ) {
    // glTF-specific Draco build: smaller than the generic decoder.
    this.draco = new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG);
    this.ktx2 = new KTX2Loader().detectSupport(renderer);
    this.loader = new GLTFLoader()
      .setDRACOLoader(this.draco)
      .setKTX2Loader(this.ktx2)
      .setMeshoptDecoder(MeshoptDecoder);
  }

  /** Resolve a catalog modelPath against the deployment base URL. */
  resolve(path: string): string {
    return /^(https?:|blob:|data:)/i.test(path) ? path : `${this.baseUrl}${path.replace(/^\.?\//, '')}`;
  }

  /** Load (or reuse) a model by URL. */
  async load(url: string, options: LoadOptions = {}): Promise<LoadedAsset> {
    const cached = this.fromCache(url, options);
    if (cached) return cached;

    const buffer = await fetchWithProgress(url, {
      signal: options.signal,
      onProgress: ({ loaded, total }) =>
        options.onProgress?.({ loaded, total, ratio: total > 0 ? loaded / total : -1, stage: 'download' }),
    });
    const resourcePath = url.slice(0, url.lastIndexOf('/') + 1);
    const fileName = url.slice(url.lastIndexOf('/') + 1);
    const asset = await this.parseBuffer(buffer, resourcePath, fileName, options);
    this.store(url, asset);
    return asset;
  }

  /** Load a stored Blob (local library) under a stable cache key. */
  async loadBlob(key: string, blob: Blob, fileName: string, options: LoadOptions = {}): Promise<LoadedAsset> {
    const cached = this.fromCache(key, options);
    if (cached) return cached;
    options.onProgress?.({ loaded: 0, total: blob.size, ratio: 0, stage: 'download' });
    const buffer = await blob.arrayBuffer();
    if (options.signal?.aborted) throw new AssetLoadError('aborted', 'Loading was cancelled.');
    const asset = await this.parseBuffer(buffer, '', fileName, options);
    this.store(key, asset);
    return asset;
  }

  /** Drop a cache entry (e.g. a deleted library asset) unless it is displayed. */
  forget(key: string): void {
    const record = this.cache.get(key);
    if (!record || this.pinned.has(key)) return;
    disposeObject3D(record.asset.gltf.scene);
    this.cache.delete(key);
  }

  private fromCache(key: string, options: LoadOptions): LoadedAsset | null {
    const cached = this.cache.get(key);
    if (!cached) return null;
    cached.lastUsed = performance.now();
    options.onProgress?.({ loaded: 1, total: 1, ratio: 1, stage: 'prepare' });
    return cached.asset;
  }

  private store(key: string, asset: LoadedAsset): void {
    this.cache.set(key, { asset, lastUsed: performance.now() });
    this.evict();
  }

  /** Parse a user-selected local file. Not cached: the caller owns the result. */
  async loadFile(file: File, options: LoadOptions = {}): Promise<LoadedAsset> {
    if (file.size > MAX_IMPORT_BYTES) {
      throw new AssetLoadError(
        'invalid-file',
        `The file is ${(file.size / 1048576).toFixed(0)} MB. The limit is ${MAX_IMPORT_BYTES / 1048576} MB.`,
      );
    }
    options.onProgress?.({ loaded: 0, total: file.size, ratio: 0, stage: 'download' });
    let buffer: ArrayBuffer;
    try {
      buffer = await file.arrayBuffer();
    } catch (error) {
      throw new AssetLoadError('invalid-file', 'The file could not be read.', String(error));
    }
    if (options.signal?.aborted) throw new AssetLoadError('aborted', 'Loading was cancelled.');
    options.onProgress?.({ loaded: file.size, total: file.size, ratio: 1, stage: 'download' });

    const check = inspectModelBuffer(buffer);
    if (check.ok && check.format === 'gltf') {
      const external = externalResourceUris(buffer);
      if (external.length) {
        throw new AssetLoadError(
          'invalid-file',
          'This .gltf file references separate files that cannot be opened from here. Export a single .glb file instead.',
          `External resources: ${external.slice(0, 5).join(', ')}`,
        );
      }
    }
    return this.parseBuffer(buffer, '', file.name, options);
  }

  /** Mark a URL as displayed so eviction never frees it. */
  pin(url: string | null): void {
    this.pinned.clear();
    if (url) this.pinned.add(url);
    this.evict();
  }

  isCached(url: string): boolean {
    return this.cache.has(url);
  }

  clearCache(): void {
    for (const [url, record] of this.cache) {
      if (this.pinned.has(url)) continue;
      disposeObject3D(record.asset.gltf.scene);
      this.cache.delete(url);
    }
  }

  dispose(): void {
    this.pinned.clear();
    this.clearCache();
    this.draco.dispose();
    this.ktx2.dispose();
  }

  private async parseBuffer(buffer: ArrayBuffer, resourcePath: string, label: string, options: LoadOptions): Promise<LoadedAsset> {
    const check = inspectModelBuffer(buffer);
    if (!check.ok) throw new AssetLoadError('invalid-file', check.reason, label);

    options.onProgress?.({ loaded: buffer.byteLength, total: buffer.byteLength, ratio: -1, stage: 'parse' });
    let gltf: GLTF;
    try {
      gltf = await this.loader.parseAsync(buffer, resourcePath);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new AssetLoadError('decode', 'The model could not be decoded. It may be corrupted or use an unsupported feature.', detail);
    }
    if (options.signal?.aborted) {
      disposeObject3D(gltf.scene);
      throw new AssetLoadError('aborted', 'Loading was cancelled.');
    }
    let hasMesh = false;
    gltf.scene.traverse((o) => {
      if ((o as { isMesh?: boolean }).isMesh) hasMesh = true;
    });
    if (!hasMesh) {
      disposeObject3D(gltf.scene);
      throw new AssetLoadError('invalid-file', 'The file contains no visible meshes.', label);
    }
    // Analyse before anything is modified for display (normals, materials).
    const report = analyzeGltf(gltf, { fileName: label, fileSize: buffer.byteLength });
    return { gltf, report };
  }

  private evict(): void {
    if (this.cache.size <= this.cacheSize) return;
    const candidates = [...this.cache.entries()]
      .filter(([url]) => !this.pinned.has(url))
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (this.cache.size > this.cacheSize && candidates.length) {
      const [url, record] = candidates.shift()!;
      disposeObject3D(record.asset.gltf.scene);
      this.cache.delete(url);
    }
  }
}
