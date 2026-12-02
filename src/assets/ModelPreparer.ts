import {
  Box3,
  Euler,
  Group,
  Matrix4,
  Quaternion,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Material,
  type Mesh,
  type Object3D,
  type Texture,
} from 'three';
import { collectMaterialTextures, materialsOf } from './dispose';

export interface ModelStats {
  meshes: number;
  triangles: number;
  vertices: number;
  materials: number;
  textures: number;
  /** Bounding-box size in the file's own units (glTF: metres), after orientation. */
  sourceSize: [number, number, number];
}

export interface PreparedModel {
  /** Place this in the scene. Its origin is the visual centre of the model. */
  pivot: Group;
  /** The original model root (untouched transform). */
  root: Object3D;
  stats: ModelStats;
  /** World-space size after normalisation (pivot unscaled). */
  size: Vector3;
  /** Bounding sphere around the pivot origin. */
  radius: number;
  /** Unique textures, for anisotropy updates. */
  textures: Texture[];
  /** Remove the wrappers and return `root` to its untouched state. */
  detach(): void;
}

export interface PrepareOptions {
  /** Largest dimension in world units after normalisation. */
  displaySize: number;
  /** Euler rotation (degrees) applied after auto-orientation. */
  rotationDeg?: [number, number, number];
  /** Longest axis → X, thinnest → Z. */
  autoOrient?: boolean;
  /** 'bounds' centres the bounding box on the pivot; 'origin' keeps the file origin. */
  centerMode?: 'bounds' | 'origin';
}

/** Triangle count of one geometry, respecting index and draw range. */
export function countTriangles(geometry: BufferGeometry): number {
  const count = geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0);
  const ranged = Number.isFinite(geometry.drawRange.count) ? Math.min(count, geometry.drawRange.count) : count;
  return Math.floor(ranged / 3);
}

/**
 * Rotation that maps the longest bounding-box axis to X (horizontal) and the
 * thinnest to Z (towards the camera), so a blade is shown in side profile.
 * Returns null when the model already has that orientation.
 */
export function computeAutoOrientation(size: Vector3): Quaternion | null {
  const dims = [size.x, size.y, size.z];
  const order = [0, 1, 2].sort((a, b) => dims[b] - dims[a]); // longest → thinnest
  const [longest, middle, thinnest] = order;
  if (longest === 0 && thinnest === 2) return null;
  // Ignore near-cubic objects: there is no meaningful "long" axis.
  if (dims[longest] < dims[middle] * 1.15 && dims[middle] < dims[thinnest] * 1.15) return null;

  const axis = (i: number) => new Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0);
  const rowX = axis(longest);
  const rowY = axis(middle);
  const rowZ = axis(thinnest);
  // Rows of R are the source axes, so R * source_axis = target axis.
  const m = new Matrix4().set(
    rowX.x, rowX.y, rowX.z, 0,
    rowY.x, rowY.y, rowY.z, 0,
    rowZ.x, rowZ.y, rowZ.z, 0,
    0, 0, 0, 1,
  );
  if (m.determinant() < 0) {
    // Keep a proper rotation (no mirroring): flip the depth axis.
    m.set(
      rowX.x, rowX.y, rowX.z, 0,
      rowY.x, rowY.y, rowY.z, 0,
      -rowZ.x, -rowZ.y, -rowZ.z, 0,
      0, 0, 0, 1,
    );
  }
  return new Quaternion().setFromRotationMatrix(m);
}

/**
 * Normalises any glTF scene for display: orientation, centring, uniform
 * scale, shadows, missing normals and statistics. Makes no assumptions
 * about node names or topology (Meshy exports are usually a single mesh).
 */
export function prepareModel(root: Object3D, options: PrepareOptions): PreparedModel {
  const meshes: Mesh[] = [];
  const materials = new Set<Material>();
  let triangles = 0;
  let vertices = 0;

  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh) return;
    meshes.push(mesh);
    const geometry = mesh.geometry;
    if (!geometry.attributes.normal && geometry.attributes.position) geometry.computeVertexNormals();
    const instances = (mesh as Mesh & { isInstancedMesh?: boolean; count?: number }).isInstancedMesh
      ? ((mesh as unknown as { count: number }).count ?? 1)
      : 1;
    triangles += countTriangles(geometry) * instances;
    vertices += (geometry.attributes.position?.count ?? 0) * instances;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (const m of materialsOf(mesh)) materials.add(m);
  });

  const textures = new Set<Texture>();
  for (const m of materials) collectMaterialTextures(m, textures);

  // Wrapper chain: pivot > scaler > centerer > orienter > root
  const pivot = new Group();
  pivot.name = 'DisplayPivot';
  const scaler = new Group();
  const centerer = new Group();
  const orienter = new Group();
  pivot.add(scaler);
  scaler.add(centerer);
  centerer.add(orienter);
  const previousParent = root.parent;
  orienter.add(root);

  const box = new Box3();
  const size = new Vector3();
  const center = new Vector3();

  pivot.updateMatrixWorld(true);
  box.setFromObject(orienter);
  if (box.isEmpty()) {
    // Nothing renderable; keep a sane unit box so framing still works.
    box.set(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5));
  }
  box.getSize(size);

  if (options.autoOrient) {
    const q = computeAutoOrientation(size);
    if (q) orienter.quaternion.copy(q);
  }
  if (options.rotationDeg && options.rotationDeg.some((d) => d !== 0)) {
    const [x, y, z] = options.rotationDeg.map((d) => (d * Math.PI) / 180);
    // Manual correction is applied on top of auto-orientation (world axes).
    const manual = new Quaternion().setFromEuler(new Euler(x, y, z, 'XYZ'));
    orienter.quaternion.premultiply(manual);
  }

  pivot.updateMatrixWorld(true);
  box.setFromObject(orienter);
  if (box.isEmpty()) box.set(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5));
  box.getSize(size);
  box.getCenter(center);
  if (options.centerMode !== 'origin') centerer.position.copy(center).negate();

  const maxDim = Math.max(size.x, size.y, size.z, 1e-6);
  const scale = options.displaySize / maxDim;
  scaler.scale.setScalar(scale);
  pivot.updateMatrixWorld(true);

  const worldSize = size.clone().multiplyScalar(scale);
  const sphere = new Sphere();
  box.setFromObject(pivot).getBoundingSphere(sphere);

  return {
    pivot,
    root,
    size: worldSize,
    radius: sphere.radius,
    textures: [...textures],
    stats: {
      meshes: meshes.length,
      triangles,
      vertices,
      materials: materials.size,
      textures: textures.size,
      sourceSize: [size.x, size.y, size.z],
    },
    detach() {
      root.removeFromParent();
      if (previousParent) previousParent.add(root);
      pivot.removeFromParent();
    },
  };
}
