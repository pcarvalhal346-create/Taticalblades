import {
  BoxGeometry,
  CanvasTexture,
  Color,
  Fog,
  Group,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  ShadowMaterial,
  SRGBColorSpace,
  type Box3,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { TextureLibrary } from '../materials/TextureLibrary';
import { ContactShadows } from './ContactShadows';
import type { LightingPreset } from './LightingPresets';

export type PresentationMode = 'floating' | 'bench';

/** Background choices (photography mode can override the preset's own). */
export type BackgroundOption = 'preset' | 'graphite' | 'black' | 'grey' | 'white' | 'environment';

const BACKGROUND_COLORS: Record<Exclude<BackgroundOption, 'preset' | 'environment'>, [string, string]> = {
  graphite: ['#1d1f22', '#101113'],
  black: ['#050505', '#000000'],
  grey: ['#8d8e8f', '#6e6f70'],
  white: ['#f2f2f0', '#d9d9d6'],
};

/** Top of the bench / floating shadow catcher. */
export const SURFACE_Y = 0;

/** Very subtle radial falloff (keeps the object the brightest thing on screen). */
function gradientTexture(inner: string, outer: string): CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size * 0.5, size * 0.42, 0, size * 0.5, size * 0.5, size * 0.75);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * Inspection Bench 2.0: background, fog, workbench (bench mode), shadow
 * catcher (floating mode) and baked contact shadows. Geometry is restrained
 * and dark so it never competes with the inspected object.
 */
export class StudioStage {
  readonly root = new Group();
  readonly contact: ContactShadows;
  private readonly bench = new Group();
  private readonly catcher: Mesh<PlaneGeometry, ShadowMaterial>;
  private readonly floor: Mesh<PlaneGeometry, MeshStandardMaterial>;
  private readonly backgrounds = new Map<string, Texture>();
  private readonly disposables: Array<{ dispose(): void }> = [];
  private mode: PresentationMode = 'bench';
  private preset: LightingPreset | null = null;
  private backgroundOverride: BackgroundOption = 'preset';
  private environmentTexture: Texture | null = null;

  constructor(
    private readonly scene: Scene,
    textures: TextureLibrary,
    contactResolution = 512,
  ) {
    this.root.name = 'StudioStage';
    scene.fog = new Fog('#0b0c0e', 9, 28);

    // Distant floor gives depth under fog; never receives detail.
    const floorGeo = new PlaneGeometry(90, 90);
    const floorMat = new MeshStandardMaterial({ color: '#101113', roughness: 0.95, metalness: 0 });
    this.disposables.push(floorGeo, floorMat);
    this.floor = new Mesh(floorGeo, floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.95;
    this.root.add(this.floor);

    this.buildBench(textures);
    this.root.add(this.bench);

    const catcherGeo = new PlaneGeometry(40, 40);
    const catcherMat = new ShadowMaterial({ opacity: 0.4, depthWrite: false });
    this.disposables.push(catcherGeo, catcherMat);
    this.catcher = new Mesh(catcherGeo, catcherMat);
    this.catcher.name = 'ShadowCatcher';
    this.catcher.rotation.x = -Math.PI / 2;
    this.catcher.position.y = SURFACE_Y;
    this.catcher.receiveShadow = true;
    this.root.add(this.catcher);

    this.contact = new ContactShadows(contactResolution);
    this.contact.group.position.y = SURFACE_Y + 0.003;
    this.root.add(this.contact.group);

    scene.add(this.root);
    this.setMode('bench');
  }

  get presentationMode(): PresentationMode {
    return this.mode;
  }

  setMode(mode: PresentationMode): void {
    this.mode = mode;
    this.bench.visible = mode === 'bench';
    this.catcher.visible = mode === 'floating';
    this.floor.visible = mode === 'bench';
  }

  applyPreset(preset: LightingPreset): void {
    this.preset = preset;
    const fog = this.scene.fog as Fog;
    fog.color.set(preset.fog.color);
    fog.near = preset.fog.near;
    fog.far = preset.fog.far;
    this.catcher.material.opacity = preset.shadowOpacity;
    this.floor.material.color.set(preset.fog.color).multiplyScalar(1.1);
    this.refreshBackground();
  }

  /** Photography mode background override ('preset' restores the preset's). */
  setBackground(option: BackgroundOption, environment: Texture | null): void {
    this.backgroundOverride = option;
    this.environmentTexture = environment;
    this.refreshBackground();
  }

  setContactResolution(resolution: number): void {
    this.contact.setResolution(resolution);
  }

  /** Re-bake the contact shadow for an object occupying `box` (world space). */
  bakeContactShadow(renderer: WebGLRenderer, box: Box3 | null): void {
    if (!box || box.isEmpty()) {
      this.contact.visible = false;
      return;
    }
    this.contact.visible = true;
    const width = Math.max(box.max.x - box.min.x, 0.2) * 1.5 + 0.4;
    const depth = Math.max(box.max.z - box.min.z, 0.2) * 1.5 + 0.4;
    const centerX = (box.max.x + box.min.x) / 2;
    const centerZ = (box.max.z + box.min.z) / 2;
    this.contact.group.position.set(centerX, SURFACE_Y + 0.003, centerZ);
    // Objects higher above the surface cast fainter, softer shadows.
    const gap = Math.max(box.min.y - SURFACE_Y, 0);
    const height = Math.max(box.max.y - SURFACE_Y, 0.1);
    const opacity = (this.preset?.contactShadowOpacity ?? 0.7) * (this.mode === 'floating' ? 0.75 : 1);
    this.contact.configure(width, depth, height, opacity, gap > 0.05 ? 4.5 : 2.6);
    this.contact.update(renderer, this.scene);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    for (const t of this.backgrounds.values()) t.dispose();
    this.backgrounds.clear();
    this.contact.dispose();
    this.scene.remove(this.root);
    this.scene.background = null;
  }

  private refreshBackground(): void {
    const option = this.backgroundOverride;
    if (option === 'environment' && this.environmentTexture) {
      this.scene.background = this.environmentTexture;
      this.scene.backgroundBlurriness = 0.5;
      this.scene.backgroundIntensity = 0.6;
      return;
    }
    this.scene.backgroundBlurriness = 0;
    this.scene.backgroundIntensity = 1;
    const [inner, outer] =
      option === 'preset' || option === 'environment'
        ? [this.preset?.background.inner ?? '#17181b', this.preset?.background.outer ?? '#0a0b0c']
        : BACKGROUND_COLORS[option];
    const key = `${inner}|${outer}`;
    let texture = this.backgrounds.get(key);
    if (!texture) {
      texture = gradientTexture(inner, outer);
      this.backgrounds.set(key, texture);
    }
    this.scene.background = texture;
    // Fog blends the floor into the backdrop colour.
    (this.scene.fog as Fog).color.set(new Color(outer));
  }

  private buildBench(textures: TextureLibrary): void {
    this.bench.name = 'Workbench';
    const benchTex = textures.getRepeated('bench', 3);
    const topGeo = new RoundedBoxGeometry(7.2, 0.22, 4.2, 4, 0.03);
    const topMat = new MeshStandardMaterial({
      name: 'workbench_steel',
      color: '#34363a',
      metalness: 0.85,
      roughness: 0.62,
      roughnessMap: benchTex.roughness,
      normalMap: benchTex.normal,
      envMapIntensity: 0.7,
    });
    topMat.normalScale.set(0.35, 0.35);
    this.disposables.push(topGeo, topMat);
    const top = new Mesh(topGeo, topMat);
    top.name = 'BenchTop';
    top.position.y = SURFACE_Y - 0.11 - 0.006;
    top.receiveShadow = true;
    this.bench.add(top);

    // Matte inspection mat.
    const rubber = textures.getRepeated('rubber', 6);
    const matGeo = new RoundedBoxGeometry(5, 0.012, 2.8, 2, 0.006);
    const matMat = new MeshStandardMaterial({
      name: 'inspection_mat',
      color: '#17181a',
      roughness: 0.9,
      metalness: 0,
      normalMap: rubber.normal,
      envMapIntensity: 0.5,
    });
    matMat.normalScale.set(0.3, 0.3);
    this.disposables.push(matGeo, matMat);
    const mat = new Mesh(matGeo, matMat);
    mat.name = 'InspectionMat';
    mat.position.y = SURFACE_Y - 0.006;
    mat.receiveShadow = true;
    this.bench.add(mat);

    // Fine scale ticks along the mat's front edge (single draw call).
    const tickGeo = new BoxGeometry(0.008, 0.002, 1);
    const tickMat = new MeshStandardMaterial({ color: '#7d7a73', roughness: 0.6, metalness: 0.3 });
    this.disposables.push(tickGeo, tickMat);
    const count = 45;
    const ticks = new InstancedMesh(tickGeo, tickMat, count);
    ticks.name = 'ScaleTicks';
    const dummy = new Object3D();
    for (let i = 0; i < count; i++) {
      const len = i % 5 === 0 ? 0.12 : 0.06;
      dummy.position.set(-2.2 + i * 0.1, SURFACE_Y + 0.001, 1.75 - len / 2);
      dummy.scale.set(1, 1, len);
      dummy.updateMatrix();
      ticks.setMatrixAt(i, dummy.matrix);
    }
    ticks.instanceMatrix.needsUpdate = true;
    this.bench.add(ticks);
  }
}
