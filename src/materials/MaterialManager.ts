import {
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Material,
  type Mesh,
  type Object3D,
  type Texture,
} from 'three';
import type { CosmeticVariant } from '../data/catalogTypes';
import type { MaterialPreset } from './MaterialPresets';
import type { TextureLibrary } from './TextureLibrary';

/** Texture slots shown in the inspector. */
export const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'clearcoatNormalMap',
] as const;
export type TextureSlot = (typeof TEXTURE_SLOTS)[number];

export interface MaterialUsage {
  mesh: Mesh;
  /** Index into a multi-material array, or -1 for a single material. */
  index: number;
}

export interface MaterialSlot {
  id: number;
  /** Original name, or a generated label when the file has none. */
  name: string;
  unnamed: boolean;
  original: Material;
  current: Material;
  usages: MaterialUsage[];
  /** False for unlit/basic materials that ignore PBR edits. */
  editable: boolean;
  edited: boolean;
  appliedPreset: string | null;
}

export interface MaterialEdit {
  color?: string;
  metalness?: number;
  roughness?: number;
  envMapIntensity?: number;
  normalScale?: number;
}

type Std = MeshStandardMaterial;
const isStandard = (m: Material): m is Std => (m as Std).isMeshStandardMaterial === true;

/** Promote a standard material to physical (needed for clearcoat), preserving all maps. */
export function toPhysical(source: Std): MeshPhysicalMaterial {
  if ((source as MeshPhysicalMaterial).isMeshPhysicalMaterial) return source as MeshPhysicalMaterial;
  const physical = new MeshPhysicalMaterial();
  MeshStandardMaterial.prototype.copy.call(physical, source);
  physical.defines = { STANDARD: '', PHYSICAL: '' };
  physical.name = source.name;
  return physical;
}

export function texturesOf(material: Material): Array<{ slot: TextureSlot; texture: Texture }> {
  const out: Array<{ slot: TextureSlot; texture: Texture }> = [];
  const record = material as unknown as Record<string, Texture | null | undefined>;
  for (const slot of TEXTURE_SLOTS) {
    const t = record[slot];
    if (t && t.isTexture) out.push({ slot, texture: t });
  }
  return out;
}

/**
 * Centralised, non-destructive material editing for the displayed model.
 *
 * On attach every material is cloned (textures stay shared), so edits never
 * touch the cached original glTF. Restoring re-clones the original. On
 * detach the original materials are put back and the clones are disposed
 * (their textures belong to the original asset or the TextureLibrary).
 */
export class MaterialManager {
  private slots: MaterialSlot[] = [];
  private onCreate: ((material: Material) => void) | null = null;

  constructor(private readonly textures: TextureLibrary | null) {}

  /** Called for every material clone created (used to install surface wear). */
  setMaterialHook(hook: ((material: Material) => void) | null): void {
    this.onCreate = hook;
  }

  get list(): readonly MaterialSlot[] {
    return this.slots;
  }

  get isAttached(): boolean {
    return this.slots.length > 0;
  }

  attach(root: Object3D): MaterialSlot[] {
    this.detach();
    const byOriginal = new Map<Material, MaterialSlot>();
    root.traverse((obj) => {
      const mesh = obj as Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      list.forEach((original, i) => {
        let slot = byOriginal.get(original);
        if (!slot) {
          const id = this.slots.length;
          const unnamed = !original.name?.trim();
          slot = {
            id,
            name: unnamed ? `Material ${id + 1}` : original.name,
            unnamed,
            original,
            current: this.cloneOf(original),
            usages: [],
            editable: isStandard(original),
            edited: false,
            appliedPreset: null,
          };
          byOriginal.set(original, slot);
          this.slots.push(slot);
        }
        slot.usages.push({ mesh, index: Array.isArray(mesh.material) ? i : -1 });
      });
    });
    for (const slot of this.slots) this.assign(slot, slot.current);
    return this.slots;
  }

  /** Put original materials back and free the clones. */
  detach(): void {
    for (const slot of this.slots) {
      this.assign(slot, slot.original);
      slot.current.dispose();
    }
    this.slots = [];
  }

  /** Re-run the creation hook on every current material (e.g. after enabling wear). */
  forEachCurrent(fn: (material: Material, slot: MaterialSlot) => void): void {
    for (const slot of this.slots) fn(slot.current, slot);
  }

  edit(slotId: number, edit: MaterialEdit): void {
    const slot = this.slots[slotId];
    if (!slot || !isStandard(slot.current)) return;
    const m = slot.current;
    if (edit.color !== undefined) m.color.set(edit.color);
    if (edit.metalness !== undefined) m.metalness = clamp01(edit.metalness);
    if (edit.roughness !== undefined) m.roughness = clamp01(edit.roughness);
    if (edit.envMapIntensity !== undefined) m.envMapIntensity = Math.max(0, edit.envMapIntensity);
    if (edit.normalScale !== undefined) {
      const signY = Math.sign((slot.original as Std).normalScale?.y ?? 1) || 1;
      m.normalScale.set(edit.normalScale, edit.normalScale * signY);
    }
    slot.edited = true;
  }

  /**
   * Apply a visual preset. With `keepTextures` (default) imported maps are
   * preserved and procedural detail is only added where a map is missing.
   */
  applyPreset(slotId: number | 'all', preset: MaterialPreset, options: { keepTextures?: boolean } = {}): number {
    const keep = options.keepTextures ?? true;
    const targets = slotId === 'all' ? this.slots : this.slots.filter((s) => s.id === slotId);
    let applied = 0;
    for (const slot of targets) {
      if (!slot.editable) continue;
      let m = slot.current as Std;
      if (preset.clearcoat && !(m as MeshPhysicalMaterial).isMeshPhysicalMaterial) {
        const physical = toPhysical(m);
        this.replaceCurrent(slot, physical);
        m = physical;
      }
      m.color.set(preset.color);
      m.metalness = preset.metalness;
      m.roughness = preset.roughness;
      if (preset.envMapIntensity !== undefined) m.envMapIntensity = preset.envMapIntensity;
      if ((m as MeshPhysicalMaterial).isMeshPhysicalMaterial) {
        const p = m as MeshPhysicalMaterial;
        p.clearcoat = preset.clearcoat ?? 0;
        p.clearcoatRoughness = preset.clearcoatRoughness ?? 0.1;
      }

      const pattern = preset.pattern && this.textures ? this.textures.getRepeated(preset.pattern, preset.repeat ?? 1) : null;
      if (!keep) {
        m.map = pattern?.color && preset.usesColorMap ? pattern.color : null;
        m.normalMap = pattern?.normal ?? null;
        m.roughnessMap = pattern?.roughness ?? null;
        m.metalnessMap = null;
        m.emissiveMap = null;
        m.emissive.setRGB(0, 0, 0);
      } else if (pattern) {
        if (!m.normalMap) m.normalMap = pattern.normal;
        if (!m.roughnessMap) m.roughnessMap = pattern.roughness;
        if (!m.map && preset.usesColorMap && pattern.color) m.map = pattern.color;
      }
      if (pattern && m.normalMap === pattern.normal) {
        const s = preset.normalScale ?? 0.5;
        m.normalScale.set(s, s);
      }
      if (keep && preset.usesColorMap && m.map && m.map !== pattern?.color) {
        // Imported colour texture kept: avoid tinting it with the preset's white.
        m.color.set('#ffffff');
      }
      m.needsUpdate = true;
      slot.edited = true;
      slot.appliedPreset = preset.id;
      applied++;
    }
    return applied;
  }

  /** Apply catalog cosmetic variant overrides (null = originals). Returns materials changed. */
  applyVariant(variant: CosmeticVariant | null): number {
    this.restoreAll();
    if (!variant) return 0;
    let changed = 0;
    for (const slot of this.slots) {
      const overrides = variant.overrides.filter(
        (o) => o.materialMatch === '*' || slot.original.name.toLowerCase().includes(o.materialMatch.toLowerCase()),
      );
      if (!overrides.length || !slot.editable) continue;
      for (const o of overrides) this.edit(slot.id, { color: o.color, metalness: o.metalness, roughness: o.roughness });
      changed++;
    }
    return changed;
  }

  restore(slotId: number): void {
    const slot = this.slots[slotId];
    if (!slot) return;
    this.replaceCurrent(slot, this.cloneOf(slot.original));
    slot.edited = false;
    slot.appliedPreset = null;
  }

  restoreAll(): void {
    for (const slot of this.slots) if (slot.edited) this.restore(slot.id);
  }

  private cloneOf(material: Material): Material {
    const clone = material.clone();
    clone.userData = { ...material.userData, tbClone: true };
    this.onCreate?.(clone);
    return clone;
  }

  private replaceCurrent(slot: MaterialSlot, next: Material): void {
    if (next !== slot.current) {
      const previous = slot.current;
      if (!next.userData.tbClone) {
        next.userData = { ...next.userData, tbClone: true };
        this.onCreate?.(next);
      }
      slot.current = next;
      this.assign(slot, next);
      previous.dispose();
    }
  }

  private assign(slot: MaterialSlot, material: Material): void {
    for (const { mesh, index } of slot.usages) {
      if (index < 0) mesh.material = material;
      else (mesh.material as Material[])[index] = material;
    }
  }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

