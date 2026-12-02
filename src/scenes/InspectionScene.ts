import { PerspectiveCamera, Scene, Sphere, Vector3, type Material, type Mesh, type WebGLRenderer } from 'three';
import { InspectionCameraController } from '../camera/InspectionCameraController';
import { InspectionEnvironment, PRESENTATION_SURFACE_Y } from '../rendering/Environment';
import { InspectionLighting } from '../rendering/Lighting';
import type { QualityPreset } from '../rendering/QualityManager';
import type { PreparedModel } from '../assets/ModelPreparer';
import { materialsOf } from '../assets/dispose';
import type { GameScene } from './GameScene';

/** Largest model dimension on the bench, in world units. */
export const DISPLAY_SIZE = 2.4;

/**
 * Phase 01 scene: dark industrial inspection bench. The inspected object
 * floats just above a metallic presentation plate and is the only focus.
 */
export class InspectionScene implements GameScene {
  readonly id = 'inspection';
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(32, 1, 0.05, 100);
  readonly cameraController: InspectionCameraController;

  private readonly environment: InspectionEnvironment;
  private readonly lighting = new InspectionLighting();
  private displayed: PreparedModel | null = null;
  private preset: QualityPreset | null = null;
  private shadowsEnabled: boolean | null = null;
  private readonly focus = new Sphere(new Vector3(0, 0.6, 0), DISPLAY_SIZE / 2);

  constructor(
    private readonly renderer: WebGLRenderer,
    domElement: HTMLElement,
    private readonly invalidate: () => void,
  ) {
    this.scene.name = 'InspectionBench';
    this.environment = new InspectionEnvironment(this.scene, renderer);
    this.scene.add(this.lighting.root);
    this.cameraController = new InspectionCameraController(this.camera, domElement, invalidate);
    this.cameraController.frame(this.focus, false);
  }

  get model(): PreparedModel | null {
    return this.displayed;
  }

  /** Put a prepared model on the bench (detaches the previous one, does not dispose it). */
  show(model: PreparedModel, animateCamera = true): void {
    this.hide();
    this.displayed = model;

    const hover = Math.max(0.22, DISPLAY_SIZE * 0.1);
    const y = PRESENTATION_SURFACE_Y + model.size.y / 2 + hover;
    model.pivot.position.set(0, y, 0);
    model.pivot.updateMatrixWorld(true);
    this.scene.add(model.pivot);

    this.focus.center.set(0, y, 0);
    this.focus.radius = model.radius;
    this.lighting.fitTo(this.focus);
    this.environment.fitContactShadow(model.size.x, model.size.z, this.contactShadowOpacity());
    this.applyTextureQuality();
    this.cameraController.frame(this.focus, animateCamera);
    this.invalidate();
  }

  hide(): void {
    if (!this.displayed) return;
    this.displayed.pivot.removeFromParent();
    this.displayed = null;
    this.environment.fitContactShadow(0, 0, 0);
    this.invalidate();
  }

  resetView(): void {
    this.cameraController.reset(true);
  }

  update(delta: number): boolean {
    return this.cameraController.update(delta);
  }

  resize(width: number, height: number): void {
    this.cameraController.handleResize(width, height);
  }

  applyQuality(preset: QualityPreset): void {
    this.preset = preset;
    this.lighting.applyQuality(preset);
    this.environment.setEnvironmentIntensity(preset.environmentIntensity);
    if (this.displayed) {
      this.environment.fitContactShadow(this.displayed.size.x, this.displayed.size.z, this.contactShadowOpacity());
    }
    if (this.shadowsEnabled !== null && this.shadowsEnabled !== preset.shadows) {
      // Shadow-map usage is compiled into shaders: force recompilation.
      this.scene.traverse((obj) => {
        const mesh = obj as Mesh;
        if (mesh.isMesh) for (const m of materialsOf(mesh) as Material[]) m.needsUpdate = true;
      });
    }
    this.shadowsEnabled = preset.shadows;
    this.applyTextureQuality();
    this.invalidate();
  }

  onContextRestored(): void {
    this.environment.generateEnvironmentMap();
    this.invalidate();
  }

  dispose(): void {
    this.hide();
    this.cameraController.dispose();
    this.lighting.dispose();
    this.environment.dispose();
  }

  private contactShadowOpacity(): number {
    return this.preset?.shadows ? 0.32 : 0.55;
  }

  private applyTextureQuality(): void {
    if (!this.displayed || !this.preset) return;
    const anisotropy = Math.min(this.preset.anisotropy, this.renderer.capabilities.getMaxAnisotropy());
    for (const texture of this.displayed.textures) {
      if (texture.anisotropy !== anisotropy) {
        texture.anisotropy = anisotropy;
        texture.needsUpdate = true;
      }
    }
  }
}
