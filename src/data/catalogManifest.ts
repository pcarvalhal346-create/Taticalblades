import type { Registry } from '../game/Registry';
import type { AssetDefinition, BladeDefinition } from '../game/types';
import { sanitizeLocalBlade } from '../state/SaveSystem';
import { sanitizePresentation } from './presentation';

/**
 * Developer catalog manifest: the bridge between browser-local catalog edits
 * and the repository. Export from the Dev screen → commit as
 * public/assets/catalog.json (+ upload GLBs) → deployed for everyone.
 */
export const CATALOG_MANIFEST_SCHEMA = 'tactical-blades.catalog-manifest';

export interface CatalogManifest {
  schema: typeof CATALOG_MANIFEST_SCHEMA;
  version: 1;
  exportedAt: string;
  note: string;
  blades: BladeDefinition[];
  assets: AssetDefinition[];
}

export interface ParsedCatalogManifest {
  blades: BladeDefinition[];
  assets: AssetDefinition[];
  problems: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function sanitizeAsset(raw: unknown): AssetDefinition | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || !isObj(raw.storage)) return null;
  const storage = raw.storage as AssetDefinition['storage'];
  if (storage.kind !== 'bundled' || typeof storage.path !== 'string' || !/\.(glb|gltf)$/i.test(storage.path) || storage.path.startsWith('/')) return null;
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.slice(0, 500) : null);
  const sourceURL = s(raw.sourceURL);
  const license = s(raw.license);
  return {
    id: raw.id.slice(0, 120),
    bladeIds: [],
    storage: { kind: 'bundled', path: storage.path },
    fileSize: typeof raw.fileSize === 'number' ? raw.fileSize : null,
    stats: isObj(raw.stats) ? (raw.stats as unknown as AssetDefinition['stats']) : null,
    author: s(raw.author),
    sourceURL: sourceURL && /^https:\/\//.test(sourceURL) ? sourceURL : null,
    license,
    attribution: s(raw.attribution),
    importedAt: s(raw.importedAt),
    validation: (['unreviewed', 'in-review', 'approved', 'rejected'] as const).includes(raw.validation as 'approved') ? (raw.validation as AssetDefinition['validation']) : 'unreviewed',
    // "verified" licensing must be backed by a licence text.
    licenseStatus: raw.licenseStatus === 'verified' && license ? 'verified' : license ? 'unverified' : 'unknown',
    presentation: sanitizePresentation(raw.presentation),
    revision: s(raw.revision) ?? `manifest-${raw.id}`,
  };
}

export function parseCatalogManifest(raw: unknown): ParsedCatalogManifest {
  const problems: string[] = [];
  if (!isObj(raw) || raw.schema !== CATALOG_MANIFEST_SCHEMA) return { blades: [], assets: [], problems: ['Not a Tactical Blades catalog manifest.'] };
  if (raw.version !== 1) return { blades: [], assets: [], problems: [`Unsupported catalog manifest version ${String(raw.version)}.`] };
  const assets: AssetDefinition[] = [];
  for (const a of Array.isArray(raw.assets) ? raw.assets : []) {
    const clean = sanitizeAsset(a);
    if (clean) assets.push(clean);
    else problems.push(`Skipped invalid asset ${isObj(a) ? String(a.id) : '?'} (bundled .glb path required).`);
  }
  const blades: BladeDefinition[] = [];
  for (const b of Array.isArray(raw.blades) ? raw.blades : []) {
    const clean = sanitizeLocalBlade(b);
    if (clean) blades.push({ ...clean, origin: 'manifest' });
    else problems.push(`Skipped invalid catalog entry ${isObj(b) ? String(b.id) : '?'}.`);
  }
  return { blades, assets, problems };
}

/**
 * Export local entries for the repository. Library (browser) assets are
 * rewritten to their future bundled path; the GLB must be uploaded there.
 */
export function buildCatalogManifest(blades: readonly BladeDefinition[], registry: Registry, now = new Date()): CatalogManifest {
  const assets: AssetDefinition[] = [];
  const outBlades: BladeDefinition[] = [];
  for (const blade of blades) {
    const asset = registry.asset(blade.assetId);
    let assetId = blade.assetId;
    if (asset && asset.storage.kind !== 'procedural') {
      const path = asset.storage.kind === 'bundled' ? asset.storage.path : `assets/models/knives/${blade.id}.glb`;
      assetId = asset.storage.kind === 'bundled' ? asset.id : `asset-${blade.id}`;
      assets.push({ ...asset, id: assetId, bladeIds: [], storage: { kind: 'bundled', path }, revision: `manifest-${assetId}-${now.getTime()}` });
    }
    outBlades.push({ ...blade, assetId, origin: 'manifest' });
  }
  return {
    schema: CATALOG_MANIFEST_SCHEMA,
    version: 1,
    exportedAt: now.toISOString(),
    note: 'Commit as public/assets/catalog.json and upload each GLB to the storage.path shown in "assets". Verify every licence before release.',
    blades: outBlades,
    assets,
  };
}

/** Optional bundled developer catalog (public/assets/catalog.json). */
export async function loadBundledCatalog(baseUrl: string = import.meta.env.BASE_URL): Promise<ParsedCatalogManifest> {
  try {
    const response = await fetch(`${baseUrl}assets/catalog.json`, { cache: 'no-cache' });
    if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) return { blades: [], assets: [], problems: [] };
    return parseCatalogManifest(await response.json());
  } catch (error) {
    return { blades: [], assets: [], problems: [`catalog.json could not be read: ${error instanceof Error ? error.message : String(error)}`] };
  }
}
