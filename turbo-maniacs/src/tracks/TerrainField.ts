import type { TrackLayout } from './TrackLayout';
import type { TrackPath } from './TrackPath';
import { fbm2, lerp, smoothstep } from '../utils/math';

interface Sample {
  path: TrackPath;
  i: number;
  void: boolean;
}

export interface RoadQuery {
  /** Planar distance to the nearest road centre line. */
  dist: number;
  /** Half width of the road there. */
  halfWidth: number;
  /** Road surface height at the query point (accounts for banking). */
  roadY: number;
  void: boolean;
  onShortcut: boolean;
}

/**
 * Landscape height around a track. Near the road the ground follows the road
 * (so off-road driving works), in void sections it drops below the liquid, and
 * far away it becomes noisy hills. Shared by the terrain mesh, its collider and
 * prop placement, so all three agree exactly.
 */
export class TerrainField {
  private readonly cell = 16;
  private readonly grid = new Map<number, Sample[]>();
  readonly seed: number;

  constructor(readonly layout: TrackLayout) {
    this.seed = layout.def.id.length * 131 + layout.def.points.length;
    const add = (path: TrackPath, isVoid: (i: number) => boolean, gapCheck?: (i: number) => boolean) => {
      for (let i = 0; i < path.count; i++) {
        const v = isVoid(i) || (gapCheck?.(i) ?? false);
        const key = this.key(path.px[i]!, path.pz[i]!);
        let list = this.grid.get(key);
        if (!list) this.grid.set(key, (list = []));
        list.push({ path, i, void: v });
      }
    };
    const main = layout.path;
    add(main, (i) => layout.isVoid(i * main.spacing));
    for (const sc of layout.shortcuts) {
      const g = sc.gap;
      add(sc.path, () => false, g ? (i) => i * sc.path.spacing >= g.fromS - 6 && i * sc.path.spacing <= g.toS + 6 : undefined);
    }
  }

  private key(x: number, z: number): number {
    const cx = Math.floor(x / this.cell) + 4096;
    const cz = Math.floor(z / this.cell) + 4096;
    return cx * 8192 + cz;
  }

  /** Nearest road information within `radius` metres (dist = Infinity if none). */
  road(x: number, z: number, out: RoadQuery, radius = 70): RoadQuery {
    out.dist = Infinity;
    out.halfWidth = 0;
    out.roadY = 0;
    out.void = false;
    out.onShortcut = false;
    const r = Math.ceil(radius / this.cell);
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best: Sample | null = null;
    let bestD = radius * radius;
    for (let ix = -r; ix <= r; ix++) {
      for (let iz = -r; iz <= r; iz++) {
        const list = this.grid.get((cx + ix + 4096) * 8192 + (cz + iz + 4096));
        if (!list) continue;
        for (const s of list) {
          const dx = s.path.px[s.i]! - x;
          const dz = s.path.pz[s.i]! - z;
          const d = dx * dx + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = s;
          }
        }
      }
    }
    if (!best) return out;
    const p = best.path;
    const i = best.i;
    const dx = x - p.px[i]!;
    const dz = z - p.pz[i]!;
    // lateral along the (banked) right vector projected on the ground plane
    const rlen = Math.hypot(p.rx[i]!, p.rz[i]!) || 1;
    const lateral = (dx * p.rx[i]! + dz * p.rz[i]!) / rlen;
    const hw = p.width[i]! / 2;
    const clampedLat = Math.max(-hw - 1.5, Math.min(hw + 1.5, lateral));
    out.dist = Math.sqrt(bestD);
    out.halfWidth = hw;
    out.roadY = p.py[i]! + (p.ry[i]! / rlen) * clampedLat;
    out.void = best.void;
    out.onShortcut = p !== this.layout.path;
    return out;
  }

  private readonly q: RoadQuery = { dist: 0, halfWidth: 0, roadY: 0, void: false, onShortcut: false };

  /** Far landscape (no road influence). */
  baseHeight(x: number, z: number): number {
    const t = this.layout.def.terrain;
    return t.base + t.amplitude * fbm2(x * t.scale, z * t.scale, 4, this.seed);
  }

  height(x: number, z: number): number {
    const t = this.layout.def.terrain;
    const q = this.road(x, z, this.q, 90);
    let far = this.baseHeight(x, z);
    if (!Number.isFinite(q.dist)) return far + t.amplitude * 0.4;
    // the landscape rises away from the circuit (a natural bowl)
    far += smoothstep(40, 160, q.dist) * t.amplitude * 0.45;
    const edge = q.halfWidth + 1.6;
    if (q.void) {
      const bank = smoothstep(edge + 14, edge + 55, q.dist);
      return lerp(t.voidDepth, Math.max(far, t.liquidLevel + 1.5), bank);
    }
    const near = q.roadY - 0.32;
    if (q.dist <= edge) return near;
    const k = smoothstep(edge, edge + 26, q.dist);
    // keep a gentle shoulder: never rise above the road right next to it
    return lerp(near - 0.15 * smoothstep(edge, edge + 6, q.dist), far, k);
  }
}
