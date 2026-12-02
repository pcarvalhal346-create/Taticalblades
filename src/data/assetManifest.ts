import type { CatalogEntry } from './catalogTypes';
import { validateCatalogEntry } from './catalogValidation';
import { sanitizePresentation } from './presentation';

/**
 * Bundled asset manifest (public/assets/manifest.json). Lets new GLB assets
 * be added to the deployed game by editing JSON — no code changes.
 * See docs/examples/asset-manifest.example.json.
 */
export const MANIFEST_SCHEMA = 'tactical-blades.asset-manifest';

export interface AssetManifest {
  schema: typeof MANIFEST_SCHEMA;
  version: 1;
  assets: CatalogEntry[];
}

export interface ManifestResult {
  entries: CatalogEntry[];
  problems: string[];
}

/** Validates untrusted manifest JSON. Invalid entries are skipped, never half-loaded. */
export function parseAssetManifest(raw: unknown): ManifestResult {
  const problems: string[] = [];
  if (!raw || typeof raw !== 'object') return { entries: [], problems: ['Manifest is not a JSON object.'] };
  const m = raw as Partial<AssetManifest>;
  if (m.schema !== MANIFEST_SCHEMA) problems.push(`Unexpected schema "${String(m.schema)}".`);
  if (m.version !== 1) return { entries: [], problems: [...problems, `Unsupported manifest version ${String(m.version)}.`] };
  if (!Array.isArray(m.assets)) return { entries: [], problems: [...problems, '"assets" must be an array.'] };
  const entries: CatalogEntry[] = [];
  const seen = new Set<string>();
  for (const candidate of m.assets) {
    const entry = {
      thumbnailPath: null,
      cosmeticVariants: [],
      rarity: 'standard',
      assetAuthor: null,
      sourceURL: null,
      license: null,
      attribution: null,
      description: '',
      ...(candidate as Partial<CatalogEntry>),
    } as CatalogEntry;
    if (entry.presentation) entry.presentation = sanitizePresentation(entry.presentation);
    const issues = typeof entry.id === 'string' && typeof entry.displayName === 'string' ? validateCatalogEntry(entry) : ['entry without id/displayName'];
    if (seen.has(entry.id)) issues.push(`[${entry.id}] duplicate id in manifest`);
    if (issues.length) {
      problems.push(...issues);
      continue;
    }
    seen.add(entry.id);
    entries.push(entry);
  }
  return { entries, problems };
}

/** Manifest entries replace built-in entries with the same id, others are appended. */
export function mergeCatalog(base: readonly CatalogEntry[], extra: readonly CatalogEntry[]): CatalogEntry[] {
  const byId = new Map(extra.map((e) => [e.id, e]));
  const merged = base.map((e) => byId.get(e.id) ?? e);
  const baseIds = new Set(base.map((e) => e.id));
  return [...merged, ...extra.filter((e) => !baseIds.has(e.id))];
}

/** Fetch the deployed manifest. A missing file simply means "no bundled assets". */
export async function loadAssetManifest(baseUrl: string = import.meta.env.BASE_URL): Promise<ManifestResult> {
  try {
    const response = await fetch(`${baseUrl}assets/manifest.json`, { cache: 'no-cache' });
    if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) return { entries: [], problems: [] };
    return parseAssetManifest(await response.json());
  } catch (error) {
    return { entries: [], problems: [`Manifest could not be read: ${error instanceof Error ? error.message : String(error)}`] };
  }
}
