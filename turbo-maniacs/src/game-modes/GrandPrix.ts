import type { Difficulty } from '../ai/AIDriver';
import { GP_POINTS, type Cup, type Trophy } from '../core/Store';

export interface GPRow {
  characterId: string;
  position: number;
  human: number;
}

export interface GPStanding {
  characterId: string;
  points: number;
  lastPosition: number;
  human: number;
}

/** Grand Prix: 4 races, cumulative points (pure logic, unit-tested). */
export class GrandPrix {
  race = 0;
  readonly points = new Map<string, number>();
  readonly lastPosition = new Map<string, number>();
  readonly history: GPRow[][] = [];

  constructor(
    readonly cup: Cup,
    readonly difficulty: Difficulty,
    /** Human characters in player order. */
    readonly humans: string[],
    /** Every character in the field (humans + AI). */
    readonly field: string[],
  ) {
    for (const c of field) {
      this.points.set(c, 0);
      this.lastPosition.set(c, 0);
    }
  }

  get trackId(): string {
    return this.cup.tracks[this.race]!;
  }

  get totalRaces(): number {
    return this.cup.tracks.length;
  }

  get finished(): boolean {
    return this.race >= this.cup.tracks.length;
  }

  /** Record a race result (rows in any order). Returns points awarded per character. */
  addResult(rows: GPRow[]): Map<string, number> {
    const awarded = new Map<string, number>();
    for (const r of rows) {
      const pts = GP_POINTS[r.position - 1] ?? 0;
      this.points.set(r.characterId, (this.points.get(r.characterId) ?? 0) + pts);
      this.lastPosition.set(r.characterId, r.position);
      awarded.set(r.characterId, pts);
    }
    this.history.push(rows.map((r) => ({ ...r })));
    this.race++;
    return awarded;
  }

  standings(): GPStanding[] {
    const list = this.field.map((c) => ({
      characterId: c,
      points: this.points.get(c) ?? 0,
      lastPosition: this.lastPosition.get(c) ?? 0,
      human: this.humans.indexOf(c),
    }));
    // ties broken by the most recent race
    list.sort((a, b) => b.points - a.points || (a.lastPosition || 99) - (b.lastPosition || 99));
    return list;
  }

  /** Grid for the next race: current standings, leader in front. */
  gridOrder(): string[] {
    if (this.race === 0) {
      // first race: humans start at the back
      const ai = this.field.filter((c) => !this.humans.includes(c));
      return [...ai, ...this.humans];
    }
    return this.standings().map((s) => s.characterId);
  }

  /** Final rank (1-based) of a human player. */
  rankOf(characterId: string): number {
    return this.standings().findIndex((s) => s.characterId === characterId) + 1;
  }

  trophyFor(characterId: string): Trophy | null {
    const r = this.rankOf(characterId);
    return r === 1 ? 'gold' : r === 2 ? 'silver' : r === 3 ? 'bronze' : null;
  }
}
