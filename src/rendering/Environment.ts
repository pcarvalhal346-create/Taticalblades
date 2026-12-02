import {
  BackSide,
  BoxGeometry,
  CanvasTexture,
  Color,
  Fog,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Scene colour palette — kept here so lighting and UI can agree. */
export const ENV_COLORS = {
  background: new Color('#0b0c0e'),
  floor: new Color('#111214'),
  plate: new Color('#2a2c2f'),
  mat: new Color('#151618'),
  ticks: new Color('#7d7a73'),
} as const;

/** Top surface height of the presentation mat (world units). */
export const PRESENTATION_SURFACE_Y = 0.006;

/**
 * Builds a dark "studio" used only to generate the reflection map:
 * a near-black room with a few large soft panels. Metal surfaces pick up
 * these as clean, believable highlights (product-photography style).
 */
function buildStudioScene(): Scene {
  const studio = new Scene();
  const room = new Mesh(
    new BoxGeometry(20, 10, 20),
    new MeshBasicMaterial({ color: new Color('#1a1b1d'), side: BackSide }),
  );
  room.position.y = 4;
  studio.add(room);

  const panel = (w: number, h: number, intensity: number, tint: string): Mesh => {
    const mat = new MeshBasicMaterial({ color: new Color(tint).multiplyScalar(intensity) });
    return new Mesh(new PlaneGeometry(w, h), mat);
  };

  // Large overhead softbox.
  const top = panel(8, 4, 3.2, '#fff6ea');
  top.position.set(0, 8.9, 1);
  top.rotation.x = Math.PI / 2;
  studio.add(top);

  // Vertical strip lights on both sides give long highlights on blades.
  const left = panel(1.2, 6, 2.4, '#eef2ff');
  left.position.set(-9.9, 4, 0);
  left.rotation.y = Math.PI / 2;
  studio.add(left);

  const right = panel(1.2, 6, 1.6, '#fff1e0');
  right.position.set(9.9, 4, -2);
  right.rotation.y = -Math.PI / 2;
  studio.add(right);

  // Low frontal card for gentle fill reflections.
  const front = panel(10, 1.5, 0.6, '#ffffff');
  front.position.set(0, 2, 9.9);
  front.rotation.y = Math.PI;
  studio.add(front);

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

/** Horizontal brushed-metal streaks used as a roughness map. */
function createBrushedTexture(size = 512): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgb(118,118,118)';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i++) {
    const y = Math.random() * size;
    const len = 40 + Math.random() * size;
    const x = Math.random() * size - len / 2;
    const v = 90 + Math.floor(Math.random() * 70);
    ctx.strokeStyle = `rgba(${v},${v},${v},${0.15 + Math.random() * 0.25})`;
    ctx.lineWidth = Math.random() < 0.85 ? 1 : 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (Math.random() - 0.5) * 1.5);
    ctx.stroke();
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  return texture;
}

/** Soft radial falloff used for the baked contact shadow. */
function createContactShadowTexture(size = 128): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.55)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * Inspection-bench environment: reflection map, background, fog, floor,
 * metallic presentation plate with mat, and a baked contact shadow.
 */
export class InspectionEnvironment {
  readonly root = new Group();
  readonly contactShadow: Mesh<PlaneGeometry, MeshBasicMaterial>;

  private envTarget: WebGLRenderTarget | null = null;
  private readonly textures: Texture[] = [];
  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor(
    private readonly scene: Scene,
    private readonly renderer: WebGLRenderer,
  ) {
    this.root.name = 'InspectionEnvironment';
    scene.background = ENV_COLORS.background;
    scene.fog = new Fog(ENV_COLORS.background, 9, 26);

    this.buildFloor();
    this.buildPlate();

    const shadowTexture = createContactShadowTexture();
    this.textures.push(shadowTexture);
    const shadowGeo = new PlaneGeometry(1, 1);
    const shadowMat = new MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      depthWrite: false,
      color: 0x000000,
      opacity: 0.5,
    });
    this.disposables.push(shadowGeo, shadowMat);
    this.contactShadow = new Mesh(shadowGeo, shadowMat);
    this.contactShadow.name = 'ContactShadow';
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = PRESENTATION_SURFACE_Y + 0.002;
    this.contactShadow.renderOrder = 1;
    this.contactShadow.visible = false;
    this.root.add(this.contactShadow);

    scene.add(this.root);
    this.generateEnvironmentMap();
  }

  setEnvironmentIntensity(intensity: number): void {
    this.scene.environmentIntensity = intensity;
  }

  /** Size the baked contact shadow to a model footprint (world units). */
  fitContactShadow(width: number, depth: number, opacity: number): void {
    this.contactShadow.visible = width > 0 && depth > 0;
    this.contactShadow.scale.set(Math.max(width * 1.35, 0.2), Math.max(depth * 1.6, 0.2), 1);
    this.contactShadow.material.opacity = opacity;
  }

  /** PMREM render targets live on the GPU and must be rebuilt after context loss. */
  generateEnvironmentMap(): void {
    this.envTarget?.dispose();
    const pmrem = new PMREMGenerator(this.renderer);
    const studio = buildStudioScene();
    this.envTarget = pmrem.fromScene(studio, 0.02);
    this.scene.environment = this.envTarget.texture;
    disposeScene(studio);
    pmrem.dispose();
  }

  dispose(): void {
    this.envTarget?.dispose();
    this.envTarget = null;
    for (const texture of this.textures) texture.dispose();
    for (const d of this.disposables) d.dispose();
    this.scene.remove(this.root);
    this.scene.environment = null;
  }

  private buildFloor(): void {
    const geo = new PlaneGeometry(80, 80);
    const mat = new MeshStandardMaterial({ color: ENV_COLORS.floor, roughness: 0.92, metalness: 0 });
    this.disposables.push(geo, mat);
    const floor = new Mesh(geo, mat);
    floor.name = 'Floor';
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.95;
    this.root.add(floor);
  }

  private buildPlate(): void {
    const brushed = createBrushedTexture();
    brushed.repeat.set(1.5, 3);
    this.textures.push(brushed);

    // Heavy machined steel plate.
    const plateGeo = new RoundedBoxGeometry(5.6, 0.16, 3.4, 4, 0.05);
    const plateMat = new MeshStandardMaterial({
      name: 'bench_plate',
      color: ENV_COLORS.plate,
      metalness: 0.92,
      roughness: 0.42,
      roughnessMap: brushed,
    });
    this.disposables.push(plateGeo, plateMat);
    const plate = new Mesh(plateGeo, plateMat);
    plate.name = 'PresentationPlate';
    plate.position.y = -0.08;
    plate.receiveShadow = true;
    this.root.add(plate);

    // Matte inspection mat set into the plate — gives the object contrast.
    const matGeo = new RoundedBoxGeometry(4.6, 0.012, 2.5, 2, 0.006);
    const matMat = new MeshStandardMaterial({ name: 'bench_mat', color: ENV_COLORS.mat, roughness: 0.86, metalness: 0 });
    this.disposables.push(matGeo, matMat);
    const mat = new Mesh(matGeo, matMat);
    mat.name = 'InspectionMat';
    mat.position.y = PRESENTATION_SURFACE_Y - 0.006;
    mat.receiveShadow = true;
    this.root.add(mat);

    // Fine measurement ticks along the plate's front edge (one draw call).
    const tickGeo = new BoxGeometry(0.008, 0.002, 1);
    const tickMat = new MeshStandardMaterial({ color: ENV_COLORS.ticks, roughness: 0.6, metalness: 0.3 });
    this.disposables.push(tickGeo, tickMat);
    const count = 41;
    const ticks = new InstancedMesh(tickGeo, tickMat, count);
    ticks.name = 'ScaleTicks';
    const dummy = new Object3D();
    for (let i = 0; i < count; i++) {
      const major = i % 5 === 0;
      const len = major ? 0.12 : 0.06;
      dummy.position.set(-2.0 + i * 0.1, 0.001, 1.6 - len / 2);
      dummy.scale.set(1, 1, len);
      dummy.updateMatrix();
      ticks.setMatrixAt(i, dummy.matrix);
    }
    ticks.instanceMatrix.needsUpdate = true;
    this.root.add(ticks);
  }
}
