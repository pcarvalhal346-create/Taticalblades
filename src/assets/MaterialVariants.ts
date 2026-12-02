import { Color, type Material, type Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import type { CosmeticVariant } from '../data/catalogTypes';
import { materialsOf } from './dispose';

interface OriginalValues {
  color: number;
  metalness: number;
  roughness: number;
}

const KEY = '__tbOriginal';

function standardMaterials(root: Object3D): MeshStandardMaterial[] {
  const out = new Set<MeshStandardMaterial>();
  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh) return;
    for (const m of materialsOf(mesh) as Array<Material & Partial<MeshStandardMaterial>>) {
      if (m.isMeshStandardMaterial) out.add(m as MeshStandardMaterial);
    }
  });
  return [...out];
}

function matches(material: Material, pattern: string): boolean {
  return pattern === '*' || material.name.toLowerCase().includes(pattern.toLowerCase());
}

/**
 * Applies a cosmetic variant as material parameter overrides. Original
 * values are remembered on first touch so variants can be switched freely
 * and reverted with `variant = null`. Returns how many materials changed.
 */
export function applyCosmeticVariant(root: Object3D, variant: CosmeticVariant | null): number {
  const materials = standardMaterials(root);

  for (const m of materials) {
    const original = m.userData[KEY] as OriginalValues | undefined;
    if (original) {
      m.color.setHex(original.color);
      m.metalness = original.metalness;
      m.roughness = original.roughness;
    }
  }
  if (!variant) return 0;

  let changed = 0;
  const color = new Color();
  for (const m of materials) {
    let touched = false;
    for (const o of variant.overrides) {
      if (!matches(m, o.materialMatch)) continue;
      if (!m.userData[KEY]) {
        m.userData[KEY] = { color: m.color.getHex(), metalness: m.metalness, roughness: m.roughness } satisfies OriginalValues;
      }
      if (o.color) m.color.copy(color.set(o.color));
      if (o.metalness !== undefined) m.metalness = o.metalness;
      if (o.roughness !== undefined) m.roughness = o.roughness;
      touched = true;
    }
    if (touched) changed++;
  }
  return changed;
}
