import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import type { GameEvents } from '../src/core/GameEvents';
import { BUILTIN_ASSETS, BUILTIN_BLADES, COLLECTIONS, DEMO_BLADE_ID, MANUFACTURER_GROUPS, VARIANTS } from '../src/data/builtinCatalog';
import { DEFAULT_PRESENTATION } from '../src/data/presentation';
import { EMPTY_QUERY, queryCatalog } from '../src/game/CatalogQuery';
import { computeCollectionProgress } from '../src/game/Collections';
import { GameSession } from '../src/game/GameSession';
import { createInstance, InventoryError, isRemovable } from '../src/game/Inventory';
import { grantReward, levelForXp, levelProgress, tierForLevel } from '../src/game/Progression';
import { generateSyntheticBlades, libraryBladeId, Registry, type RegistrySources } from '../src/game/Registry';
import type { BladeDefinition } from '../src/game/types';
import type { StoredAssetRecord } from '../src/state/AssetLibrary';
import { Database } from '../src/state/db/Database';
import { createBackup, createProfile, parseBackup, parseSave, SAVE_VERSION } from '../src/state/SaveGame';
import { LocalCatalogStore, SaveSystem, sanitizeLocalBlade, ThumbnailCache } from '../src/state/SaveSystem';

const BASE: RegistrySources = { blades: BUILTIN_BLADES, assets: BUILTIN_ASSETS, variants: VARIANTS, collections: COLLECTIONS, manufacturers: MANUFACTURER_GROUPS };

function record(id: string, name = id): StoredAssetRecord {
  return {
    id, fileName: `${id}.glb`, byteLength: 1000, importedAt: Date.UTC(2026, 5, 1), updatedAt: Date.UTC(2026, 5, 1),
    entry: { id, displayName: name, manufacturer: 'Fictional Forge', category: 'tracker', description: 'd', modelPath: null, thumbnailPath: null, cosmeticVariants: [], rarity: 'rare', assetAuthor: 'me', sourceURL: null, license: 'mine', attribution: null, assetStatus: 'user-imported' },
    presentation: { ...DEFAULT_PRESENTATION },
    stats: { triangles: 12000, vertices: 9000, meshes: 1, materials: 1, textures: 3, maxTextureSize: 2048, textureMemoryBytes: 1, boundsSize: [0.25, 0.04, 0.01] },
    thumbnail: null,
  };
}

/** Local blade placed in a collection, using a library asset. */
function localBlade(id: string, assetRecordId: string, collectionIds: string[]): BladeDefinition {
  return { ...BUILTIN_BLADES[1], id, displayName: id, assetId: `lib-${assetRecordId}`, availability: 'available', collectionIds, origin: 'local', tags: ['local'] };
}

describe('Registry', () => {
  it('builds indexed catalog with library assets as available local blades', () => {
    const reg = new Registry({ ...BASE, libraryRecords: [record('r1', 'Ranger')] });
    const blade = reg.blade(libraryBladeId('r1'))!;
    expect(reg.isAvailable(blade)).toBe(true);
    expect(reg.isCollectible(blade)).toBe(true);
    expect(reg.asset(blade.assetId)?.storage).toEqual({ kind: 'library', recordId: 'r1' });
    expect(reg.manufacturerName(blade)).toBe('Fictional Forge');
    expect(reg.toCatalogEntry(blade).assetStatus).toBe('user-imported');
  });

  it('never treats placeholders or broken asset references as available', () => {
    const broken = { ...BUILTIN_BLADES[1], id: 'broken', availability: 'available' as const, assetId: 'missing-asset', origin: 'local' as const };
    const reg = new Registry({ ...BASE, localBlades: [broken] });
    expect(reg.isAvailable(reg.blade('slot-tracker')!)).toBe(false);
    expect(reg.isAvailable(reg.blade('broken')!)).toBe(false);
    expect(reg.validateReferences().join()).toMatch(/broken.*does not exist/);
    expect(reg.isCollectible(reg.blade(DEMO_BLADE_ID)!)).toBe(false); // demo is inspectable, not ownable
  });

  it('demo exposes only its own finishes; knives get the universal finishes', () => {
    const reg = new Registry({ ...BASE, libraryRecords: [record('r1')] });
    expect(reg.variantsFor(reg.blade(DEMO_BLADE_ID)!).map((v) => v.id)).toEqual(['demo-graphite', 'demo-bead-blasted', 'demo-desert']);
    const ids = reg.variantsFor(reg.blade('local-r1')!).map((v) => v.id);
    expect(ids).toContain('black-edition');
    expect(ids).not.toContain('demo-graphite');
  });
});

describe('Catalog query', () => {
  const reg = new Registry({ ...BASE, libraryRecords: [record('a', 'Alpha Ranger'), record('b', 'Bravo')], synthetic: generateSyntheticBlades(40) });
  const ctx = { registry: reg, profile: { favoriteBladeIds: ['local-b'], recent: [{ bladeId: 'local-a', at: '2026-01-01T00:00:00Z' }] }, inventory: [] };

  it('searches names and tags, combines filters and hides unavailable', () => {
    expect(queryCatalog(ctx, { ...EMPTY_QUERY, text: 'ranger' }).map((b) => b.id)).toEqual(['local-a']);
    expect(queryCatalog(ctx, { ...EMPTY_QUERY, text: '#placeholder' }).every((b) => b.tags.includes('placeholder'))).toBe(true);
    const combined = queryCatalog(ctx, { ...EMPTY_QUERY, categories: ['tracker'], availability: ['available'], rarities: ['rare'] });
    expect(combined.map((b) => b.id).sort()).toEqual(['local-a', 'local-b']);
    expect(queryCatalog(ctx, { ...EMPTY_QUERY, hideUnavailable: true }).every((b) => reg.isAvailable(b))).toBe(true);
    expect(queryCatalog(ctx, { ...EMPTY_QUERY, favoritesOnly: true }).map((b) => b.id)).toEqual(['local-b']);
    expect(queryCatalog(ctx, { ...EMPTY_QUERY, recentOnly: true }).map((b) => b.id)).toEqual(['local-a']);
    expect(queryCatalog(ctx, { ...EMPTY_QUERY, text: 'zzz-nothing' })).toEqual([]);
  });

  it('sorts by name, rarity and date added (asc/desc)', () => {
    const names = queryCatalog(ctx, { ...EMPTY_QUERY, sort: 'name' }).map((b) => b.displayName);
    expect([...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))).toEqual(names);
    const rar = queryCatalog(ctx, { ...EMPTY_QUERY, sort: 'rarity', descending: true });
    expect(rar[0].rarity).toBe('collector');
    const added = queryCatalog(ctx, { ...EMPTY_QUERY, sort: 'added' }).map((b) => b.addedAt);
    expect([...added].sort()).toEqual(added);
  });

  it('acquisition sort puts owned entries first', () => {
    const inventory = [{ ...createInstance(reg, 'local-b', { source: 'catalog-claim' }) }];
    const out = queryCatalog({ ...ctx, inventory }, { ...EMPTY_QUERY, sort: 'acquisition' });
    expect(out[0].id).toBe('local-b');
    expect(queryCatalog({ ...ctx, inventory }, { ...EMPTY_QUERY, ownedOnly: true }).map((b) => b.id)).toEqual(['local-b']);
  });

  it('stays fast with a large synthetic dataset', () => {
    const big = new Registry({ ...BASE, synthetic: generateSyntheticBlades(5000) });
    const t = performance.now();
    const out = queryCatalog({ registry: big, profile: { favoriteBladeIds: [], recent: [] }, inventory: [] }, { ...EMPTY_QUERY, text: 'entry 4', sort: 'rarity' });
    expect(out.length).toBeGreaterThan(100);
    expect(performance.now() - t).toBeLessThan(400);
    expect(out.every((b) => b.displayName.startsWith('[TEST]'))).toBe(true);
  });
});

describe('Inventory & collections', () => {
  const reg = new Registry({ ...BASE, libraryRecords: [record('a'), record('b')], localBlades: [localBlade('k1', 'a', ['curved-blades']), localBlade('k2', 'b', ['curved-blades', 'black-edition'])] });

  it('creates independent instances, allows duplicates and rejects unavailable entries', () => {
    const one = createInstance(reg, 'k1', { source: 'catalog-claim' });
    const two = createInstance(reg, 'k1', { source: 'catalog-claim' });
    expect(one.instanceId).not.toBe(two.instanceId);
    expect(() => createInstance(reg, 'slot-tracker', { source: 'catalog-claim' })).toThrow(InventoryError);
    expect(() => createInstance(reg, DEMO_BLADE_ID, { source: 'catalog-claim' })).toThrow(/cannot be owned/);
    expect(() => createInstance(reg, 'k1', { source: 'catalog-claim', variantId: 'custom-finish' })).toThrow(/not available/);
    expect(isRemovable(reg, one)).toBe(true); // local blade
  });

  it('counts duplicates once, requires variants where defined, and blocks completion while placeholders are members', () => {
    const curved = reg.collections.get('curved-blades')!;
    // slot-karambit (placeholder) is also a member → can never be complete yet.
    const items = [createInstance(reg, 'k1', { source: 'catalog-claim' }), createInstance(reg, 'k1', { source: 'catalog-claim' }), createInstance(reg, 'k2', { source: 'catalog-claim' })];
    const p = computeCollectionProgress(reg, curved, items);
    expect(p.ownedIds.sort()).toEqual(['k1', 'k2']);
    expect(p.unavailableIds).toEqual(['slot-karambit']);
    expect(p.complete).toBe(false);
    expect(p.ratio).toBeCloseTo(2 / 3);

    const black = reg.collections.get('black-edition')!;
    const plain = computeCollectionProgress(reg, black, items);
    expect(plain.ownedIds).not.toContain('k2'); // needs the Black Edition finish
    const withBlack = computeCollectionProgress(reg, black, [createInstance(reg, 'k2', { source: 'catalog-claim', variantId: 'black-edition' })]);
    expect(withBlack.ownedIds).toContain('k2');
  });

  it('Master Collector counts every collectible entry, so placeholders block it', () => {
    const master = reg.collections.get('master-collector')!;
    const all = ['k1', 'k2', 'local-a', 'local-b'].map((id) => createInstance(reg, id, { source: 'catalog-claim' }));
    const p = computeCollectionProgress(reg, master, all);
    expect(p.ownedIds.sort()).toEqual(['k1', 'k2', 'local-a', 'local-b']);
    expect(p.unavailableIds.length).toBeGreaterThan(0); // catalog-only slots
    expect(p.complete).toBe(false);
    expect(p.members.some((b) => b.id === DEMO_BLADE_ID)).toBe(false); // demo is not collectible
  });

  it('completes a collection whose members are all available and owned', () => {
    const r = new Registry({ ...BASE, libraryRecords: [record('a')], localBlades: [localBlade('only', 'a', ['survival-archive'])], blades: BUILTIN_BLADES.filter((b) => !b.collectionIds.includes('survival-archive')) });
    const p = computeCollectionProgress(r, r.collections.get('survival-archive')!, [createInstance(r, 'only', { source: 'catalog-claim' })]);
    expect(p.complete).toBe(true);
    const noMembers = new Registry({ ...BASE, blades: BUILTIN_BLADES.filter((b) => !b.collectionIds.includes('curved-blades')) });
    const empty = computeCollectionProgress(noMembers, noMembers.collections.get('curved-blades')!, []);
    expect(empty.members).toHaveLength(0);
    expect(empty.complete).toBe(false); // empty collections are never complete
  });
});

describe('Progression', () => {
  it('maps xp to levels and tiers', () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(99)).toBe(1);
    expect(levelForXp(100)).toBe(2);
    expect(tierForLevel(1)).toBe('Apprentice');
    expect(tierForLevel(5)).toBe('Collector');
    expect(tierForLevel(11)).toBe('Master Collector');
    expect(levelProgress(175).ratio).toBeCloseTo(0.5);
  });

  it('grants each reward key exactly once', () => {
    const p = createProfile();
    expect(grantReward(p, 'inspect:x', 25).granted).toBe(true);
    expect(grantReward(p, 'inspect:x', 25).granted).toBe(false);
    expect(p.xp).toBe(25);
  });
});

async function newSession(extra: Partial<RegistrySources> = {}) {
  const db = await Database.open(indexedDB, `game-${Math.random()}`);
  const bus = new EventBus<GameEvents>();
  const saves = new SaveSystem(db, bus, 5);
  const registry = new Registry({ ...BASE, libraryRecords: [record('a'), record('b')], ...extra });
  const loaded = await saves.load();
  return { db, bus, saves, registry, session: new GameSession(registry, loaded.save, bus, saves), loaded };
}

describe('GameSession', () => {
  it('awards first-inspection XP once, unlocks achievements from real events and emits typed events', async () => {
    const { session, bus } = await newSession();
    const events: string[] = [];
    for (const type of ['MODEL_INSPECTED', 'EXPERIENCE_GRANTED', 'ACHIEVEMENT_UNLOCKED', 'ITEM_ACQUIRED', 'PLAYER_LEVEL_CHANGED'] as const) bus.on(type, () => events.push(type));
    session.recordInspection('local-a');
    session.recordInspection('local-a');
    session.recordInspection('slot-tracker'); // unavailable: ignored
    expect(session.profile.inspectedBladeIds).toEqual(['local-a']);
    expect(session.profile.achievements.map((a) => a.id)).toEqual(['first-inspection']);
    expect(session.profile.xp).toBe(25 + 25);
    session.acquire('local-a', 'catalog-claim');
    expect(session.profile.achievements.map((a) => a.id)).toContain('first-collection-item');
    expect(events.filter((e) => e === 'MODEL_INSPECTED')).toHaveLength(2);
    expect(events).toContain('ITEM_ACQUIRED');
    expect(events).toContain('ACHIEVEMENT_UNLOCKED');
  });

  it('persists inventory, favorites and variants across reloads without duplicating rewards', async () => {
    const { session, db, registry, saves } = await newSession();
    session.recordInspection('local-a');
    const item = session.acquire('local-a', 'catalog-claim');
    session.setItemVariant(item.instanceId, 'black-edition');
    session.setItemFavorite(item.instanceId, true);
    session.toggleBladeFavorite('local-b');
    session.renameItem(item.instanceId, '  My   first  ');
    await saves.flush();
    const xp = session.profile.xp;

    const bus2 = new EventBus<GameEvents>();
    const saves2 = new SaveSystem(db, bus2, 5);
    const loaded = await saves2.load();
    expect(loaded.isNew).toBe(false);
    const again = new GameSession(registry, loaded.save, bus2, saves2);
    expect(again.inventory[0]).toMatchObject({ variantId: 'black-edition', favorite: true, customName: 'My first' });
    expect(again.profile.favoriteBladeIds).toEqual(['local-b']);
    again.recordInspection('local-a');
    expect(again.profile.xp).toBe(xp); // no duplicate first-inspection reward
  });

  it('protects non-removable items and rejects unavailable finishes', async () => {
    const { session } = await newSession({ blades: BUILTIN_BLADES.map((b) => (b.id === 'slot-tracker' ? { ...b } : b)) });
    const item = session.acquire('local-a', 'catalog-claim');
    expect(session.isRemovable(item.instanceId)).toBe(true);
    expect(() => session.setItemVariant(item.instanceId, 'custom-finish')).toThrow();
    session.removeItem(item.instanceId);
    expect(session.inventory).toHaveLength(0);
  });

  it('completes collections once and emits COLLECTION_COMPLETED', async () => {
    const { session, bus } = await newSession({
      blades: BUILTIN_BLADES.filter((b) => !b.collectionIds.includes('survival-archive')),
      localBlades: [localBlade('surv', 'a', ['survival-archive'])],
    });
    const done = vi.fn();
    bus.on('COLLECTION_COMPLETED', done);
    session.acquire('surv', 'catalog-claim');
    session.acquire('surv', 'catalog-claim');
    expect(done).toHaveBeenCalledTimes(1);
    expect(session.profile.completedCollectionIds).toEqual(['survival-archive']);
    expect(session.profile.achievements.map((a) => a.id)).toContain('collection-complete');
  });

  it('recovers from corrupted stored data', async () => {
    const db = await Database.open(indexedDB, `corrupt-${Math.random()}`);
    await db.put('profile', { key: 'player', version: 99, savedAt: 'x', profile: {} });
    const loaded = await new SaveSystem(db, null, 5).load();
    expect(loaded.recoveredFrom).toMatch(/newer than this game/);
    expect(loaded.isNew).toBe(true);
  });
});

describe('Save migrations & backups', () => {
  it('migrates v1 saves and rebuilds the reward ledger', () => {
    const v1 = { version: 1, profile: { displayName: 'Old', xp: 25, inspectedBladeIds: ['x'] }, inventory: [{ instanceId: 'i1', bladeId: 'x', acquiredAt: '2026-01-01T00:00:00Z' }, { bad: true }] };
    const save = parseSave(v1);
    expect(save.version).toBe(SAVE_VERSION);
    expect(save.profile.rewardLedger).toContain('inspect:x');
    expect(save.inventory).toHaveLength(1);
    expect(save.inventory[0].condition).toBe('factory-new');
  });

  it('exports and validates backups, rejecting malformed files', () => {
    const save = parseSave({ version: SAVE_VERSION, profile: createProfile(), inventory: [] });
    const backup = createBackup({ appVersion: 'test', save, settings: { quality: 'low' }, catalogLocal: [], assetIndex: [{ recordId: 'r', fileName: 'r.glb', displayName: 'R', byteLength: 1 }] });
    expect(backup.includesAssetFiles).toBe(false);
    const parsed = parseBackup(JSON.stringify(backup));
    expect(parsed.save.profile.displayName).toBe('Collector');
    expect(parsed.warnings.join()).toMatch(/not included/);
    expect(() => parseBackup('{oops')).toThrow(/not valid JSON/);
    expect(() => parseBackup('{"schema":"other"}')).toThrow(/not a Tactical Blades backup/);
    expect(() => parseBackup(JSON.stringify({ ...backup, version: 7 }))).toThrow(/Unsupported backup version/);
    expect(() => parseBackup(JSON.stringify({ ...backup, save: { version: 99, profile: {} } }))).toThrow(/newer/);
  });
});

describe('Local catalog & thumbnails storage', () => {
  it('validates developer entries and refuses unverified "verified" history', async () => {
    expect(sanitizeLocalBlade({ id: 'Bad Id', displayName: 'x' })).toBeNull();
    const clean = sanitizeLocalBlade({ id: 'my-blade', displayName: 'My Blade', category: 'karambit', history: { text: 'Claim', status: 'verified', sources: [] } })!;
    expect(clean.history?.status).toBe('unverified');
    const db = await Database.open(indexedDB, `local-${Math.random()}`);
    const store = new LocalCatalogStore(db);
    await store.put(clean);
    expect((await store.list()).map((b) => b.id)).toEqual(['my-blade']);
    await store.remove('my-blade');
    expect(await store.list()).toEqual([]);
    const thumbs = new ThumbnailCache(db);
    expect(await thumbs.get('missing')).toBeNull();
    await thumbs.put('k', new Blob(['x']));
    expect((await thumbs.get('k'))?.size).toBe(1);
  });
});

import { buildCatalogManifest, parseCatalogManifest } from '../src/data/catalogManifest';
import exampleCatalog from '../docs/examples/catalog-manifest.example.json';

describe('Catalog manifest import/export', () => {
  it('parses the documented example into an available entry', () => {
    const parsed = parseCatalogManifest(exampleCatalog);
    expect(parsed.problems).toEqual([]);
    const reg = new Registry({ ...BASE, bundledBlades: parsed.blades, bundledAssets: parsed.assets });
    const blade = reg.blade('example-tracker-t01')!;
    expect(reg.isAvailable(blade)).toBe(true);
    expect(reg.asset(blade.assetId)?.storage).toEqual({ kind: 'bundled', path: 'assets/models/knives/example-tracker-t01.glb' });
  });

  it('exports local entries with library assets rewritten to bundled paths, and round-trips', () => {
    const reg = new Registry({ ...BASE, libraryRecords: [record('a')], localBlades: [localBlade('my-entry', 'a', ['curved-blades'])] });
    const manifest = buildCatalogManifest([reg.blade('my-entry')!], reg);
    expect(manifest.assets[0].storage).toEqual({ kind: 'bundled', path: 'assets/models/knives/my-entry.glb' });
    expect(manifest.blades[0].assetId).toBe('asset-my-entry');
    const round = parseCatalogManifest(JSON.parse(JSON.stringify(manifest)));
    expect(round.blades.map((b) => b.id)).toEqual(['my-entry']);
    expect(round.assets).toHaveLength(1);
  });

  it('rejects invalid manifests and unsafe asset paths', () => {
    expect(parseCatalogManifest({ schema: 'x' }).problems.join()).toMatch(/Not a Tactical Blades/);
    const bad = parseCatalogManifest({ schema: 'tactical-blades.catalog-manifest', version: 1, blades: [{ id: 'Bad Id' }], assets: [{ id: 'a', storage: { kind: 'bundled', path: '/etc/passwd' } }] });
    expect(bad.blades).toEqual([]);
    expect(bad.assets).toEqual([]);
    expect(bad.problems).toHaveLength(2);
  });
});
