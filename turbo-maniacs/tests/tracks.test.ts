import { describe, expect, it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { TRACKS } from '../src/tracks/trackDefs';
import { TrackLayout } from '../src/tracks/TrackLayout';

const layouts = TRACKS.map((t) => new TrackLayout(t));

describe('track layouts', () => {
  it('has six original circuits with unique ids and themes', () => {
    expect(TRACKS).toHaveLength(6);
    expect(new Set(TRACKS.map((t) => t.id)).size).toBe(6);
    expect(new Set(TRACKS.map((t) => t.theme)).size).toBe(6);
  });

  for (const L of layouts) {
    describe(L.def.name, () => {
      it('has a raceable lap length', () => {
        expect(L.path.length).toBeGreaterThan(850);
        expect(L.path.length).toBeLessThan(1900);
      });

      it('never runs a road section too close to another (no accidental overlaps)', () => {
        const p = L.path;
        let worst = Infinity;
        let where = '';
        for (let i = 0; i < p.count; i += 2) {
          for (let j = 0; j < p.count; j += 2) {
            const ds = Math.abs(p.delta(i * p.spacing, j * p.spacing));
            if (ds < 90) continue;
            const d = Math.hypot(p.px[i]! - p.px[j]!, p.pz[i]! - p.pz[j]!);
            const need = (p.width[i]! + p.width[j]!) / 2 + 12;
            if (d - need < worst) { worst = d - need; where = `${i}/${j} d=${d.toFixed(1)}`; }
          }
        }
        expect(worst, where).toBeGreaterThan(0);
      });

      it('has shortcuts that are really shorter and do not touch other road sections', () => {
        for (const sc of L.shortcuts) {
          expect(sc.path.length, sc.def.name).toBeLessThan(sc.mainDistance);
          const p = L.path;
          for (let i = 6; i < sc.path.count - 6; i++) {
            const x = sc.path.px[i]!;
            const z = sc.path.pz[i]!;
            for (let j = 0; j < p.count; j++) {
              const s = j * p.spacing;
              // ignore the main road right at the branch points
              if (Math.abs(p.delta(sc.fromS, s)) < 30 || Math.abs(p.delta(sc.toS, s)) < 30) continue;
              const d = Math.hypot(x - p.px[j]!, z - p.pz[j]!);
              expect(d, `${sc.def.name} sample ${i} vs main ${j}`).toBeGreaterThan(p.width[j]! / 2 + sc.def.width / 2 + 3);
            }
          }
        }
      });

      it('places checkpoints in order, outside shortcut ranges, finish line first', () => {
        const cps = L.checkpoints;
        expect(cps.length).toBeGreaterThanOrEqual(6);
        expect(cps[0]!.s).toBe(0);
        for (let i = 1; i < cps.length; i++) expect(cps[i]!.s).toBeGreaterThan(cps[i - 1]!.s);
        for (const sc of L.shortcuts) {
          for (const cp of cps.slice(1)) {
            const inside = L.path.delta(sc.fromS, cp.s) > -1 && L.path.delta(cp.s, sc.toS) > -1;
            expect(inside, `${sc.def.name} skips checkpoint at ${cp.s.toFixed(0)}`).toBe(false);
          }
        }
      });

      it('fits eight karts on the grid behind the line', () => {
        for (let i = 0; i < 8; i++) {
          const g = L.gridSlot(i);
          expect(Number.isFinite(g.x + g.y + g.z + g.heading)).toBe(true);
          expect(L.path.delta(g.s, 0)).toBeGreaterThan(0);
        }
      });
    });
  }
});

if (process.env.DUMP_TRACKS) {
  mkdirSync('scripts/.cache', { recursive: true });
  for (const L of layouts) {
    const b = L.path.bounds(40);
    const pts = (path: typeof L.path) => Array.from({ length: path.count }, (_, i) => `${path.px[i]!.toFixed(1)},${path.pz[i]!.toFixed(1)}`).join(' ');
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.minX} ${b.minZ} ${b.maxX - b.minX} ${b.maxZ - b.minZ}" width="800" height="${(800 * (b.maxZ - b.minZ)) / (b.maxX - b.minX)}"><rect x="${b.minX}" y="${b.minZ}" width="100%" height="100%" fill="#223"/>`;
    svg += `<polygon points="${pts(L.path)}" fill="none" stroke="#999" stroke-width="${L.def.width}" stroke-linejoin="round"/>`;
    for (const sc of L.shortcuts) svg += `<polyline points="${pts(sc.path)}" fill="none" stroke="#c84" stroke-width="${sc.def.width}"/>`;
    for (const cp of L.checkpoints) svg += `<line x1="${cp.x - cp.rx * cp.halfWidth}" y1="${cp.z - cp.rz * cp.halfWidth}" x2="${cp.x + cp.rx * cp.halfWidth}" y2="${cp.z + cp.rz * cp.halfWidth}" stroke="#4f4" stroke-width="1.5"/>`;
    L.def.points.forEach((p, i) => (svg += `<text x="${p.x * L.def.scale}" y="${p.z * L.def.scale}" fill="#ff0" font-size="9">${i}</text>`));
    for (let i = 0; i < 8; i++) { const g = L.gridSlot(i); svg += `<circle cx="${g.x}" cy="${g.z}" r="1.5" fill="#f0f"/>`; }
    svg += '</svg>';
    writeFileSync(`scripts/.cache/${L.def.id}.svg`, svg);
  }
}
