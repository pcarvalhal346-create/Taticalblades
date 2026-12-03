import { Box3, PerspectiveCamera, Scene, Sphere, Vector3, type Material, type Mesh, type WebGLRenderer } from 'three';
import { DEFAULT_HOME, InspectionCameraController, type CameraHomePose } from '../camera/InspectionCameraController';
import type { ViewPresetId } from '../camera/framing';
import { EnvironmentManager, type EnvironmentResult } from '../rendering/EnvironmentManager';
import { InspectionLighting } from '../rendering/Lighting';
import { LIGHTING_PRESETS, type LightingPresetId } from '../rendering/LightingPresets';
import type { QualityPreset } from '../rendering/QualityManager';
import { StudioStage, SURFACE_Y, type BackgroundOption, type PresentationMode } from '../rendering/StudioStage';
import { CONTACT_SHADOW_LAYER } from '../rendering/ContactShadows';
import type { TextureLibrary } from '../materials/TextureLibrary';
import type { PreparedModel } from '../assets/ModelPreparer';
import { materialsOf } from '../assets/dispose';
import type { GameScene } from './GameScene';

/** Largest model dimension on the bench, in world units. */
export const DISPLAY_SIZE = 2.4;

export interface LightingState {
  preset: LightingPresetId;
  /** Exposure offset in stops (photography mode), −1.5…+1.5. */
  exposureEv: number;
  /** Multiplier on the preset's environment intensity. */
  environmentScale: number;
  /** Environment rotation (radians). */
  environmentRotation: number;
}

export interface ShowOptions {
  defaultView?: CameraHomePose | null;
  framingMargin?: number;
  animateCamera?: boolean;
}

const MAX_POLAR = { bench: Math.PI * 0.49, floating: Math.PI * 0.72 } as const;

/**
 * Phase 02 inspection scene: studio lighting presets, reflection
 * environments, floating vs bench presentation, baked contact shadows and
 * static shadow maps that only update when the object or light changes.
 */
export class InspectionScene implements GameScene {
  readonly id = 'inspection';
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(32, 1, 0.05, 100);
  readonly cameraController: InspectionCameraController;
  readonly environment: EnvironmentManager;
  readonly stage: StudioStage;

  private readonly lighting = new InspectionLighting();
  private displayed: PreparedModel | null = null;
  private showOptions: ShowOptions = {};
  private quality: QualityPreset | null = null;
  private shadowsEnabled: boolean | null = null;
  private staticDirty = true;
  private readonly box = new Box3();
  private readonly tmpSize = new Vector3();
  private readonly sphere = new Sphere();
  private lightingState: LightingState = { preset: 'industrial', exposureEv: 0, environmentScale: 1, environmentRotation: 0 };
  private envRequest = 0;

  constructor(
    private readonly renderer: WebGLRenderer,
    domElement: HTMLElement,
    textures: TextureLibrary,
    private readonly invalidate: () => void,
  ) {
    this.scene.name = 'InspectionBench';
    this.environment = new EnvironmentManager(renderer, this.scene);
    this.stage = new StudioStage(this.scene, textures);
    this.scene.add(this.lighting.root);
    this.cameraController = new InspectionCameraController(this.camera, domElement, invalidate);
    this.box.set(new Vector3(-1.2, 0, -0.3), new Vector3(1.2, 0.6, 0.3));
    this.cameraController.setPolarLimit(MAX_POLAR[this.stage.presentationMode]);
    this.cameraController.frame(this.box, false);
  }

  get model(): PreparedModel | null {
    return this.displayed;
  }

  get presentationMode(): PresentationMode {
    return this.stage.presentationMode;
  }

  get lightingSettings(): Readonly<LightingState> {
    return this.lightingState;
  }

  /** World-space bounds of the displayed object (null when empty). */
  get objectBounds(): Box3 | null {
    return this.displayed ? this.box.clone() : null;
  }

  show(model: PreparedModel, options: ShowOptions = {}): void {
    this.hide();
    this.displayed = model;
    this.showOptions = options;
    model.pivot.traverse((o) => {
      if ((o as Mesh).isMesh) o.layers.enable(CONTACT_SHADOW_LAYER);
    });
    this.scene.add(model.pivot);
    this.applyTextureQuality();
    this.placeModel(options.animateCamera ?? true, true);
  }

  hide(): void {
    if (!this.displayed) return;
    this.displayed.pivot.removeFromParent();
    this.displayed = null;
    this.staticDirty = true;
    this.invalidate();
  }

  /** Re-place after presentation changes (rotation, scale…) without resetting the camera. */
  refreshPlacement(reframe = false): void {
    if (this.displayed) this.placeModel(true, reframe);
  }

  setPresentationMode(mode: PresentationMode): void {
    if (mode === this.stage.presentationMode) return;
    this.stage.setMode(mode);
    this.cameraController.setPolarLimit(MAX_POLAR[mode]);
    if (this.displayed) this.placeModel(true, true);
    else this.markStaticDirty();
  }

  async setLighting(state: Partial<LightingState>): Promise<EnvironmentResult | null> {
    const previous = this.lightingState.preset;
    this.lightingState = { ...this.lightingState, ...state };
    const preset = LIGHTING_PRESETS[this.lightingState.preset];
    this.renderer.toneMappingExposure = preset.exposure * Math.pow(2, this.lightingState.exposureEv);
    this.environment.setIntensity(preset.environmentIntensity * this.lightingState.environmentScale);
    this.environment.setRotation(this.lightingState.environmentRotation);
    let result: EnvironmentResult | null = null;
    if (state.preset !== undefined || previous !== this.lightingState.preset || !this.scene.environment) {
      this.lighting.applyPreset(preset);
      this.stage.applyPreset(preset);
      const request = ++this.envRequest;
      result = await this.environment.apply(preset);
      if (request !== this.envRequest) return result; // superseded
      this.markStaticDirty();
    }
    this.invalidate();
    return result;
  }

  setBackground(option: BackgroundOption): void {
    this.stage.setBackground(option, this.environment.currentTexture);
    this.invalidate();
  }

  /** Reload the environment (e.g. after a custom HDRI was loaded/cleared). */
  async reloadEnvironment(): Promise<EnvironmentResult> {
    const result = await this.environment.apply(LIGHTING_PRESETS[this.lightingState.preset]);
    this.invalidate();
    return result;
  }

  resetView(): void {
    this.cameraController.reset(true);
  }

  goToView(view: ViewPresetId): void {
    this.cameraController.goToView(view);
  }

  /** Hosted again (e.g. after a mission): restore renderer-global state. */
  activate(): void {
    const preset = LIGHTING_PRESETS[this.lightingState.preset];
    this.renderer.toneMappingExposure = preset.exposure * Math.pow(2, this.lightingState.exposureEv);
    this.markStaticDirty();
  }

  update(delta: number): boolean {
    if (this.staticDirty) {
      this.staticDirty = false;
      // Static scene: shadow map and contact shadow are rendered on demand only.
      this.renderer.shadowMap.needsUpdate = true;
      this.stage.bakeContactShadow(this.renderer, this.displayed ? this.box : null);
    }
    return this.cameraController.update(delta);
  }

  resize(width: number, height: number): void {
    this.cameraController.handleResize(width, height);
  }

  applyQuality(preset: QualityPreset): void {
    this.quality = preset;
    this.lighting.applyQuality(preset);
    this.environment.setResolution(preset.environmentSize);
    this.stage.setContactResolution(preset.contactShadowSize);
    if (this.shadowsEnabled !== null && this.shadowsEnabled !== preset.shadows) {
      // Shadow-map usage is compiled into shaders: force recompilation.
      this.scene.traverse((obj) => {
        const mesh = obj as Mesh;
        if (mesh.isMesh) for (const m of materialsOf(mesh) as Material[]) m.needsUpdate = true;
      });
    }
    this.shadowsEnabled = preset.shadows;
    this.applyTextureQuality();
    // Resolution change drops cached PMREM targets: regenerate for the preset.
    void this.environment.apply(LIGHTING_PRESETS[this.lightingState.preset]).then(() => {
      this.markStaticDirty();
    });
    this.markStaticDirty();
  }

  onContextRestored(): void {
    this.environment.handleContextRestored();
    void this.reloadEnvironment();
    this.markStaticDirty();
  }

  /** Call after anything that changes the object's silhouette or the lights. */
  markStaticDirty(): void {
    this.staticDirty = true;
    this.invalidate();
  }

  dispose(): void {
    this.hide();
    this.cameraController.dispose();
    this.lighting.dispose();
    this.stage.dispose();
    this.environment.dispose();
  }

  /** Bench: lie flat on the mat. Floating: hover at eye level, profile to camera. */
  private placeModel(animateCamera: boolean, reframe: boolean): void {
    const model = this.displayed;
    if (!model) return;
    const pivot = model.pivot;
    pivot.position.set(0, 0, 0);
    pivot.rotation.set(0, 0, 0);
    if (this.stage.presentationMode === 'bench') {
      // Rotate so the thinnest axis is vertical (object lies on its side).
      pivot.updateMatrixWorld(true);
      this.box.setFromObject(pivot).getSize(this.tmpSize);
      const { x, y, z } = this.tmpSize;
      if (z < y && z <= x) pivot.rotation.x = -Math.PI / 2;
      else if (x < y && x < z) pivot.rotation.z = Math.PI / 2;
    }
    pivot.updateMatrixWorld(true);
    this.box.setFromObject(pivot);
    const height = this.box.max.y - this.box.min.y;
    const centerY = (this.box.max.y + this.box.min.y) / 2;
    pivot.position.y =
      this.stage.presentationMode === 'bench'
        ? SURFACE_Y + 0.004 - this.box.min.y
        : SURFACE_Y + height / 2 + Math.max(0.35, DISPLAY_SIZE * 0.16) - centerY;
    pivot.updateMatrixWorld(true);
    this.box.setFromObject(pivot);

    this.lighting.fitTo(this.box.getBoundingSphere(this.sphere));
    this.markStaticDirty();
    if (reframe) {
      const pose = this.showOptions.defaultView ?? (this.stage.presentationMode === 'bench' ? { ...DEFAULT_HOME, polar: 0.92 } : DEFAULT_HOME);
      this.cameraController.frame(this.box, animateCamera, pose, this.showOptions.framingMargin ?? 1.12);
    }
    this.invalidate();
  }

  private applyTextureQuality(): void {
    if (!this.displayed || !this.quality) return;
    const anisotropy = Math.min(this.quality.anisotropy, this.renderer.capabilities.getMaxAnisotropy());
    for (const texture of this.displayed.textures) {
      if (texture.anisotropy !== anisotropy) {
        texture.anisotropy = anisotropy;
        texture.needsUpdate = true;
      }
    }
  }
}
