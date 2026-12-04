import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import type { GameEvents } from '../src/core/GameEvents';
import { BUILTIN_ASSETS, BUILTIN_BLADES, COLLECTIONS, MANUFACTURER_GROUPS, VARIANTS } from '../src/data/builtinCatalog';
import { KNIVES } from '../src/data/knives';
import { MISSIONS } from '../src/data/missions';
import { DEFAULT_PRESENTATION } from '../src/data/presentation';
import {
  createArmoury,
  DEFAULT_MISSION_REWARD,
  FINISH_PRICE,
  MISSION_REWARDS,
  missionFinishes,
  missionRewards,
  recordMissionRun,
  resolveLoadout,
  type MissionRun,
} from '../src/game/Armoury';
import { ArmouryError, GameSession } from '../src/game/GameSession';
import { createInstance } from '../src/game/Inventory';
import { validateKnife } from '../src/game/mission/knives';
import { validateLevel } from '../src/game/mission/level';
import { grantReward } from '../src/game/Progression';
import { libraryBladeId, Registry, type RegistrySources } from '../src/game/Registry';
import type { MissionRecord } from '../src/game/types';
import type { StoredAssetRecord } from '../src/state/AssetLibrary';
import type { CatalogCategory } from '../src/data/catalogTypes';
import { Database } from '../src/state/db/Database';
import { createProfile, migrateSave, parseSave, sanitizeArmoury, sanitizeMissionRecords, SAVE_VERSION } from '../src/state/SaveGame';
import { SaveSystem } from '../src/state/SaveSystem';

const BASE: RegistrySources = { blades: BUILTIN_BLADES, assets: BUILTIN_ASSETS, variants: VARIANTS, collections: COLLECTIONS, manufacturers: MANUFACTURER_GROUPS };
const FINISHES = missionFinishes(VARIANTS);
const CATALOG = { knives: KNIVES, finishes: FINISHES, missions: MISSIONS.map((m) => ({ id: m.id, name: m.name, intel: m.intel?.length ?? 0 })) };

/** An imported library model of the given workshop category. */
function record(id: string, category: CatalogCategory): StoredAssetRecord {
  return {
    id, fileName: `${id}.glb`, byteLength: 1000, importedAt: Date.UTC(2026, 5, 1), updatedAt: Date.UTC(2026, 5, 1),
    entry: { id, displayName: `Model ${id}`, manufacturer: 'Fictional Forge', category, description: 'd', modelPath: null, thumbnailPath: null, cosmeticVariants: [], rarity: 'rare', assetAuthor: 'me', sourceURL: null, license: 'mine', attribution: null, assetStatus: 'user-imported' },
    presentation: { ...DEFAULT_PRESENTATION },
    stats: { triangles: 12000, vertices: 9000, meshes: 1, materials: 1, textures: 3, maxTextureSize: 2048, textureMemoryBytes: 1, boundsSize: [0.25, 0.04, 0.01] },
    thumbnail: null,
  };
}

const registry = new Registry({ ...BASE, libraryRecords: [record('kar', 'karambit'), record('trk', 'tracker'), record('fold', 'folding-knife')] });

async function newSession() {
  const db = await Database.open(indexedDB, `armoury-${Math.random()}`);
  const bus = new EventBus<GameEvents>();
  const saves = new SaveSystem(db, bus, 5);
  const loaded = await saves.load();
  return { bus, saves, session: new GameSession(registry, loaded.save, bus, saves, CATALOG) };
}

const run = (patch: Partial<MissionRun> = {}): MissionRun => ({ missionId: 'low-tide', completed: true, rank: 'professional', score: 2000, time: 300, intelIds: [], knifeId: 'karambit', at: '2026-12-03T00:00:00.000Z', ...patch });

describe('armoury data (Phase M5)', () => {
  it('every knife has a valid price and workshop link; one knife is issued free', () => {
    for (const k of KNIVES) expect(validateKnife(k)).toEqual([]);
    expect(KNIVES.filter((k) => k.price === 0).map((k) => k.id)).toEqual(['karambit']);
    expect(validateKnife({ ...KNIVES[1], price: -5 })).toContain('tanto: price must be an integer 0–10000');
    expect(validateKnife({ ...KNIVES[1], workshopCategories: ['laser-sword' as never] })).toContain('tanto: unknown workshop category laser-sword');
  });

  it('maps only whole-object, available workshop finishes onto mission knives, priced by rarity', () => {
    const ids = FINISHES.map((f) => f.id);
    expect(ids).toContain('black-edition');
    expect(ids).not.toContain('custom-finish'); // unavailable
    expect(ids.some((id) => id.startsWith('demo-'))).toBe(false); // asset-specific
    const black = FINISHES.find((f) => f.id === 'black-edition')!;
    expect(black.price).toBe(FINISH_PRICE.rare);
    expect(black).toMatchObject({ color: '#3a3b3e', metalness: 0.55, roughness: 0.5 });
  });

  it('levels declare valid first-completion rewards', () => {
    for (const m of MISSIONS) {
      expect(m.reward).toBeDefined();
      expect(validateLevel(m)).toEqual([]);
    }
    expect(validateLevel({ ...MISSIONS[0], reward: { xp: -1, credits: 10 } })).toContain('Reward must be whole XP and credits in 0–5000.');
  });
});

describe('loadout resolution', () => {
  const kar = createInstance(registry, libraryBladeId('kar'), { source: 'import', variantId: 'desert-collection' });
  const fold = createInstance(registry, libraryBladeId('fold'), { source: 'import' });

  it('falls back to an owned knife when the equipped one is not owned', () => {
    const a = createArmoury(KNIVES);
    a.loadout.knifeId = 'trench';
    expect(resolveLoadout(a, registry, [], KNIVES, FINISHES).knife.id).toBe('karambit');
    a.ownedKnifeIds.push('trench');
    expect(resolveLoadout(a, registry, [], KNIVES, FINISHES).knife.id).toBe('trench');
  });

  it('an inventory item of a linked category issues the knife and carries its name and finish', () => {
    const trk = createInstance(registry, libraryBladeId('trk'), { source: 'import', variantId: 'black-edition' });
    trk.customName = 'Old Faithful';
    const a = createArmoury(KNIVES);
    a.loadout = { knifeId: 'tracker', instanceId: trk.instanceId };
    a.knifeFinish.tracker = 'arctic-collection'; // ignored: the item's finish wins
    const l = resolveLoadout(a, registry, [trk, fold], KNIVES, FINISHES);
    expect(l.knife.id).toBe('tracker');
    expect(l.itemName).toBe('Old Faithful');
    expect(l.finish?.id).toBe('black-edition');
    // Without the item the tracker is not owned any more.
    expect(resolveLoadout(a, registry, [fold], KNIVES, FINISHES).knife.id).toBe('karambit');
  });

  it('an item that does not match the knife is ignored; armoury finishes need to be unlocked', () => {
    const a = createArmoury(KNIVES);
    a.loadout = { knifeId: 'karambit', instanceId: fold.instanceId };
    a.knifeFinish.karambit = 'desert-collection';
    expect(resolveLoadout(a, registry, [fold], KNIVES, FINISHES)).toMatchObject({ item: null, finish: null });
    // Owning any item in that finish carries it over from the workshop.
    expect(resolveLoadout(a, registry, [fold, kar], KNIVES, FINISHES).finish?.id).toBe('desert-collection');
  });
});

describe('mission rewards and records', () => {
  it('pays nothing for failed runs and cumulative keys for ranks', () => {
    expect(missionRewards({ missionId: 'm', completed: false, rank: 'compromised', intelIds: ['a'], runId: 'r' })).toEqual([]);
    const pro = missionRewards({ missionId: 'm', completed: true, rank: 'professional', intelIds: [], runId: 'r1' }).map((g) => g.key);
    expect(pro).toEqual(['mission:m:complete', 'mission:m:run:r1']);
    const ghost = missionRewards({ missionId: 'm', completed: true, rank: 'ghost', intelIds: ['roster'], runId: 'r2', completion: { xp: 200, credits: 300 } });
    expect(ghost.map((g) => g.key)).toEqual(['mission:m:complete', 'mission:m:rank:shadow', 'mission:m:rank:ghost', 'mission:m:intel:roster', 'mission:m:run:r2']);
    expect(ghost[0]).toMatchObject({ xp: 200, credits: 300 });
    expect(ghost.at(-1)).toMatchObject({ xp: 0, credits: MISSION_REWARDS.fieldPay.ghost });
  });

  it('the ledger pays each key once, credits included', () => {
    const p = createProfile();
    expect(grantReward(p, 'mission:m:complete', 100, 150)).toMatchObject({ granted: true, xp: 100, credits: 150 });
    expect(grantReward(p, 'mission:m:complete', 100, 150).granted).toBe(false);
    expect(grantReward(p, 'mission:m:run:x', 0, 50).granted).toBe(true);
    expect(p.armoury.credits).toBe(200);
    expect(p.xp).toBe(100);
  });

  it('keeps best rank, score and time, and only extracted intel', () => {
    const records: MissionRecord[] = [];
    const first = recordMissionRun(records, run({ intelIds: ['a'] }));
    expect(first).toMatchObject({ firstCompletion: true, newBestRank: true, newBestScore: true, newBestTime: true });
    const failed = recordMissionRun(records, run({ completed: false, rank: 'compromised', intelIds: ['b'], score: 0 }));
    expect(failed.record).toMatchObject({ failures: 1, completions: 1, intelFound: ['a'], lastResult: { outcome: 'failed', rank: 'compromised' } });
    const better = recordMissionRun(records, run({ rank: 'ghost', score: 2500, time: 400, intelIds: ['b'] }));
    expect(better).toMatchObject({ firstCompletion: false, newBestRank: true, newBestScore: true, newBestTime: false });
    const worse = recordMissionRun(records, run({ rank: 'shadow', score: 1500, time: 200 }));
    expect(worse).toMatchObject({ newBestRank: false, newBestScore: false, newBestTime: true });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ completions: 3, bestRank: 'ghost', bestScore: 2500, bestTime: 200, intelFound: ['a', 'b'] });
  });
});

describe('save v3 (Phase M5)', () => {
  it('migrates a v2 save: starter armoury, no credits, no records; old rewards stay claimed', () => {
    const v2 = { schema: 'tactical-blades.save', version: 2, savedAt: '2026-11-01T00:00:00.000Z', profile: { ...createProfile(), armoury: undefined, missions: undefined, xp: 300, rewardLedger: ['inspect:x'] }, inventory: [] };
    const migrated = migrateSave(JSON.parse(JSON.stringify(v2)));
    expect(migrated.version).toBe(3);
    const save = parseSave(JSON.parse(JSON.stringify(v2)));
    expect(SAVE_VERSION).toBe(3);
    expect(save.profile.armoury).toEqual(createArmoury(KNIVES));
    expect(save.profile.missions).toEqual([]);
    expect(save.profile.rewardLedger).toEqual(['inspect:x']);
    expect(save.profile.xp).toBe(300);
  });

  it('repairs a tampered armoury and drops invalid mission records', () => {
    const a = sanitizeArmoury({ credits: -50, ownedKnifeIds: ['tanto', '<script>', 42], ownedFinishIds: 'x', knifeFinish: { tanto: 'black-edition', karambit: 7, 'BAD KEY': 'x' }, loadout: { knifeId: '!!', instanceId: 5 } });
    expect(a).toEqual({ credits: 0, ownedKnifeIds: ['karambit', 'tanto'], ownedFinishIds: [], knifeFinish: { tanto: 'black-edition', karambit: null }, loadout: { knifeId: 'karambit', instanceId: null } });
    expect(sanitizeArmoury(null)).toEqual(createArmoury(KNIVES));
    const records = sanitizeMissionRecords(
      [
        { missionId: 'low-tide', attempts: 3, completions: 1, failures: 2, bestRank: 'legend', bestScore: 2100, bestTime: -4, intelFound: ['roster', 9], lastResult: { outcome: 'complete', rank: 'ghost', score: 2100, time: 300, knifeId: 'tanto', at: 'nope' } },
        { missionId: 'low-tide', attempts: 99 },
        { missionId: 'NOT VALID' },
        'garbage',
      ],
      '2026-01-01T00:00:00.000Z',
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ attempts: 3, bestRank: null, bestTime: null, intelFound: ['roster'], lastResult: { outcome: 'complete', rank: 'ghost', at: '2026-01-01T00:00:00.000Z' } });
  });
});

describe('GameSession armoury (Phase M5)', () => {
  it('records a mission once per run, pays rewards and unlocks mission achievements', async () => {
    const { session, bus } = await newSession();
    const events: string[] = [];
    for (const type of ['MISSION_RECORDED', 'CREDITS_CHANGED', 'ACHIEVEMENT_UNLOCKED'] as const) bus.on(type, () => events.push(type));
    session.recordMissionStart('low-tide');
    const intel = MISSIONS.find((m) => m.id === 'low-tide')!.intel!.map((i) => i.id);
    const base = { missionId: 'low-tide', completed: true, rank: 'ghost' as const, score: 3000, time: 420, intelIds: intel, knifeId: 'karambit', completion: { xp: 200, credits: 300 } };
    const first = session.recordMissionResult({ ...base, runId: 'run-1' });
    // 300 + 100 (shadow) + 150 (ghost) + 3 × 50 (intel) + 100 (field pay)
    expect(first.credits).toBe(800);
    expect(first.xp).toBe(200 + 75 + 125 + 3 * 25);
    expect(first.firstCompletion).toBe(true);
    const unlocked = session.profile.achievements.map((a) => a.id);
    expect(unlocked).toEqual(expect.arrayContaining(['first-operation', 'unseen', 'full-dossier']));
    // The same run again pays nothing; a new run pays only its field pay.
    expect(session.recordMissionResult({ ...base, runId: 'run-1' }).credits).toBe(0);
    expect(session.recordMissionResult({ ...base, runId: 'run-2' })).toMatchObject({ credits: 100, xp: 0 });
    expect(session.credits).toBe(900);
    expect(session.missionRecord('low-tide')).toMatchObject({ attempts: 1, completions: 3, bestRank: 'ghost', intelFound: intel });
    expect(events).toContain('MISSION_RECORDED');
    expect(events).toContain('CREDITS_CHANGED');
  });

  it('buys knives and finishes with credits, never below zero, and equips them', async () => {
    const { session } = await newSession();
    expect(() => session.purchaseKnife('tanto')).toThrow(ArmouryError);
    expect(() => session.equipKnife('tanto')).toThrow(ArmouryError);
    session.developerGrantCredits(400);
    session.purchaseKnife('tanto');
    expect(session.credits).toBe(150);
    expect(() => session.purchaseKnife('tanto')).toThrow(/already/);
    session.equipKnife('tanto');
    expect(session.loadout().knife.id).toBe('tanto');
    expect(() => session.setKnifeFinish('tanto', 'satin-edition')).toThrow(ArmouryError);
    session.purchaseFinish('satin-edition');
    expect(session.credits).toBe(50);
    session.setKnifeFinish('tanto', 'satin-edition');
    expect(session.loadout().finish?.id).toBe('satin-edition');
    expect(() => session.purchaseFinish('collector-gold')).toThrow(/Not enough credits/);
    expect(session.credits).toBe(50);
  });

  it('owned inventory items issue their knife type and can be carried', async () => {
    const { session } = await newSession();
    const item = session.acquire(libraryBladeId('trk'), 'import', 'woodland-collection');
    expect(session.knivesForItem(item).map((k) => k.id)).toEqual(['tracker']);
    session.equipKnife('tracker', item.instanceId);
    const l = session.loadout();
    expect(l).toMatchObject({ knife: { id: 'tracker' }, item: { instanceId: item.instanceId }, finish: { id: 'woodland-collection' } });
    // The finish also became available for the armoury knives.
    session.setKnifeFinish('karambit', 'woodland-collection');
    const other = session.acquire(libraryBladeId('fold'), 'import');
    expect(() => session.equipKnife('tracker', other.instanceId)).toThrow(ArmouryError);
  });

  it('persists armoury and records through a save round-trip', async () => {
    const { session, saves } = await newSession();
    session.developerGrantCredits(300);
    session.purchaseKnife('tanto');
    session.recordMissionResult({ missionId: 'test-compound', completed: true, rank: 'professional', score: 1800, time: 200, intelIds: [], knifeId: 'tanto', runId: 'r' });
    await session.saveNow();
    const reloaded = await saves.load();
    expect(reloaded.save.profile.armoury.ownedKnifeIds).toEqual(['karambit', 'tanto']);
    expect(reloaded.save.profile.armoury.credits).toBe(300 - 250 + DEFAULT_MISSION_REWARD.credits + MISSION_REWARDS.fieldPay.professional);
    expect(reloaded.save.profile.missions[0]).toMatchObject({ missionId: 'test-compound', bestRank: 'professional', bestScore: 1800 });
  });
});
