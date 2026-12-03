import { describe, expect, it } from 'vitest';
import { GrandPrix } from '../src/game-modes/GrandPrix';
import { GhostRecorder, isGhost } from '../src/game-modes/Ghost';
import { CUPS, GP_POINTS, sanitizeProgress, sanitizeSettings, DEFAULT_SETTINGS } from '../src/core/Store';
import { ITEM_IDS, itemWeights, rollItem } from '../src/weapons/itemTable';
import { createRng } from '../src/utils/math';
import { ROSTER } from '../src/characters/roster';
import { STAT_BUDGET, statTotal } from '../src/vehicles/KartStats';
import { KartPhysics } from '../src/vehicles/KartPhysics';

describe('grand prix', () => {
  const field = ROSTER.filter((r) => !r.kartAsset.match(/purple_skull|blue_turbo|red_flame|orange_wrench/)).map((r) => r.id);
  it('accumulates points over 4 races and awards trophies', () => {
    const gp = new GrandPrix(CUPS[0]!, 'normal', ['nitro-jack'], field);
    expect(gp.totalRaces).toBe(4);
    expect(gp.gridOrder().slice(-1)[0]).toBe('nitro-jack');
    for (let race = 0; race < 4; race++) {
      gp.addResult(field.map((c, i) => ({ characterId: c, position: c === 'nitro-jack' ? 1 : i + 1 + (i === 0 ? 1 : 0), human: c === 'nitro-jack' ? 0 : -1 })));
    }
    expect(gp.finished).toBe(true);
    expect(gp.points.get('nitro-jack')).toBe(GP_POINTS[0]! * 4);
    expect(gp.trophyFor('nitro-jack')).toBe('gold');
    expect(gp.standings()[0]!.characterId).toBe('nitro-jack');
  });
  it('gives no trophy outside the top 3', () => {
    const gp = new GrandPrix(CUPS[1]!, 'easy', ['rocco'], field);
    for (let race = 0; race < 4; race++) {
      const order = field.filter((c) => c !== 'rocco');
      order.push('rocco');
      gp.addResult(order.map((c, i) => ({ characterId: c, position: i + 1, human: c === 'rocco' ? 0 : -1 })));
    }
    expect(gp.rankOf('rocco')).toBe(8);
    expect(gp.trophyFor('rocco')).toBeNull();
  });
});

describe('items', () => {
  it('weights favour catch-up items at the back', () => {
    const front = itemWeights(0);
    const back = itemWeights(1);
    expect(back.turbo).toBeGreaterThan(front.turbo);
    expect(front.thunder).toBe(0);
    expect(back.thunder).toBeGreaterThan(0);
  });
  it('rolls every item eventually and respects exclusions', () => {
    const rand = createRng(7);
    const seen = new Set<string>();
    for (let i = 0; i < 4000; i++) seen.add(rollItem(1 + (i % 8), 8, rand));
    expect(seen.size).toBe(ITEM_IDS.length);
    for (let i = 0; i < 500; i++) expect(rollItem(8, 8, rand, ['thunder'])).not.toBe('thunder');
  });
});

describe('roster', () => {
  it('has 12 balanced characters with unique ids', () => {
    expect(ROSTER).toHaveLength(12);
    expect(new Set(ROSTER.map((r) => r.id)).size).toBe(ROSTER.length);
    for (const c of ROSTER) expect(statTotal(c.stats)).toBe(STAT_BUDGET);
  });
});

describe('save data', () => {
  it('sanitizes garbage settings to defaults', () => {
    expect(sanitizeSettings('nope')).toEqual(DEFAULT_SETTINGS);
    const s = sanitizeSettings({ master: 5, quality: 'ultra', difficulty: 'hard' });
    expect(s.master).toBe(1);
    expect(s.quality).toBe('auto');
    expect(s.difficulty).toBe('hard');
  });
  it('sanitizes progress', () => {
    const p = sanitizeProgress({ coins: -5, trophies: { 'sun-cup:normal': 'gold', x: 'platinum' }, ownedPaints: ['mint', 'bogus'], records: { t: { bestLap: 30, bestRace: 'x' } } });
    expect(p.coins).toBe(0);
    expect(p.trophies).toEqual({ 'sun-cup:normal': 'gold' });
    expect(p.ownedPaints).toEqual(['factory', 'mint']);
    expect(p.records.t!.bestLap).toBe(30);
    expect(p.records.t!.bestRace).toBe(Infinity);
  });
});

describe('ghost', () => {
  it('records and interpolates', () => {
    const rec = new GhostRecorder('t', 'vex');
    const k = new KartPhysics(ROSTER[0]!.stats);
    for (let i = 0; i <= 60; i++) {
      k.x = i;
      rec.sample(i / 60, k);
    }
    const g = rec.finish(1);
    expect(isGhost(g)).toBe(true);
    const mid = GhostRecorder.sampleAt(g, 0.5)!;
    expect(mid.x).toBeCloseTo(30, 0);
    expect(isGhost({ ...g, frames: [1, 2, 3] })).toBe(false);
  });
});
