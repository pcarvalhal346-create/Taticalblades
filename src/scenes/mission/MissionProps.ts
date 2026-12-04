import { Box3, Color, Group, Matrix4, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Quaternion, Vector3, type Material, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { disposeObject3D } from '../../assets/dispose';
import { PROP_MODELS } from '../../data/missionProps';
import type { PropPlacement } from '../../game/mission/level';
import { waveSlope } from './waterShading';

/** Beyond this distance (m) a small prop is not drawn: in the night fog it would be a few dark pixels. */
const DRAW_DISTANCE = 38;

interface Placed {
  object: Group;
  x: number;
  z: number;
  y: number;
  yaw: number;
  floats: boolean;
  phase: number;
}

const UP = new Vector3(0, 1, 0);
const N = new Vector3();
const Q = new Quaternion();
const SLOPE = { x: 0, y: 0 };

/**
 * Licensed set dressing for a mission (presentation only: it never collides
 * and the simulation never sees it). Each model is fetched once; every
 * placement is its own object sharing that geometry and material, so the
 * renderer culls props outside the view, and props far from the camera are
 * hidden. Models stream in after the level appears; a model that fails to
 * load is skipped (the level stays complete without it). Everything loaded
 * here is owned and disposed here; nothing goes through the inspection cache.
 */
export class MissionProps {
  readonly root = new Group();
  private readonly loaded: Group[] = [];
  private readonly ownMaterials: Material[] = [];
  private readonly placed: Placed[] = [];
  private disposed = false;

  constructor(
    private readonly placements: readonly PropPlacement[],
    private readonly baseUrl: string,
    private readonly onChange: () => void,
  ) {
    this.root.name = 'MissionProps';
  }

  /** Fetch every model in parallel; resolves when all have landed or failed. */
  async load(): Promise<void> {
    const byModel = new Map<string, PropPlacement[]>();
    for (const p of this.placements) {
      if (!PROP_MODELS[p.model]) continue;
      const list = byModel.get(p.model) ?? [];
      list.push(p);
      byModel.set(p.model, list);
    }
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    await Promise.all(
      [...byModel].map(async ([id, list]) => {
        const model = PROP_MODELS[id];
        try {
          const gltf = await loader.loadAsync(`${this.baseUrl}${model.path}`);
          if (this.disposed) return disposeObject3D(gltf.scene);
          this.place(gltf.scene, id, list);
          this.onChange();
        } catch (error) {
          console.warn(`[MissionProps] ${id} skipped:`, error instanceof Error ? error.message : error);
        }
        return undefined;
      }),
    );
  }

  private place(scene: Group, id: string, list: readonly PropPlacement[]): void {
    const model = PROP_MODELS[id];
    this.loaded.push(scene);
    scene.updateMatrixWorld(true);
    // Placement point = the model's base centre.
    const box = new Box3().setFromObject(scene);
    const offset = new Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    const parts: Array<{ mesh: Mesh; matrix: Matrix4 }> = [];
    scene.traverse((o) => {
      const part = o as Mesh;
      if (!part.isMesh) return;
      let material = part.material as Material;
      const glows = !!model.glow && material.name === model.glow.material;
      // Transmission (glass) makes three.js draw the whole scene again into a
      // buffer every frame: never in a mission. Clones only; the loaded
      // material stays as the file has it.
      const transmits = material instanceof MeshPhysicalMaterial && material.transmission > 0;
      if ((glows || transmits) && material instanceof MeshStandardMaterial) {
        const own = material.clone();
        if (own instanceof MeshPhysicalMaterial) own.transmission = 0;
        if (glows && model.glow) {
          own.emissive = new Color(model.glow.color);
          own.emissiveIntensity = model.glow.intensity;
        }
        this.ownMaterials.push(own);
        material = own;
      }
      const mesh = new Mesh(part.geometry, material);
      mesh.castShadow = false; // mission shadow maps are static and already drawn
      mesh.receiveShadow = true;
      parts.push({ mesh, matrix: new Matrix4().multiplyMatrices(offset, part.matrixWorld) });
    });
    for (const p of list) {
      const object = new Group();
      object.name = `prop:${id}`;
      for (const { mesh, matrix } of parts) {
        const m = mesh.clone();
        matrix.decompose(m.position, m.quaternion, m.scale);
        object.add(m);
      }
      object.position.set(p.x, p.y, p.z);
      object.rotation.y = p.yaw ?? 0;
      object.matrixAutoUpdate = !!model.floats;
      object.updateMatrix();
      for (const c of object.children) (c.matrixAutoUpdate = false), c.updateMatrix();
      this.placed.push({ object, x: p.x, z: p.z, y: p.y, yaw: p.yaw ?? 0, floats: !!model.floats, phase: (p.x * 0.37 + p.z * 0.61) % (Math.PI * 2) });
      this.root.add(object);
    }
  }

  /** Distance culling, and floating props riding the swell (the water shader's waves). */
  update(time: number, camera: Object3D, reduceMotion: boolean): void {
    const cx = camera.position.x;
    const cz = camera.position.z;
    for (const p of this.placed) {
      const visible = (p.x - cx) ** 2 + (p.z - cz) ** 2 < DRAW_DISTANCE * DRAW_DISTANCE;
      p.object.visible = visible;
      if (!visible || !p.floats || reduceMotion) continue;
      waveSlope(p.x, p.z, time, SLOPE);
      N.set(-SLOPE.x * 3, 1, -SLOPE.y * 3).normalize();
      p.object.quaternion.setFromUnitVectors(UP, N).multiply(Q.setFromAxisAngle(UP, p.yaw));
      p.object.position.y = p.y + Math.sin(time * 1.3 + p.phase) * 0.04;
    }
  }

  /** Triangles of every placed prop (before culling). */
  get triangles(): number {
    let n = 0;
    this.root.traverse((o) => {
      const g = (o as Mesh).isMesh ? (o as Mesh).geometry : null;
      if (g) n += (g.index?.count ?? g.attributes.position.count) / 3;
    });
    return n;
  }

  dispose(): void {
    this.disposed = true;
    for (const m of this.ownMaterials) m.dispose();
    // The loaded scenes own the geometry, materials and textures the instances share.
    for (const s of this.loaded) disposeObject3D(s);
    this.loaded.length = 0;
    this.placed.length = 0;
    this.root.removeFromParent();
  }
}
