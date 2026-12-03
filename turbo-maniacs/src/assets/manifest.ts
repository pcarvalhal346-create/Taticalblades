import { isRecord } from '../utils/storage';

// Runtime view of public/assets/manifest.json (written by scripts/asset-optimization/build-manifest.mjs).

export interface AssetEntry {
  id: string;
  category: 'characters' | 'karts' | 'environment' | 'weapons';
  kind: 'kart-body' | 'wheel' | 'character' | 'item' | 'trophy' | 'prop';
  theme: string | null;
  status: 'generated' | 'missing' | 'failed';
  path: string | null;
  fit: { axis: 'height' | 'length' | 'max'; size: number };
  collider: 'none' | 'box' | 'cylinder' | 'sphere';
  rigged: boolean;
  animations: Record<string, string>;
  triangles: number | null;
  bytes: number | null;
  wheels: { name: string; x: number; y: number; z: number; radius: number; halfWidth: number }[] | null;
  /** Mesh axis the kart's nose points along ('+x' | '-x' | '+z' | '-z'). */
  forward: string | null;
  meshy: { previewTaskId: string | null; refineTaskId: string | null; rigTaskId: string | null; generatedAt: string | null } | null;
  source: string | null;
}

export interface AssetManifest {
  version: number;
  generatedAt: string;
  assets: AssetEntry[];
}

export function parseManifest(raw: unknown): AssetManifest {
  if (!isRecord(raw) || !Array.isArray(raw.assets)) throw new Error('invalid asset manifest');
  const assets: AssetEntry[] = [];
  for (const a of raw.assets) {
    if (!isRecord(a) || typeof a.id !== 'string') continue;
    const fit = isRecord(a.fit) ? a.fit : {};
    assets.push({
      id: a.id,
      category: (a.category as AssetEntry['category']) ?? 'environment',
      kind: (a.kind as AssetEntry['kind']) ?? 'prop',
      theme: typeof a.theme === 'string' ? a.theme : null,
      status: a.status === 'generated' ? 'generated' : a.status === 'failed' ? 'failed' : 'missing',
      path: typeof a.path === 'string' && !a.path.includes('..') ? a.path : null,
      fit: {
        axis: fit.axis === 'height' || fit.axis === 'length' ? fit.axis : 'max',
        size: typeof fit.size === 'number' && fit.size > 0 ? fit.size : 1,
      },
      collider: (['none', 'box', 'cylinder', 'sphere'] as const).includes(a.collider as 'box') ? (a.collider as AssetEntry['collider']) : 'none',
      rigged: a.rigged === true,
      animations: isRecord(a.animations) ? (Object.fromEntries(Object.entries(a.animations).filter(([, v]) => typeof v === 'string')) as Record<string, string>) : {},
      triangles: typeof a.triangles === 'number' ? a.triangles : null,
      bytes: typeof a.bytes === 'number' ? a.bytes : null,
      wheels: Array.isArray(a.wheels) ? (a.wheels as AssetEntry['wheels']) : null,
      forward: typeof a.forward === 'string' ? a.forward : null,
      meshy: isRecord(a.meshy) ? (a.meshy as AssetEntry['meshy']) : null,
      source: typeof a.source === 'string' ? a.source : null,
    });
  }
  return { version: typeof raw.version === 'number' ? raw.version : 1, generatedAt: String(raw.generatedAt ?? ''), assets };
}
