import { describe, expect, it } from 'vitest';
import manifest from '../public/assets/manifest.json';
import { PROP_MODELS, propHalfExtents, validatePropPlacements } from '../src/data/missionProps';
import { MISSIONS } from '../src/data/missions';
import { box, span } from '../src/game/mission/level';
import { parseAssetManifest } from '../src/data/assetManifest';
import { HDRIS, hdriById } from '../src/data/hdris';
import { LIGHTING_PRESETS } from '../src/rendering/LightingPresets';

// Bundled files, as Vite sees them (keys like "../public/assets/models/props/x.glb").
const FILES = new Set([
  ...Object.keys(import.meta.glob('../public/assets/models/**/*.glb')),
  ...Object.keys(import.meta.glob('../public/assets/hdri/*.hdr')),
]);
const bundled = (path: string) => FILES.has(`../public/${path}`);

describe('mission set dressing', () => {
  it('every model file is bundled, CC0 and sourced from an https page', () => {
    for (const [id, m] of Object.entries(PROP_MODELS)) {
      expect(bundled(m.path), id).toBe(true);
      expect(m.license).toBe('CC0-1.0');
      expect(m.sourceURL.startsWith('https://polyhaven.com/a/')).toBe(true);
      expect(m.author.trim().length).toBeGreaterThan(0);
    }
  });

  it('keeps every prop in every level out of walkable space', () => {
    for (const level of MISSIONS) {
      expect(validatePropPlacements(level.obstacles, level.props ?? []), level.id).toEqual([]);
    }
  });

  it('turns footprints with yaw', () => {
    const [hx, hz] = propHalfExtents(PROP_MODELS['old-tyre'], Math.PI / 2);
    expect(hx).toBeCloseTo(0.0825, 4);
    expect(hz).toBeCloseTo(0.3, 4);
  });

  it('rejects props that would stand in the way', () => {
    const crate = box('crate', 0, 0, 1.4, 1.4, 1);
    const wall = span('wall', -5, 5, 5, 5.3, 3);
    const water = span('water', -5, 10, 5, 20, 0.4);
    const ok = validatePropPlacements([crate, wall, water], [
      { model: 'propane-tank', x: 0.2, z: 0, y: 1, mount: 'top' },
      { model: 'industrial-wall-lamp', x: 0, z: 4.92, y: 2.5, mount: 'wall' },
      { model: 'old-tyre', x: 0, z: 12, y: -0.5, mount: 'water' },
    ]);
    expect(ok).toEqual([]);
    const bad = validatePropPlacements([crate, wall, water], [
      { model: 'propane-tank', x: 3, z: 0, y: 0, mount: 'top' }, // on open ground
      { model: 'propane-tank', x: 0.2, z: 0, y: 0.4, mount: 'top' }, // sunk into the crate
      { model: 'propane-tank', x: 0, z: 4.8, y: 1.2, mount: 'wall' }, // at head height, sticks out (and nothing holds it)
      { model: 'industrial-wall-lamp', x: 0, z: 2, y: 2.5, mount: 'wall' }, // no wall there
      { model: 'old-tyre', x: 0, z: 8, y: 0, mount: 'water' }, // on land
      { model: 'no-such-model', x: 0, z: 0, y: 0, mount: 'top' },
    ]);
    // Every bad prop is reported (some for more than one reason).
    expect(new Set(bad.map((m) => m.match(/^prop (\d+)/)![1])).size).toBe(6);
  });
});

describe('bundled knife manifest', () => {
  it('parses cleanly, every entry licensed with its model file present', () => {
    const { entries, problems } = parseAssetManifest(manifest);
    expect(problems).toEqual([]);
    expect(entries.length).toBeGreaterThanOrEqual(3);
    for (const e of entries) {
      expect(e.assetStatus).toBe('licensed');
      expect(bundled(e.modelPath!), e.id).toBe(true);
      expect(e.sourceURL?.startsWith('https://')).toBe(true);
      expect(e.license).toMatch(/CC0/);
    }
  });
});

describe('bundled HDRIs', () => {
  it('are bundled, CC0 and sourced from an https page', () => {
    for (const [id, h] of Object.entries(HDRIS)) {
      expect(bundled(h.path), id).toBe(true);
      expect(h.license).toBe('CC0-1.0');
      expect(h.sourceURL.startsWith('https://polyhaven.com/a/')).toBe(true);
      expect(h.author.trim().length).toBeGreaterThan(0);
    }
  });

  it('are the only HDRIs levels and lighting presets point at', () => {
    for (const level of MISSIONS) if (level.reflectionHdri !== undefined) expect(hdriById(level.reflectionHdri), level.id).not.toBeNull();
    for (const p of Object.values(LIGHTING_PRESETS)) if (p.hdriPath) expect(bundled(p.hdriPath), p.id).toBe(true);
    expect(hdriById('constructor')).toBeNull();
    expect(hdriById(undefined)).toBeNull();
  });
});
