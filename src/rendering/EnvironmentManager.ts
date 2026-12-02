import {
  BackSide,
  BoxGeometry,
  Color,
  EquirectangularReflectionMapping,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { LightingPreset } from './LightingPresets';

export interface EnvironmentResult {
  source: 'procedural' | 'hdri' | 'custom-hdri';
  /** Set when an HDRI was requested but could not be used. */
  warning?: string;
}

/** Builds the procedural reflection studio described by a preset. */
export function buildStudioScene(preset: LightingPreset): Scene {
  const studio = new Scene();
  const room = new Mesh(
    new BoxGeometry(20, 10, 20),
    new MeshBasicMaterial({ color: new Color(preset.studio.roomColor).multiplyScalar(preset.studio.roomIntensity), side: BackSide }),
  );
  room.position.y = 4;
  studio.add(room);
  for (const p of preset.studio.panels) {
    const panel = new Mesh(new PlaneGeometry(p.size[0], p.size[1]), new MeshBasicMaterial({ color: new Color(p.color).multiplyScalar(p.intensity) }));
    panel.position.set(...p.position);
    panel.rotation.set(...p.rotation);
    studio.add(panel);
  }
  return studio;
}

function disposeScene(scene: Scene): void {
  scene.traverse((obj) => {
    const mesh = obj as Mesh;
    if (mesh.isMesh) {
      mesh.geometry.dispose();
      (mesh.material as MeshBasicMaterial).dispose();
    }
  });
}

/**
 * Reflection environment (scene.environment) management:
 * procedural studios per preset, optional HDRI files, a player-supplied HDRI,
 * PMREM generation at a quality-dependent size, caching and GPU cleanup.
 * The visible background is managed separately (StudioStage), so the
 * reflection source and what the camera sees are independent.
 */
export class EnvironmentManager {
  private readonly cache = new Map<string, WebGLRenderTarget>();
  private readonly order: string[] = [];
  private custom: { name: string; texture: Texture } | null = null;
  private readonly failedHdri = new Set<string>();
  private size = 256;
  private current: string | null = null;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly maxCached = 3,
  ) {}

  get customName(): string | null {
    return this.custom?.name ?? null;
  }

  get currentTexture(): Texture | null {
    return this.current ? (this.cache.get(this.current)?.texture ?? null) : null;
  }

  /** PMREM cube size (quality dependent). Clears the cache when it changes. */
  setResolution(size: number): void {
    if (size === this.size) return;
    this.size = size;
    this.clearCache();
  }

  setIntensity(intensity: number): void {
    this.scene.environmentIntensity = intensity;
  }

  setRotation(radians: number): void {
    this.scene.environmentRotation.set(0, radians, 0);
  }

  async apply(preset: LightingPreset): Promise<EnvironmentResult> {
    if (this.custom) {
      this.use(`custom:${this.custom.name}:${this.size}`, () => this.fromTexture(this.custom!.texture));
      return { source: 'custom-hdri' };
    }
    if (preset.hdriPath && !this.failedHdri.has(preset.hdriPath)) {
      const key = `hdri:${preset.hdriPath}:${this.size}`;
      if (this.cache.has(key)) {
        this.use(key, () => this.cache.get(key)!);
        return { source: 'hdri' };
      }
      try {
        const texture = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}${preset.hdriPath}`);
        texture.mapping = EquirectangularReflectionMapping;
        this.use(key, () => this.fromTexture(texture));
        texture.dispose();
        return { source: 'hdri' };
      } catch (error) {
        this.failedHdri.add(preset.hdriPath);
        console.warn(`[Environment] HDRI "${preset.hdriPath}" unavailable, using procedural studio`, error);
        this.applyProcedural(preset);
        return { source: 'procedural', warning: `HDRI "${preset.hdriPath}" could not be loaded — procedural studio used.` };
      }
    }
    this.applyProcedural(preset);
    return { source: 'procedural' };
  }

  /** Use an .hdr file chosen by the player for every preset until cleared. */
  async loadCustomHdri(file: File): Promise<void> {
    const buffer = await file.arrayBuffer();
    const loader = new HDRLoader();
    try {
      loader.parse(buffer); // validate before allocating GPU resources
    } catch (error) {
      throw new Error(`Not a valid Radiance .hdr file (${error instanceof Error ? error.message : String(error)}).`);
    }
    const url = URL.createObjectURL(new Blob([buffer]));
    try {
      const texture = await loader.loadAsync(url);
      texture.mapping = EquirectangularReflectionMapping;
      this.clearCustom();
      this.custom = { name: file.name, texture };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  clearCustom(): void {
    if (!this.custom) return;
    this.custom.texture.dispose();
    for (const key of [...this.cache.keys()]) if (key.startsWith('custom:')) this.drop(key);
    this.custom = null;
  }

  /** GPU targets are lost with the context: forget them so they are rebuilt. */
  handleContextRestored(): void {
    this.cache.clear();
    this.order.length = 0;
    this.current = null;
  }

  dispose(): void {
    this.clearCustom();
    this.clearCache();
    this.scene.environment = null;
  }

  private applyProcedural(preset: LightingPreset): void {
    this.use(`studio:${preset.id}:${this.size}`, () => {
      const studio = buildStudioScene(preset);
      const pmrem = new PMREMGenerator(this.renderer);
      const target = pmrem.fromScene(studio, 0.02, 0.1, 100, { size: this.size });
      pmrem.dispose();
      disposeScene(studio);
      return target;
    });
  }

  private fromTexture(texture: Texture): WebGLRenderTarget {
    const pmrem = new PMREMGenerator(this.renderer);
    const target = pmrem.fromEquirectangular(texture);
    pmrem.dispose();
    return target;
  }

  private use(key: string, create: () => WebGLRenderTarget): void {
    let target = this.cache.get(key);
    if (!target) {
      target = create();
      this.cache.set(key, target);
    }
    const i = this.order.indexOf(key);
    if (i >= 0) this.order.splice(i, 1);
    this.order.push(key);
    this.current = key;
    this.scene.environment = target.texture;
    // Evict least-recently-used targets, never the one on screen.
    while (this.order.length > this.maxCached) this.drop(this.order[0] === this.current ? this.order[1] : this.order[0]);
  }

  private drop(key: string): void {
    this.cache.get(key)?.dispose();
    this.cache.delete(key);
    const i = this.order.indexOf(key);
    if (i >= 0) this.order.splice(i, 1);
  }

  private clearCache(): void {
    for (const target of this.cache.values()) target.dispose();
    this.cache.clear();
    this.order.length = 0;
    this.current = null;
  }
}
