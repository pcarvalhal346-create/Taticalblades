import type { BufferGeometry, Material, Mesh, Object3D, Texture } from 'three';

/** Every Texture referenced by a material (map, normalMap, roughnessMap, …). */
export function collectMaterialTextures(material: Material, into: Set<Texture> = new Set()): Set<Texture> {
  for (const value of Object.values(material)) {
    if (value && typeof value === 'object' && (value as Texture).isTexture) into.add(value as Texture);
  }
  return into;
}

export function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

/** Free all GPU resources owned by a subtree. Shared resources are disposed once. */
export function disposeObject3D(root: Object3D): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();

  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh && !(obj as { isPoints?: boolean }).isPoints && !(obj as { isLine?: boolean }).isLine) return;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material) for (const m of materialsOf(mesh)) materials.add(m);
  });

  for (const m of materials) collectMaterialTextures(m, textures);
  for (const t of textures) {
    t.dispose();
    // ImageBitmaps hold decoded pixels outside the GPU; release them too.
    const image = t.image as { close?: () => void } | undefined;
    if (image && typeof image.close === 'function') image.close();
  }
  for (const m of materials) m.dispose();
  for (const g of geometries) g.dispose();
  root.removeFromParent();
}
