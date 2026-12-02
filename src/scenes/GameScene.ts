import type { PerspectiveCamera, Scene } from 'three';
import type { QualityPreset } from '../rendering/QualityManager';

/**
 * Contract every playable scene implements so the Engine can host it.
 * Future scenes (workshop, collection display) reuse the same renderer.
 */
export interface GameScene {
  readonly id: string;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /** Advance simulation. Return true while the scene is still changing. */
  update(delta: number, elapsed: number): boolean;
  resize(width: number, height: number): void;
  applyQuality(preset: QualityPreset): void;
  /** Rebuild GPU-only resources (e.g. PMREM targets) after context restore. */
  onContextRestored(): void;
  dispose(): void;
}
