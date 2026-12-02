import {
  Color,
  DirectionalLight,
  HalfFloatType,
  HemisphereLight,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Vector3,
  WebGLRenderTarget,
  type Object3D,
  type WebGLRenderer,
} from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { AssetManager } from '../assets/AssetManager';
import { createDemoSpecimen } from '../assets/DemoSpecimen';
import { prepareModel } from '../assets/ModelPreparer';
import { disposeObject3D } from '../assets/dispose';
import { computeBoxFramingDistance, orbitOffset } from '../camera/framing';
import { sanitizePresentation } from '../data/presentation';
import { buildStudioScene } from '../rendering/EnvironmentManager';
import { LIGHTING_PRESETS } from '../rendering/LightingPresets';
import type { AssetDefinition } from '../game/types';
import type { AssetLibrary } from '../state/AssetLibrary';
import type { ThumbnailCache } from '../state/SaveSystem';

export function libraryCacheKey(recordId: string, revision: string): string {
  return `library:${recordId}:${revision}`;
}

export function thumbnailKey(asset: AssetDefinition): string {
  return `${asset.id}@${asset.revision}`;
}

interface Job {
  asset: AssetDefinition;
  resolve: (url: string | null) => void;
}

/**
 * Static catalog thumbnails rendered with the *shared* renderer into a small
 * off-screen target (never a second WebGL context, never the visible canvas).
 * Jobs run one at a time between frames; results are cached in IndexedDB and
 * as object URLs. GPU targets are released when the queue goes idle.
 */
export class ThumbnailService {
  private readonly urls = new Map<string, string>();
  private readonly pending = new Map<string, Promise<string | null>>();
  private readonly queue: Job[] = [];
  private running = false;
  private resources: {
    scene: Scene;
    camera: PerspectiveCamera;
    hdr: WebGLRenderTarget;
    out: WebGLRenderTarget;
    output: OutputPass;
    disposeEnv: () => void;
  } | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly assets: AssetManager,
    private readonly library: AssetLibrary | null,
    private readonly cache: ThumbnailCache,
    private readonly bus: EventBus<GameEvents>,
    private readonly afterRender: () => void,
    readonly size = 256,
  ) {}

  /** Cached object URL, or null (no generation). */
  cached(asset: AssetDefinition): string | null {
    return this.urls.get(thumbnailKey(asset)) ?? null;
  }

  /** Returns a thumbnail URL, generating it in the background if needed. */
  get(asset: AssetDefinition): Promise<string | null> {
    const key = thumbnailKey(asset);
    const hit = this.urls.get(key);
    if (hit) return Promise.resolve(hit);
    const inflight = this.pending.get(key);
    if (inflight) return inflight;
    const promise = (async () => {
      const stored = await this.cache.get(key).catch(() => null);
      if (stored) return this.remember(key, stored);
      return new Promise<string | null>((resolve) => {
        this.queue.push({ asset, resolve });
        void this.pump();
      });
    })().finally(() => this.pending.delete(key));
    this.pending.set(key, promise);
    return promise;
  }

  /** Force a fresh render (e.g. after material or presentation changes). */
  async regenerate(asset: AssetDefinition): Promise<string | null> {
    const key = thumbnailKey(asset);
    const old = this.urls.get(key);
    if (old) URL.revokeObjectURL(old);
    this.urls.delete(key);
    return new Promise((resolve) => {
      this.queue.unshift({ asset, resolve });
      void this.pump();
    });
  }

  dispose(): void {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    this.releaseGpu();
  }

  private remember(key: string, blob: Blob): string {
    const url = URL.createObjectURL(blob);
    this.urls.set(key, url);
    return url;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    clearTimeout(this.idleTimer);
    try {
      while (this.queue.length) {
        const job = this.queue.shift()!;
        // Yield to the UI / render loop between jobs.
        await new Promise((r) => setTimeout(r, 30));
        try {
          const blob = await this.render(job.asset);
          const key = thumbnailKey(job.asset);
          await this.cache.put(key, blob).catch(() => undefined);
          job.resolve(this.remember(key, blob));
          this.bus.emit('THUMBNAIL_GENERATED', { key, assetId: job.asset.id });
        } catch (error) {
          console.warn('[Thumbnail] generation failed', job.asset.id, error);
          job.resolve(null);
        }
      }
    } finally {
      this.running = false;
      this.idleTimer = setTimeout(() => this.releaseGpu(), 15_000);
    }
  }

  private async loadRoot(asset: AssetDefinition): Promise<{ root: Object3D; owned: boolean }> {
    const storage = asset.storage;
    if (storage.kind === 'procedural') return { root: createDemoSpecimen(), owned: true };
    if (storage.kind === 'bundled') {
      const loaded = await this.assets.load(this.assets.resolve(storage.path));
      return { root: loaded.gltf.scene.clone(true), owned: false };
    }
    if (!this.library) throw new Error('Library unavailable');
    const record = await this.library.get(storage.recordId);
    if (!record) throw new Error('Library record missing');
    const blob = await this.library.getFile(record.id);
    const loaded = await this.assets.loadBlob(libraryCacheKey(record.id, String(record.updatedAt)), blob, record.fileName);
    return { root: loaded.gltf.scene.clone(true), owned: false };
  }

  private ensureResources() {
    if (this.resources) return this.resources;
    const scene = new Scene();
    scene.background = new Color('#1b1d20');
    const pmrem = new PMREMGenerator(this.renderer);
    const studio = buildStudioScene(LIGHTING_PRESETS.industrial);
    const env = pmrem.fromScene(studio, 0.03, 0.1, 100, { size: 64 });
    pmrem.dispose();
    studio.traverse((o) => (o as { geometry?: { dispose(): void } }).geometry?.dispose());
    scene.environment = env.texture;
    scene.environmentIntensity = 0.9;
    const key = new DirectionalLight('#fff3e4', 2.4);
    key.position.set(3, 5, 4);
    const fill = new DirectionalLight('#dbe4f5', 0.6);
    fill.position.set(-4, 2, 2);
    const rim = new DirectionalLight('#ffffff', 1.1);
    rim.position.set(-2, 3, -5);
    scene.add(key, fill, rim, new HemisphereLight('#c3cad4', '#0b0b0c', 0.25));
    const camera = new PerspectiveCamera(30, 1, 0.01, 100);
    const hdr = new WebGLRenderTarget(this.size, this.size, { type: HalfFloatType, samples: 4 });
    const out = new WebGLRenderTarget(this.size, this.size);
    this.resources = { scene, camera, hdr, out, output: new OutputPass(), disposeEnv: () => env.dispose() };
    return this.resources;
  }

  private releaseGpu(): void {
    if (!this.resources || this.running) return;
    const r = this.resources;
    r.hdr.dispose();
    r.out.dispose();
    r.output.dispose();
    r.disposeEnv();
    this.resources = null;
  }

  private async render(asset: AssetDefinition): Promise<Blob> {
    const { root, owned } = await this.loadRoot(asset);
    const res = this.ensureResources();
    const presentation = sanitizePresentation(asset.presentation);
    const prepared = prepareModel(root, { displaySize: 2, autoOrient: presentation.autoOrient, rotationDeg: presentation.rotationDeg, centerMode: presentation.centerMode });
    res.scene.add(prepared.pivot);
    try {
      const size = prepared.size;
      const azimuth = 0.5;
      const polar = 1.2;
      const distance = computeBoxFramingDistance([size.x, size.y, size.z], azimuth, polar, res.camera.fov, 1, 1.08);
      const [x, y, z] = orbitOffset(distance, azimuth, polar);
      res.camera.position.set(x, y, z);
      res.camera.near = distance / 50;
      res.camera.far = distance * 10;
      res.camera.lookAt(new Vector3());
      res.camera.updateProjectionMatrix();

      const r = this.renderer;
      const previousTarget = r.getRenderTarget();
      r.setRenderTarget(res.hdr);
      r.clear();
      r.render(res.scene, res.camera);
      res.output.render(r, res.out, res.hdr, 0, false);
      const pixels = new Uint8Array(this.size * this.size * 4);
      r.readRenderTargetPixels(res.out, 0, 0, this.size, this.size, pixels);
      r.setRenderTarget(previousTarget);
      this.afterRender();
      return await this.encode(pixels);
    } finally {
      prepared.pivot.removeFromParent();
      if (owned) disposeObject3D(root);
      else prepared.detach();
    }
  }

  private async encode(pixels: Uint8Array): Promise<Blob> {
    const s = this.size;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = s;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(s, s);
    // WebGL rows are bottom-up.
    for (let y = 0; y < s; y++) image.data.set(pixels.subarray((s - 1 - y) * s * 4, (s - y) * s * 4), y * s * 4);
    ctx.putImageData(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
    if (blob && blob.type === 'image/webp') return blob;
    return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/png'));
  }
}
