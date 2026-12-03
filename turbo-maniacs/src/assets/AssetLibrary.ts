import {
  AnimationClip,
  Box3,
  BufferGeometry,
  Group,
  Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  SkinnedMesh,
  Vector3,
} from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { parseManifest, type AssetEntry, type AssetManifest } from './manifest';
import { buildPlaceholder } from './placeholders';

export interface MeshPart {
  geometry: BufferGeometry;
  material: Material | Material[];
  matrix: Matrix4;
}

interface Template {
  root: Object3D;
  placeholder: boolean;
  skinned: boolean;
  parts: MeshPart[] | null;
  size: Vector3;
}

const box = new Box3();
const size = new Vector3();
const center = new Vector3();

/**
 * Loads Meshy-generated GLBs listed in the asset manifest, normalises them
 * (scale from the manifest "fit", origin at bottom-centre, nose along +Z) and
 * hands out clones. Missing or failed assets fall back to clearly-flagged
 * procedural placeholders, so the game always runs.
 */
export class AssetLibrary {
  manifest: AssetManifest = { version: 1, generatedAt: '', assets: [] };
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<string, Template>();
  private readonly pending = new Map<string, Promise<Template>>();
  private readonly clipCache = new Map<string, Promise<AnimationClip[]>>();
  readonly failures: { id: string; reason: string }[] = [];

  constructor(private readonly base = './') {
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  async init(): Promise<void> {
    try {
      const res = await fetch(`${this.base}assets/manifest.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.manifest = parseManifest(await res.json());
    } catch (err) {
      console.warn('[assets] manifest unavailable, using placeholders only', err);
      this.manifest = { version: 1, generatedAt: '', assets: [] };
    }
  }

  entry(id: string): AssetEntry | undefined {
    return this.manifest.assets.find((a) => a.id === id);
  }

  /** Load (once) every listed asset. Progress is reported as 0..1. */
  async preload(ids: string[], onProgress?: (p: number) => void): Promise<void> {
    const unique = [...new Set(ids)];
    let done = 0;
    await Promise.all(
      unique.map((id) =>
        this.load(id).finally(() => {
          done++;
          onProgress?.(done / unique.length);
        }),
      ),
    );
  }

  isLoaded(id: string): boolean {
    return this.templates.has(id);
  }

  isPlaceholder(id: string): boolean {
    return this.templates.get(id)?.placeholder ?? true;
  }

  load(id: string): Promise<Template> {
    const t = this.templates.get(id);
    if (t) return Promise.resolve(t);
    let p = this.pending.get(id);
    if (!p) {
      p = this.loadTemplate(id).then((tpl) => {
        this.templates.set(id, tpl);
        this.pending.delete(id);
        return tpl;
      });
      this.pending.set(id, p);
    }
    return p;
  }

  private async loadTemplate(id: string): Promise<Template> {
    const e = this.entry(id);
    if (!e || e.status !== 'generated' || !e.path) {
      return this.placeholderTemplate(id, e ? `asset ${e.status}` : 'not in manifest');
    }
    try {
      const gltf = await this.loader.loadAsync(this.base + e.path);
      return this.prepare(gltf, e);
    } catch (err) {
      return this.placeholderTemplate(id, err instanceof Error ? err.message : String(err));
    }
  }

  private placeholderTemplate(id: string, reason: string): Template {
    this.failures.push({ id, reason });
    const root = buildPlaceholder(id, this.entry(id));
    root.userData.placeholder = true;
    box.setFromObject(root);
    box.getSize(size);
    return { root, placeholder: true, skinned: false, parts: collectParts(root), size: size.clone() };
  }

  private prepare(gltf: GLTF, e: AssetEntry): Template {
    const inner = gltf.scene;
    let skinned = false;
    inner.traverse((o) => {
      if ((o as SkinnedMesh).isSkinnedMesh) skinned = true;
      const m = o as Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          const std = mat as MeshStandardMaterial;
          if (std.isMeshStandardMaterial) {
            // Meshy PBR can be very metallic; keep it readable under stylised lighting
            std.metalness = Math.min(std.metalness, 0.6);
            std.roughness = Math.max(std.roughness, 0.25);
            std.envMapIntensity = 0.9;
          }
        }
      }
    });
    // orientation: karts' long axis comes out along X; rotate the nose onto +Z
    const holder = new Group();
    holder.name = e.id;
    const pivot = new Group();
    pivot.add(inner);
    if (e.kind === 'kart-body') {
      const fwd = e.forward ?? '-x';
      pivot.rotation.y = fwd === '+x' ? -Math.PI / 2 : fwd === '-x' ? Math.PI / 2 : fwd === '-z' ? Math.PI : 0;
    }
    holder.add(pivot);
    holder.updateMatrixWorld(true);
    box.makeEmpty();
    expandPrecise(box, holder);
    box.getSize(size);
    box.getCenter(center);
    const dim =
      e.fit.axis === 'height' ? size.y : e.fit.axis === 'length' ? Math.max(size.x, size.z) : Math.max(size.x, size.y, size.z);
    const s = dim > 1e-6 ? e.fit.size / dim : 1;
    pivot.scale.setScalar(s);
    pivot.position.set(-center.x * s, -box.min.y * s, -center.z * s);
    holder.updateMatrixWorld(true);
    holder.userData.assetId = e.id;
    holder.userData.placeholder = false;
    holder.userData.animations = gltf.animations;
    return { root: holder, placeholder: false, skinned, parts: skinned ? null : collectParts(holder), size: size.clone().multiplyScalar(s) };
  }

  /** Synchronous clone of a loaded template (placeholder if it was never loaded). */
  instance(id: string): Object3D {
    let t = this.templates.get(id);
    if (!t) {
      t = this.placeholderTemplate(id, 'used before load');
      this.templates.set(id, t);
    }
    const obj = t.skinned ? cloneSkinned(t.root) : t.root.clone(true);
    obj.userData = { ...t.root.userData };
    return obj;
  }

  /** Mesh parts (geometry/material/matrix relative to the normalised root) for instancing. */
  parts(id: string): MeshPart[] {
    const t = this.templates.get(id);
    if (t?.parts) return t.parts;
    const ph = this.placeholderTemplate(id, 'used before load');
    this.templates.set(id, ph);
    return ph.parts ?? [];
  }

  size(id: string): Vector3 {
    return this.templates.get(id)?.size ?? new Vector3(1, 1, 1);
  }

  /** Animation clips stored in separate armature GLBs (Meshy rigging output). */
  clips(id: string): Promise<AnimationClip[]> {
    let p = this.clipCache.get(id);
    if (!p) {
      const e = this.entry(id);
      const files = e ? Object.entries(e.animations) : [];
      p = Promise.all(
        files.map(async ([name, path]) => {
          try {
            const g = await this.loader.loadAsync(this.base + path);
            const clip = g.animations[0];
            if (!clip) return null;
            clip.name = name;
            return clip;
          } catch {
            return null;
          }
        }),
      ).then((list) => list.filter((c): c is AnimationClip => c !== null));
      this.clipCache.set(id, p);
    }
    return p;
  }

  report(): { generated: number; placeholders: string[] } {
    const placeholders = [...this.templates.entries()].filter(([, t]) => t.placeholder).map(([id]) => id);
    return { generated: this.manifest.assets.filter((a) => a.status === 'generated').length, placeholders };
  }
}

function expandPrecise(target: Box3, root: Object3D): void {
  root.updateMatrixWorld(true);
  const tmp = new Box3();
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    if ((m as SkinnedMesh).isSkinnedMesh) {
      const sk = m as SkinnedMesh;
      sk.skeleton.update();
      sk.computeBoundingBox();
      tmp.copy(sk.boundingBox!).applyMatrix4(sk.matrixWorld);
    } else {
      m.geometry.computeBoundingBox();
      tmp.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld);
    }
    target.union(tmp);
  });
}

function collectParts(root: Object3D): MeshPart[] {
  root.updateMatrixWorld(true);
  const inv = new Matrix4().copy(root.matrixWorld).invert();
  const parts: MeshPart[] = [];
  root.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh && !(m as SkinnedMesh).isSkinnedMesh) {
      parts.push({ geometry: m.geometry, material: m.material, matrix: new Matrix4().multiplyMatrices(inv, m.matrixWorld) });
    }
  });
  return parts;
}
