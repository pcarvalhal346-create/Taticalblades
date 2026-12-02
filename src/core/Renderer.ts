import {
  ACESFilmicToneMapping,
  PCFShadowMap,
  SRGBColorSpace,
  WebGLRenderer,
  type Camera,
  type Scene,
} from 'three';
import type { EventBus } from './EventBus';
import type { GameEvents } from './GameEvents';

export interface RendererOptions {
  container: HTMLElement;
  antialias: boolean;
  bus: EventBus<GameEvents>;
}

/** Thrown when WebGL 2 is not available, so the UI can show a dedicated screen. */
export class WebGLUnavailableError extends Error {
  constructor(message = 'WebGL 2 is not available in this browser.') {
    super(message);
    this.name = 'WebGLUnavailableError';
  }
}

export function isWebGL2Available(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    const ok = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Wraps THREE.WebGLRenderer: colour management, tone mapping, responsive
 * sizing, pixel-ratio policy and WebGL context-loss handling.
 */
export class Renderer {
  readonly three: WebGLRenderer;
  readonly canvas: HTMLCanvasElement;

  private pixelRatioCap = 1.5;
  private renderScale = 1;
  private width = 1;
  private height = 1;
  private readonly resizeObserver: ResizeObserver;
  private readonly resizeListeners = new Set<(width: number, height: number) => void>();
  private contextLost = false;

  constructor(private readonly options: RendererOptions) {
    if (!isWebGL2Available()) throw new WebGLUnavailableError();

    try {
      this.three = new WebGLRenderer({
        antialias: options.antialias,
        alpha: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
        stencil: false,
      });
    } catch (error) {
      throw new WebGLUnavailableError(
        `The graphics context could not be created: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const r = this.three;
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = ACESFilmicToneMapping;
    r.toneMappingExposure = 1;
    r.shadowMap.enabled = false;
    r.shadowMap.type = PCFShadowMap;
    // Inspection scenes are static between interactions: shadow maps are
    // re-rendered only when a scene sets shadowMap.needsUpdate.
    r.shadowMap.autoUpdate = false;

    this.canvas = r.domElement;
    this.canvas.classList.add('tb-canvas');
    this.canvas.setAttribute('aria-label', '3D inspection viewport');
    this.canvas.setAttribute('role', 'img');
    options.container.appendChild(this.canvas);

    this.canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);

    this.resizeObserver = new ResizeObserver(() => this.syncSize());
    this.resizeObserver.observe(options.container);
    this.syncSize();
  }

  get isContextLost(): boolean {
    return this.contextLost;
  }

  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  setPixelPolicy(pixelRatioCap: number, renderScale: number): void {
    this.pixelRatioCap = pixelRatioCap;
    this.renderScale = renderScale;
    this.applyPixelRatio();
  }

  setShadowsEnabled(enabled: boolean): void {
    if (this.three.shadowMap.enabled === enabled) return;
    this.three.shadowMap.enabled = enabled;
    this.three.shadowMap.needsUpdate = true;
  }

  onResize(listener: (width: number, height: number) => void): () => void {
    this.resizeListeners.add(listener);
    return () => this.resizeListeners.delete(listener);
  }

  render(scene: Scene, camera: Camera): void {
    if (this.contextLost) return;
    this.three.render(scene, camera);
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.three.dispose();
    this.canvas.remove();
  }

  private applyPixelRatio(): void {
    const dpr = globalThis.devicePixelRatio || 1;
    const ratio = Math.max(0.5, Math.min(dpr, this.pixelRatioCap) * this.renderScale);
    if (Math.abs(this.three.getPixelRatio() - ratio) > 1e-3) {
      this.three.setPixelRatio(ratio);
      this.three.setSize(this.width, this.height, false);
    }
  }

  private syncSize(): void {
    const rect = this.options.container.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.three.setSize(width, height, false);
    this.applyPixelRatio();
    for (const listener of this.resizeListeners) listener(width, height);
  }

  private readonly onContextLost = (event: Event): void => {
    // preventDefault tells the browser we intend to restore the context.
    event.preventDefault();
    this.contextLost = true;
    this.options.bus.emit('renderer:contextlost', undefined);
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.options.bus.emit('renderer:contextrestored', undefined);
  };
}
