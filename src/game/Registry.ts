import type { CatalogEntry, CatalogCategory, CosmeticVariant } from '../data/catalogTypes';
import type { StoredAssetRecord } from '../state/AssetLibrary';
import { BLADE_CATEGORIES, type AssetDefinition, type BladeCategory, type BladeDefinition, type CollectionDefinition, type CosmeticVariantDefinition, type ManufacturerGroup } from './types';

export interface RegistrySources {
  blades: readonly BladeDefinition[];
  assets: readonly AssetDefinition[];
  variants: readonly CosmeticVariantDefinition[];
  collections: readonly CollectionDefinition[];
  manufacturers: readonly ManufacturerGroup[];
  /** Bundled manifest entries (public/assets/manifest.json). */
  manifestEntries?: readonly CatalogEntry[];
  /** IndexedDB library records (imported GLBs). */
  libraryRecords?: readonly StoredAssetRecord[];
  /** Bundled developer catalog (public/assets/catalog.json). */
  bundledBlades?: readonly BladeDefinition[];
  bundledAssets?: readonly AssetDefinition[];
  /** Developer-created or overriding blade definitions (browser-local). */
  localBlades?: readonly BladeDefinition[];
  /** Clearly-labelled synthetic test entries (performance testing only). */
  synthetic?: readonly BladeDefinition[];
}

const LEGACY_CATEGORY: Record<string, BladeCategory> = {
  'survival-knife': 'survival',
  'historical-military-knife': 'military-historical',
  imported: 'custom-design',
};

export function toBladeCategory(category: string): BladeCategory {
  if (category in LEGACY_CATEGORY) return LEGACY_CATEGORY[category];
  return (BLADE_CATEGORIES as readonly string[]).includes(category) || category === 'demonstration' ? (category as BladeCategory) : 'custom-design';
}

export function libraryAssetId(recordId: string): string {
  return `lib-${recordId}`;
}

export function libraryBladeId(recordId: string): string {
  return `local-${recordId}`;
}

/** Asset + default blade for an imported library record. */
export function fromLibraryRecord(record: StoredAssetRecord): { asset: AssetDefinition; blade: BladeDefinition } {
  const e = record.entry;
  const assetId = libraryAssetId(record.id);
  const asset: AssetDefinition = {
    id: assetId,
    bladeIds: [libraryBladeId(record.id)],
    storage: { kind: 'library', recordId: record.id },
    fileSize: record.byteLength,
    stats: { ...record.stats },
    author: e.assetAuthor,
    sourceURL: e.sourceURL,
    license: e.license,
    attribution: e.attribution,
    importedAt: new Date(record.importedAt).toISOString(),
    validation: e.assetStatus === 'in-review' ? 'in-review' : 'unreviewed',
    licenseStatus: e.assetStatus === 'licensed' ? 'verified' : e.license ? 'unverified' : 'unknown',
    presentation: record.presentation,
    revision: String(record.updatedAt),
  };
  const blade: BladeDefinition = {
    id: libraryBladeId(record.id),
    displayName: e.displayName,
    manufacturerId: 'fictional',
    manufacturerLabel: e.manufacturer || 'Unspecified',
    collectionIds: [],
    category: toBladeCategory(e.category),
    historicalPeriod: null,
    countryOfOrigin: null,
    history: null,
    designHeritage: null,
    visualCharacteristics: '',
    gameDescription: e.description,
    assetId,
    thumbnailPath: null,
    variantIds: [],
    rarity: e.rarity,
    collectionValue: 0,
    unlock: { kind: 'none' },
    availability: 'available',
    collectible: true,
    tags: ['imported'],
    metadataStatus: 'unverified',
    sources: [],
    addedAt: new Date(record.importedAt).toISOString(),
    origin: 'local',
  };
  return { asset, blade };
}

/** Bundled manifest entry → asset + blade (keeps collections of a replaced slot). */
export function fromManifestEntry(entry: CatalogEntry, base: BladeDefinition | undefined): { asset: AssetDefinition | null; blade: BladeDefinition } {
  const extra = entry as CatalogEntry & { collectionIds?: string[]; tags?: string[]; manufacturerId?: string };
  const assetId = entry.modelPath ? `asset-${entry.id}` : null;
  const asset: AssetDefinition | null = entry.modelPath
    ? {
        id: assetId!,
        bladeIds: [entry.id],
        storage: { kind: 'bundled', path: entry.modelPath },
        fileSize: null,
        stats: null,
        author: entry.assetAuthor,
        sourceURL: entry.sourceURL,
        license: entry.license,
        attribution: entry.attribution,
        importedAt: null,
        validation: entry.assetStatus === 'licensed' ? 'approved' : 'in-review',
        licenseStatus: entry.assetStatus === 'licensed' ? 'verified' : 'unverified',
        presentation: entry.presentation ?? {},
        revision: `manifest-${entry.id}`,
      }
    : null;
  const blade: BladeDefinition = {
    ...(base ?? {
      historicalPeriod: null,
      countryOfOrigin: null,
      history: null,
      designHeritage: null,
      visualCharacteristics: '',
      unlock: { kind: 'none' as const },
      collectionValue: 0,
      sources: [],
      variantIds: [],
      addedAt: new Date(0).toISOString(),
      collectible: true,
    }),
    id: entry.id,
    displayName: entry.displayName,
    manufacturerId: extra.manufacturerId ?? 'fictional',
    manufacturerLabel: entry.manufacturer,
    collectionIds: extra.collectionIds ?? base?.collectionIds ?? [],
    category: toBladeCategory(entry.category),
    gameDescription: entry.description,
    assetId,
    thumbnailPath: entry.thumbnailPath,
    variantIds: entry.cosmeticVariants.map((v) => v.id),
    rarity: entry.rarity,
    availability: assetId ? 'available' : 'catalog-only',
    tags: extra.tags ?? base?.tags ?? [],
    metadataStatus: 'unverified',
    origin: 'manifest',
  } as BladeDefinition;
  return { asset, blade };
}

/**
 * Central, indexed, read-only view of every catalog concept. Rebuilt when a
 * source changes (cheap: maps over arrays). Never holds 3D data.
 */
export class Registry {
  readonly blades = new Map<string, BladeDefinition>();
  readonly assets = new Map<string, AssetDefinition>();
  readonly variants = new Map<string, CosmeticVariantDefinition>();
  readonly collections = new Map<string, CollectionDefinition>();
  readonly manufacturers = new Map<string, ManufacturerGroup>();
  private readonly byCollection = new Map<string, string[]>();
  /** Variants declared inline in manifest entries. */
  private readonly inlineVariants = new Map<string, CosmeticVariant[]>();

  constructor(sources: RegistrySources) {
    for (const m of sources.manufacturers) this.manufacturers.set(m.id, m);
    for (const c of sources.collections) this.collections.set(c.id, c);
    for (const v of sources.variants) this.variants.set(v.id, v);
    for (const a of sources.assets) this.assets.set(a.id, a);
    for (const b of sources.blades) this.blades.set(b.id, b);

    for (const entry of sources.manifestEntries ?? []) {
      const { asset, blade } = fromManifestEntry(entry, this.blades.get(entry.id));
      if (asset) this.assets.set(asset.id, asset);
      this.blades.set(blade.id, blade);
      if (entry.cosmeticVariants.length) this.inlineVariants.set(blade.id, entry.cosmeticVariants);
    }
    for (const asset of sources.bundledAssets ?? []) this.assets.set(asset.id, asset);
    for (const blade of sources.bundledBlades ?? []) this.blades.set(blade.id, { ...blade, origin: 'manifest' });
    for (const record of sources.libraryRecords ?? []) {
      const { asset, blade } = fromLibraryRecord(record);
      this.assets.set(asset.id, asset);
      this.blades.set(blade.id, blade);
    }
    for (const blade of sources.localBlades ?? []) {
      // Developer entries may replace defaults; keep asset back-references consistent.
      this.blades.set(blade.id, { ...blade, origin: blade.origin === 'builtin' ? 'builtin' : 'local' });
    }
    for (const blade of sources.synthetic ?? []) this.blades.set(blade.id, { ...blade, origin: 'synthetic' });

    for (const asset of this.assets.values()) asset.bladeIds = [];
    for (const blade of this.blades.values()) {
      if (blade.assetId) this.assets.get(blade.assetId)?.bladeIds.push(blade.id);
      for (const c of blade.collectionIds) {
        const list = this.byCollection.get(c) ?? [];
        list.push(blade.id);
        this.byCollection.set(c, list);
      }
    }
  }

  blade(id: string): BladeDefinition | undefined {
    return this.blades.get(id);
  }

  asset(id: string | null | undefined): AssetDefinition | undefined {
    return id ? this.assets.get(id) : undefined;
  }

  listBlades(): BladeDefinition[] {
    return [...this.blades.values()];
  }

  /** Available only when declared available AND the asset reference resolves. */
  isAvailable(blade: BladeDefinition): boolean {
    return blade.availability === 'available' && !!this.asset(blade.assetId);
  }

  /** Can be owned as an inventory item. */
  isCollectible(blade: BladeDefinition): boolean {
    return blade.collectible && blade.origin !== 'synthetic' && this.isAvailable(blade);
  }

  manufacturerName(blade: BladeDefinition): string {
    return blade.manufacturerLabel || this.manufacturers.get(blade.manufacturerId)?.displayName || 'Unassigned';
  }

  /** Variants usable with a blade: declared ids + universal ones, filtered by asset compatibility. */
  variantsFor(blade: BladeDefinition): CosmeticVariantDefinition[] {
    const asset = blade.assetId;
    const out: CosmeticVariantDefinition[] = [];
    for (const v of this.variants.values()) {
      const compatible = v.compatibleAssetIds.includes('*') ? !v.id.startsWith('demo-') && blade.collectible : !!asset && v.compatibleAssetIds.includes(asset);
      if (compatible || blade.variantIds.includes(v.id)) out.push(v);
    }
    return out;
  }

  /** Blade ids belonging to a collection (synthetic and non-collectible entries excluded). */
  collectionMembers(collection: CollectionDefinition): BladeDefinition[] {
    const ids =
      collection.rule.kind === 'all-collectible'
        ? [...this.blades.values()].filter((b) => b.collectible && b.origin !== 'synthetic').map((b) => b.id)
        : (this.byCollection.get(collection.id) ?? []);
    return ids
      .map((id) => this.blades.get(id)!)
      .filter((b) => b && b.origin !== 'synthetic' && b.collectible);
  }

  /** Bridge to the inspection pipeline (Phase 01/02 CatalogEntry). */
  toCatalogEntry(blade: BladeDefinition): CatalogEntry {
    const asset = this.asset(blade.assetId);
    const inline = this.inlineVariants.get(blade.id) ?? [];
    const variants: CosmeticVariant[] = [
      ...this.variantsFor(blade)
        .filter((v) => v.availability === 'available')
        .map((v) => ({ id: v.id, name: v.displayName, swatch: v.swatch, overrides: v.overrides })),
      ...inline,
    ];
    const status = !asset ? 'placeholder' : asset.storage.kind === 'procedural' ? 'demo' : asset.storage.kind === 'library' ? 'user-imported' : asset.licenseStatus === 'verified' ? 'licensed' : 'in-review';
    return {
      id: blade.id,
      displayName: blade.displayName,
      manufacturer: this.manufacturerName(blade),
      category: (blade.category === 'survival' ? 'survival-knife' : blade.category === 'military-historical' ? 'historical-military-knife' : (['karambit', 'tracker', 'tactical-fixed-blade', 'folding-knife', 'collector-edition', 'demonstration'] as string[]).includes(blade.category) ? blade.category : 'imported') as CatalogCategory,
      description: blade.gameDescription,
      modelPath: asset?.storage.kind === 'bundled' ? asset.storage.path : null,
      thumbnailPath: blade.thumbnailPath,
      cosmeticVariants: variants,
      rarity: blade.rarity,
      assetAuthor: asset?.author ?? null,
      sourceURL: asset?.sourceURL ?? null,
      license: asset?.license ?? null,
      attribution: asset?.attribution ?? null,
      assetStatus: status,
      presentation: asset?.presentation,
    };
  }

  /** Reference integrity problems (shown in the developer catalog manager). */
  validateReferences(): string[] {
    const problems: string[] = [];
    for (const b of this.blades.values()) {
      if (b.origin === 'synthetic') continue;
      if (b.availability === 'available' && !this.asset(b.assetId)) problems.push(`[${b.id}] is marked available but its asset "${b.assetId ?? 'none'}" does not exist.`);
      for (const c of b.collectionIds) if (!this.collections.has(c)) problems.push(`[${b.id}] references unknown collection "${c}".`);
      for (const v of b.variantIds) if (!this.variants.has(v) && !this.inlineVariants.get(b.id)?.some((x) => x.id === v)) problems.push(`[${b.id}] references unknown variant "${v}".`);
      if (!this.manufacturers.has(b.manufacturerId)) problems.push(`[${b.id}] references unknown manufacturer group "${b.manufacturerId}".`);
    }
    return problems;
  }
}

/** Synthetic, clearly-labelled entries for performance testing (never saved, never collectible). */
export function generateSyntheticBlades(count: number): BladeDefinition[] {
  const categories = BLADE_CATEGORIES;
  const rarities = ['standard', 'uncommon', 'rare', 'epic', 'collector'] as const;
  return Array.from({ length: count }, (_, i) => ({
    id: `synthetic-${i + 1}`,
    displayName: `[TEST] Synthetic Entry ${String(i + 1).padStart(4, '0')}`,
    manufacturerId: 'fictional',
    manufacturerLabel: 'Synthetic Test Data',
    collectionIds: [],
    category: categories[i % categories.length],
    historicalPeriod: null,
    countryOfOrigin: null,
    history: null,
    designHeritage: null,
    visualCharacteristics: '',
    gameDescription: 'Synthetic test fixture for catalog performance testing. Not real content.',
    assetId: null,
    thumbnailPath: null,
    variantIds: [],
    rarity: rarities[i % rarities.length],
    collectionValue: 0,
    unlock: { kind: 'none' },
    availability: 'catalog-only',
    collectible: false,
    tags: ['synthetic-test', `group-${i % 10}`],
    metadataStatus: 'unknown',
    sources: [],
    addedAt: new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString(),
    origin: 'synthetic',
  }));
}
