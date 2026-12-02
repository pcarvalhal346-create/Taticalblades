import { Box3, Vector3, type BufferGeometry, type Material, type Mesh, type Object3D, type Texture } from 'three';
import { collectMaterialTextures, materialsOf } from './dispose';
import { countTriangles } from './ModelPreparer';

/** Configurable budgets — guidance, never hard rejection limits. */
export interface AssetBudget {
  label: string;
  trianglesTarget: [number, number];
  trianglesWarn: number;
  maxTextureSize: number;
  fileSizeWarnBytes: number;
  materialsWarn: number;
  drawCallsWarn: number;
  textureMemoryWarnBytes: number;
}

export const ASSET_BUDGETS = {
  primary: {
    label: 'Primary inspection asset',
    trianglesTarget: [10_000, 25_000],
    trianglesWarn: 60_000,
    maxTextureSize: 2048,
    fileSizeWarnBytes: 5 * 1024 * 1024,
    materialsWarn: 4,
    drawCallsWarn: 8,
    textureMemoryWarnBytes: 64 * 1024 * 1024,
  },
  secondary: {
    label: 'Secondary workshop asset',
    trianglesTarget: [500, 8_000],
    trianglesWarn: 15_000,
    maxTextureSize: 1024,
    fileSizeWarnBytes: 2 * 1024 * 1024,
    materialsWarn: 2,
    drawCallsWarn: 3,
    textureMemoryWarnBytes: 16 * 1024 * 1024,
  },
} as const satisfies Record<string, AssetBudget>;

export type IssueSeverity = 'info' | 'warning' | 'error';

export interface AssetIssue {
  severity: IssueSeverity;
  code: string;
  message: string;
}

export interface TextureInfo {
  name: string;
  slots: string[];
  width: number;
  height: number;
  /** Estimated GPU memory including mipmaps. */
  bytes: number;
  compressed: boolean;
}

export interface AssetReport {
  fileName: string;
  fileSize: number;
  triangles: number;
  vertices: number;
  meshes: number;
  drawCalls: number;
  materials: number;
  materialNames: string[];
  textures: TextureInfo[];
  textureMemoryBytes: number;
  maxTextureSize: number;
  /** Bounding box size in file units (glTF: metres). */
  boundsSize: [number, number, number];
  nodes: number;
  animations: number;
  extensionsUsed: string[];
  issues: AssetIssue[];
}

/** Extensions three.js GLTFLoader (as configured here) understands. */
export const SUPPORTED_EXTENSIONS = new Set([
  'KHR_draco_mesh_compression',
  'EXT_meshopt_compression',
  'KHR_meshopt_compression',
  'KHR_texture_basisu',
  'KHR_texture_transform',
  'KHR_texture_webp',
  'EXT_texture_webp',
  'EXT_texture_avif',
  'KHR_materials_unlit',
  'KHR_materials_clearcoat',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_volume',
  'KHR_materials_sheen',
  'KHR_materials_iridescence',
  'KHR_materials_anisotropy',
  'KHR_materials_emissive_strength',
  'KHR_materials_dispersion',
  'KHR_materials_bump',
  'KHR_mesh_quantization',
  'KHR_lights_punctual',
  'EXT_mesh_gpu_instancing',
  'KHR_animation_pointer',
  'KHR_materials_variants',
]);

export interface AnalyzableGltf {
  scene: Object3D;
  animations?: unknown[];
  parser?: { json?: { extensionsUsed?: string[]; extensionsRequired?: string[]; nodes?: unknown[] } };
}

function textureSize(texture: Texture): { width: number; height: number; bytes: number; compressed: boolean } {
  const t = texture as Texture & { isCompressedTexture?: boolean; mipmaps?: Array<{ data?: ArrayBufferView }> };
  const image = texture.image as { width?: number; height?: number } | undefined;
  const width = image?.width ?? 0;
  const height = image?.height ?? 0;
  if (t.isCompressedTexture) {
    const bytes = (t.mipmaps ?? []).reduce((sum, m) => sum + (m.data?.byteLength ?? 0), 0);
    return { width, height, bytes: bytes || Math.round(width * height * 1.33), compressed: true };
  }
  return { width, height, bytes: Math.round(width * height * 4 * 1.33), compressed: false };
}

const isPowerOfTwo = (n: number) => n > 0 && (n & (n - 1)) === 0;
const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;

/**
 * Inspects a parsed glTF *before* it is modified for display and reports
 * statistics plus quality/performance issues. Purely read-only.
 */
export function analyzeGltf(
  gltf: AnalyzableGltf,
  options: { fileName: string; fileSize: number; budget?: AssetBudget },
): AssetReport {
  const budget = options.budget ?? ASSET_BUDGETS.primary;
  const issues: AssetIssue[] = [];
  const add = (severity: IssueSeverity, code: string, message: string) => issues.push({ severity, code, message });

  let triangles = 0;
  let vertices = 0;
  let meshes = 0;
  let drawCalls = 0;
  let nodes = 0;
  let missingNormals = 0;
  let missingUvWithTextures = 0;
  let invalidGroups = 0;
  let missingMaterial = 0;
  let unlit = 0;
  let emissive = 0;
  let skinned = 0;
  let morph = 0;
  const materials = new Set<Material>();
  const textureSlots = new Map<Texture, Set<string>>();

  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((obj) => {
    nodes++;
    const mesh = obj as Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    const geometry = mesh.geometry as BufferGeometry;
    triangles += countTriangles(geometry);
    vertices += geometry.attributes.position?.count ?? 0;
    if (!geometry.attributes.normal) missingNormals++;
    if ((mesh as Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh) skinned++;
    if (geometry.morphAttributes && Object.keys(geometry.morphAttributes).length) morph++;
    if (!mesh.material) {
      missingMaterial++;
      drawCalls++;
      return;
    }
    const list = materialsOf(mesh);
    drawCalls += Array.isArray(mesh.material) ? Math.max(geometry.groups.length, 1) : 1;
    if (Array.isArray(mesh.material)) {
      for (const g of geometry.groups) if (g.materialIndex === undefined || !list[g.materialIndex]) invalidGroups++;
    }
    for (const m of list) {
      if (!m) {
        missingMaterial++;
        continue;
      }
      materials.add(m);
      const tex = collectMaterialTextures(m);
      if (tex.size && !geometry.attributes.uv) missingUvWithTextures++;
      if ((m as Material & { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial) unlit++;
      const e = (m as Material & { emissive?: { r: number; g: number; b: number }; emissiveMap?: Texture | null });
      if (e.emissiveMap || (e.emissive && e.emissive.r + e.emissive.g + e.emissive.b > 0.05)) emissive++;
      for (const [key, value] of Object.entries(m)) {
        if (value && typeof value === 'object' && (value as Texture).isTexture) {
          const set = textureSlots.get(value as Texture) ?? new Set<string>();
          set.add(key);
          textureSlots.set(value as Texture, set);
        }
      }
    }
  });

  const textures: TextureInfo[] = [];
  let textureMemoryBytes = 0;
  let maxTextureSize = 0;
  let missingImages = 0;
  for (const [texture, slots] of textureSlots) {
    const size = textureSize(texture);
    if (!size.width || !size.height) missingImages++;
    textureMemoryBytes += size.bytes;
    maxTextureSize = Math.max(maxTextureSize, size.width, size.height);
    textures.push({ name: texture.name || '(unnamed)', slots: [...slots], ...size });
  }

  const box = new Box3().setFromObject(gltf.scene);
  const boundsSize = box.isEmpty() ? new Vector3() : box.getSize(new Vector3());
  const extensionsUsed = gltf.parser?.json?.extensionsUsed ?? [];
  const extensionsRequired = gltf.parser?.json?.extensionsRequired ?? [];

  // ---- Issues
  if (meshes === 0) add('error', 'no-meshes', 'The file contains no meshes.');
  if (missingMaterial) add('error', 'missing-material', `${missingMaterial} mesh primitive(s) have no material assigned.`);
  if (invalidGroups) add('error', 'invalid-material-index', `${invalidGroups} geometry group(s) reference a missing material slot.`);
  if (missingImages) add('error', 'missing-texture', `${missingImages} texture(s) have no image data (missing or failed to decode).`);
  for (const ext of extensionsRequired) {
    if (!SUPPORTED_EXTENSIONS.has(ext)) add('error', 'unsupported-required-extension', `Required extension ${ext} is not supported.`);
  }
  for (const ext of extensionsUsed) {
    if (!SUPPORTED_EXTENSIONS.has(ext) && !extensionsRequired.includes(ext)) {
      add('warning', 'unsupported-extension', `Extension ${ext} is not supported and will be ignored.`);
    }
  }
  if (missingNormals) add('warning', 'missing-normals', `${missingNormals} mesh(es) have no normals; smooth normals are generated for display.`);
  if (missingUvWithTextures) add('warning', 'missing-uvs', `${missingUvWithTextures} textured mesh(es) have no UV coordinates; textures cannot display.`);
  if (triangles > budget.trianglesWarn) {
    add('warning', 'triangles-high', `${triangles.toLocaleString('en-US')} triangles — well above the ${budget.label.toLowerCase()} target (${budget.trianglesTarget[0].toLocaleString('en-US')}–${budget.trianglesTarget[1].toLocaleString('en-US')}). May be slow on phones.`);
  } else if (triangles > budget.trianglesTarget[1]) {
    add('info', 'triangles-above-target', `${triangles.toLocaleString('en-US')} triangles — above the ${budget.trianglesTarget[1].toLocaleString('en-US')} target. Fine on capable devices.`);
  }
  if (options.fileSize > budget.fileSizeWarnBytes) {
    add('warning', 'file-large', `File is ${mb(options.fileSize)} (target < ${mb(budget.fileSizeWarnBytes)}).`);
  }
  if (maxTextureSize > budget.maxTextureSize) {
    add('warning', 'texture-large', `Largest texture is ${maxTextureSize}px (target ≤ ${budget.maxTextureSize}px).`);
  }
  if (textureMemoryBytes > budget.textureMemoryWarnBytes) {
    add('warning', 'texture-memory', `Estimated texture memory ${mb(textureMemoryBytes)} (target < ${mb(budget.textureMemoryWarnBytes)}).`);
  }
  const npot = textures.filter((t) => t.width && (!isPowerOfTwo(t.width) || !isPowerOfTwo(t.height)));
  if (npot.length) add('info', 'texture-npot', `${npot.length} texture(s) are not power-of-two sized.`);
  if (materials.size > budget.materialsWarn) add('warning', 'materials-many', `${materials.size} materials (target ≤ ${budget.materialsWarn}); each adds draw calls.`);
  if (drawCalls > budget.drawCallsWarn) add('warning', 'draw-calls', `${drawCalls} draw calls (target ≤ ${budget.drawCallsWarn}).`);
  const unnamed = [...materials].filter((m) => !m.name?.trim()).length;
  if (unnamed) add('info', 'unnamed-materials', `${unnamed} material(s) have no name; they are labelled automatically.`);
  if (materials.size === 1 && meshes >= 1) {
    add('info', 'single-material', 'Single material: the whole model is one surface, so per-part cosmetic customisation is limited.');
  }
  if (unlit) add('warning', 'unlit-material', `${unlit} unlit material(s) ignore scene lighting and reflections.`);
  if (emissive) add('info', 'emissive', `${emissive} material(s) are emissive; check for baked lighting that would look double-lit.`);
  if (skinned) add('info', 'skinned', `${skinned} skinned mesh(es): shown in bind pose (no animation playback).`);
  if (morph) add('info', 'morph-targets', `${morph} mesh(es) with morph targets: shown in base shape.`);
  if ((gltf.animations?.length ?? 0) > 0) add('info', 'animations', `${gltf.animations!.length} animation(s) ignored for static display.`);
  if (nodes > meshes * 4 + 10) add('info', 'many-nodes', `${nodes} scene nodes for ${meshes} mesh(es) — extra empty nodes are harmless but add overhead.`);
  const maxDim = Math.max(boundsSize.x, boundsSize.y, boundsSize.z);
  if (maxDim > 5 || (maxDim > 0 && maxDim < 0.02)) {
    add('info', 'unusual-scale', `Largest dimension is ${maxDim.toFixed(3)} file units; expected ~0.1–0.5 m for a knife. Display scale is normalised automatically.`);
  }

  return {
    fileName: options.fileName,
    fileSize: options.fileSize,
    triangles,
    vertices,
    meshes,
    drawCalls,
    materials: materials.size,
    materialNames: [...materials].map((m, i) => m.name?.trim() || `Material ${i + 1}`),
    textures,
    textureMemoryBytes,
    maxTextureSize,
    boundsSize: [boundsSize.x, boundsSize.y, boundsSize.z],
    nodes,
    animations: gltf.animations?.length ?? 0,
    extensionsUsed,
    issues,
  };
}

/** Highest severity present, for compact badges. */
export function worstSeverity(issues: readonly AssetIssue[]): IssueSeverity | null {
  if (issues.some((i) => i.severity === 'error')) return 'error';
  if (issues.some((i) => i.severity === 'warning')) return 'warning';
  if (issues.length) return 'info';
  return null;
}
