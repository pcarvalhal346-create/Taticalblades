import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Texture } from 'three';
import { analyzeGltf, worstSeverity } from '../src/assets/AssetAnalyzer';
import { Database, MIGRATIONS } from '../src/state/db/Database';
import { AssetLibrary, type StoredAssetRecord } from '../src/state/AssetLibrary';
import { DEFAULT_PRESENTATION, sanitizePresentation } from '../src/data/presentation';
import { computeBoxFramingDistance, VIEW_PRESETS } from '../src/camera/framing';
import { createDefaultSettings, sanitizeSettings } from '../src/state/SettingsStore';
import { LIGHTING_PRESETS, LIGHTING_PRESET_ORDER, isLightingPresetId } from '../src/rendering/LightingPresets';

describe('AssetAnalyzer', () => {
  it('reports real statistics and flags issues', () => {
    const tex = new Texture({ width: 4096, height: 4096 });
    const mat = new MeshStandardMaterial({ map: tex });
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(new Float32Array(9 * 3), 3)); // 3 triangles, no normals/uv
    const scene = new Group().add(new Mesh(geo, mat), new Mesh(new BoxGeometry(0.2, 0.03, 0.005), new MeshBasicMaterial({ name: 'flat' })));
    const report = analyzeGltf(
      { scene, animations: [{}], parser: { json: { extensionsUsed: ['EXT_unknown_thing'], extensionsRequired: [] } } },
      { fileName: 'test.glb', fileSize: 8 * 1024 * 1024 },
    );
    expect(report.triangles).toBe(3 + 12);
    expect(report.meshes).toBe(2);
    expect(report.materials).toBe(2);
    expect(report.textures[0]).toMatchObject({ width: 4096, height: 4096 });
    expect(report.textureMemoryBytes).toBeGreaterThan(4096 * 4096 * 4);
    const codes = report.issues.map((i) => i.code);
    for (const code of ['missing-normals', 'missing-uvs', 'texture-large', 'file-large', 'unsupported-extension', 'unlit-material', 'animations', 'unnamed-materials']) {
      expect(codes).toContain(code);
    }
    expect(worstSeverity(report.issues)).toBe('warning');
  });

  it('flags unsupported required extensions as errors and single-material limits', () => {
    const scene = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'm' })));
    const report = analyzeGltf({ scene, parser: { json: { extensionsUsed: ['X_req'], extensionsRequired: ['X_req'] } } }, { fileName: 'a', fileSize: 10 });
    expect(report.issues.find((i) => i.code === 'unsupported-required-extension')?.severity).toBe('error');
    expect(report.issues.map((i) => i.code)).toContain('single-material');
  });
});

describe('IndexedDB asset library', () => {
  const record = (id: string, importedAt: number): StoredAssetRecord => ({
    id,
    fileName: `${id}.glb`,
    byteLength: 3,
    importedAt,
    updatedAt: importedAt,
    entry: {
      id, displayName: id, manufacturer: 'Fictional', category: 'tracker', description: '', modelPath: null, thumbnailPath: null,
      cosmeticVariants: [], rarity: 'standard', assetAuthor: null, sourceURL: null, license: null, attribution: null, assetStatus: 'user-imported',
    },
    presentation: { ...DEFAULT_PRESENTATION, scale: 1.2 },
    stats: { triangles: 1, vertices: 3, meshes: 1, materials: 1, textures: 0, maxTextureSize: 0, textureMemoryBytes: 0, boundsSize: [1, 1, 1] },
    thumbnail: null,
  });

  it('saves, lists, updates and removes records with their files atomically', async () => {
    const db = await Database.open(indexedDB, `test-${Math.random()}`);
    expect(db.version).toBe(MIGRATIONS.length);
    const lib = new AssetLibrary(db);
    let changes = 0;
    lib.onChange(() => changes++);
    await lib.save(record('a', 1), new Blob([new Uint8Array([1, 2, 3])]));
    await lib.save(record('b', 2), new Blob([new Uint8Array([4])]));
    expect((await lib.list()).map((r) => r.id)).toEqual(['b', 'a']); // newest first
    expect((await lib.getFile('a')).size).toBe(3);
    const updated = await lib.update('a', { entry: { ...record('a', 1).entry, displayName: 'Renamed' } });
    expect(updated.entry.displayName).toBe('Renamed');
    expect(updated.presentation.scale).toBe(1.2);
    await lib.remove('a');
    expect((await lib.list()).map((r) => r.id)).toEqual(['b']);
    await expect(lib.getFile('a')).rejects.toThrow(/missing/);
    expect(changes).toBe(4);
    db.close();
  });

  it('reports unavailable storage clearly', async () => {
    await expect(Database.open(null)).rejects.toMatchObject({ kind: 'unavailable' });
  });
});

describe('presentation, framing, settings', () => {
  it('sanitises untrusted presentation data', () => {
    const p = sanitizePresentation({ scale: 99, rotationDeg: [90, 'x', 0], centerMode: 'weird', lightingPreset: 'cinematic', mode: 'floating', defaultView: { azimuth: 1, polar: 9 } });
    expect(p.scale).toBe(3);
    expect(p.rotationDeg).toEqual([90, 0, 0]);
    expect(p.centerMode).toBe('bounds');
    expect(p.lightingPreset).toBe('cinematic');
    expect(p.mode).toBe('floating');
    expect(p.defaultView!.polar).toBeLessThan(Math.PI);
    expect(sanitizePresentation(null)).toEqual(DEFAULT_PRESENTATION);
  });

  it('box framing keeps long thin objects in view from every preset view', () => {
    const size: [number, number, number] = [2.4, 0.4, 0.05];
    for (const v of Object.values(VIEW_PRESETS)) {
      const d = computeBoxFramingDistance(size, v.azimuth, v.polar, 32, 0.5);
      expect(d).toBeGreaterThan(0.2);
      // Portrait screens need more distance than landscape.
      expect(d).toBeGreaterThanOrEqual(computeBoxFramingDistance(size, v.azimuth, v.polar, 32, 1.8) - 1e-9);
    }
    // Front view of a blade (long axis across the screen) needs more distance than end-on.
    expect(computeBoxFramingDistance(size, 0, Math.PI / 2, 32, 1)).toBeGreaterThan(computeBoxFramingDistance(size, Math.PI / 2, Math.PI / 2, 32, 1));
  });

  it('settings accept new Phase 02 fields and reject invalid ones', () => {
    const defaults = createDefaultSettings('low');
    expect(sanitizeSettings({ lightingPreset: 'photo', presentationMode: 'floating', adaptiveQuality: false }, defaults)).toMatchObject({
      lightingPreset: 'photo',
      presentationMode: 'floating',
      adaptiveQuality: false,
    });
    expect(sanitizeSettings({ lightingPreset: 'neon', presentationMode: 'space' }, defaults)).toMatchObject({ lightingPreset: 'industrial', presentationMode: 'bench' });
  });

  it('lighting presets are complete and physically plausible', () => {
    expect(LIGHTING_PRESET_ORDER).toHaveLength(5);
    for (const id of LIGHTING_PRESET_ORDER) {
      const p = LIGHTING_PRESETS[id];
      expect(isLightingPresetId(id)).toBe(true);
      expect(p.exposure).toBeGreaterThan(0.5);
      expect(p.exposure).toBeLessThan(1.5);
      expect(p.studio.panels.length).toBeGreaterThan(0);
    }
  });
});

import { mergeCatalog, parseAssetManifest } from '../src/data/assetManifest';
import { CATALOG } from '../src/data/catalog';
import example from '../docs/examples/asset-manifest.example.json';

describe('asset manifest', () => {
  it('parses the documented example and merges it over placeholder slots', () => {
    const { entries, problems } = parseAssetManifest(example);
    expect(problems).toEqual([]);
    expect(entries[0].presentation?.lightingPreset).toBe('industrial');
    const merged = mergeCatalog(CATALOG, entries);
    expect(merged.length).toBe(CATALOG.length);
    expect(merged.find((e) => e.id === 'slot-tracker')?.assetStatus).toBe('in-review');
  });

  it('skips invalid entries and rejects unknown versions', () => {
    const { entries, problems } = parseAssetManifest({
      schema: 'tactical-blades.asset-manifest',
      version: 1,
      assets: [{ id: 'x', displayName: 'X', manufacturer: 'm', category: 'tracker', modelPath: 'a.glb', assetStatus: 'licensed' }],
    });
    expect(entries).toEqual([]);
    expect(problems.join()).toMatch(/license/);
    expect(parseAssetManifest({ version: 9, assets: [] }).problems.join()).toMatch(/version/);
  });
});
