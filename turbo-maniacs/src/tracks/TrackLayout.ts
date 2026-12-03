import { Vector3 } from 'three';
import { TrackPath } from './TrackPath';
import type { CheckpointPlane } from './LapTracker';
import type { Range, ShortcutDef, SurfaceType, TrackDef } from './types';
import { clamp, mod } from '../utils/math';

export interface ShortcutLayout {
  def: ShortcutDef;
  path: TrackPath;
  fromS: number;
  toS: number;
  /** +1 leaves to the right of the main road, -1 to the left. */
  side: number;
  /** Main-track distance the shortcut replaces. */
  mainDistance: number;
  /** Gap on the shortcut path (arc length on the shortcut), if any. */
  gap: { fromS: number; toS: number; rampHeight: number; kick: number } | null;
}

export interface GridSlot {
  x: number;
  y: number;
  z: number;
  heading: number;
  s: number;
}

const v = new Vector3();

/**
 * Pure gameplay layout of a track: main path, shortcuts, checkpoints, grid,
 * range lookups. No meshes / physics here (see TrackBuilder) so it is testable.
 */
export class TrackLayout {
  readonly path: TrackPath;
  readonly shortcuts: ShortcutLayout[];
  readonly checkpoints: CheckpointPlane[];
  readonly gaps: { fromS: number; toS: number; rampHeight: number; kick: number }[];

  constructor(readonly def: TrackDef) {
    const sc = def.scale;
    this.path = new TrackPath(
      def.points.map((p) => ({ x: p.x * sc, y: p.y ?? 0, z: p.z * sc, w: p.w ?? def.width, bank: ((p.bank ?? 0) * Math.PI) / 180 })),
      true,
      2,
      def.autoBank,
    );
    this.gaps = def.gaps.map((g) => {
      const at = this.path.cpToS(g.at);
      return { fromS: at, toS: at + g.length, rampHeight: g.rampHeight, kick: g.kick };
    });
    this.shortcuts = def.shortcuts.map((s) => this.buildShortcut(s));
    this.checkpoints = this.buildCheckpoints();
  }

  s(cp: number): number {
    return this.path.cpToS(cp);
  }

  /** Is arc length s inside a range authored in control-point units? */
  inRange(s: number, r: Range): boolean {
    const a = this.path.cpToS(r.from);
    const b = this.path.cpToS(r.to);
    const x = mod(s, this.path.length);
    return a <= b ? x >= a && x <= b : x >= a || x <= b;
  }

  isVoid(s: number): boolean {
    return this.def.voids.some((r) => this.inRange(s, r)) || this.inGap(s, 0);
  }

  isTunnel(s: number): boolean {
    return this.def.tunnels.some((r) => this.inRange(s, r));
  }

  /** Bridge sections handled by the crumble hazard (built as separate tiles). */
  inCrumble(s: number): boolean {
    const x = mod(s, this.path.length);
    for (const h of this.def.hazards) {
      if (h.kind !== 'crumble') continue;
      const a = this.path.cpToS(h.at);
      const b = a + (h.span ?? 60);
      if ((x >= a && x <= b) || (b > this.path.length && x <= b - this.path.length)) return true;
    }
    return false;
  }

  inGap(s: number, pad: number): boolean {
    const x = mod(s, this.path.length);
    return this.gaps.some((g) => x >= g.fromS - pad && x <= g.toS + pad);
  }

  wallSides(s: number): { left: boolean; right: boolean } {
    let left = false;
    let right = false;
    for (const w of this.def.walls) {
      if (!this.inRange(s, w)) continue;
      if (w.side === 'both' || w.side === 'left') left = true;
      if (w.side === 'both' || w.side === 'right') right = true;
    }
    if (this.inGap(s, 2)) { left = false; right = false; }
    // openings where shortcuts branch off / rejoin
    for (const sc of this.shortcuts) {
      const nearFrom = Math.abs(this.path.delta(sc.fromS, s)) < sc.def.width * 0.5 + 10 || (this.path.delta(sc.fromS, s) > 0 && this.path.delta(sc.fromS, s) < 22);
      const nearTo = Math.abs(this.path.delta(sc.toS, s)) < sc.def.width * 0.5 + 10 || (this.path.delta(s, sc.toS) > 0 && this.path.delta(s, sc.toS) < 22);
      if (nearFrom || nearTo) {
        if (sc.side > 0) right = false;
        else left = false;
      }
    }
    return { left, right };
  }

  /** Surface patch at a main-track location (null = default road). */
  surfaceAt(s: number, lateral: number): SurfaceType | null {
    for (const p of this.def.surfaces) {
      if (lateral >= p.min && lateral <= p.max && this.inRange(s, p)) return p.type;
    }
    return null;
  }

  gridSlot(i: number): GridSlot {
    const path = this.path;
    const row = Math.floor(i / 2);
    const col = i % 2;
    const s = path.length - 7 - row * 6.5 - col * 2.5;
    const w = path.widthAt(s);
    const lateral = (col === 0 ? -1 : 1) * w * 0.22;
    path.pointAt(s, lateral, v);
    return { x: v.x, y: v.y, z: v.z, heading: path.headingAt(s), s };
  }

  private buildShortcut(def: ShortcutDef): ShortcutLayout {
    const path = this.path;
    const sc = this.def.scale;
    const fromS = path.cpToS(def.from);
    const toS = path.cpToS(def.to);
    // which side does the first via point lie on?
    const firstVia = def.via[0]!;
    const i0 = path.indexAtS(fromS);
    const dx = firstVia[0] * sc - path.px[i0]!;
    const dz = firstVia[1] * sc - path.pz[i0]!;
    const side = dx * path.rx[i0]! + dz * path.rz[i0]! >= 0 ? 1 : -1;
    const latFrom = side * clamp(path.widthAt(fromS) / 2 - def.width / 2, 0, 20);
    const latTo = side * clamp(path.widthAt(toS) / 2 - def.width / 2, 0, 20);
    const pts: { x: number; y: number; z: number; w: number; bank: number }[] = [];
    const add = (s: number, lat: number) => {
      path.pointAt(s, lat, v);
      pts.push({ x: v.x, y: v.y, z: v.z, w: def.width, bank: 0 });
    };
    add(fromS - 10, latFrom);
    add(fromS, latFrom);
    for (const [x, z, y] of def.via) pts.push({ x: x * sc, y, z: z * sc, w: def.width, bank: 0 });
    add(toS, latTo);
    add(toS + 10, latTo);
    const scPath = new TrackPath(pts, false, 2, 0);
    let gap: ShortcutLayout['gap'] = null;
    if (def.gap) {
      gap = { fromS: def.gap.from * scPath.length, toS: def.gap.to * scPath.length, rampHeight: def.gap.rampHeight, kick: def.gap.kick };
    }
    return { def, path: scPath, fromS, toS, side, mainDistance: mod(toS - fromS, path.length), gap };
  }

  private buildCheckpoints(): CheckpointPlane[] {
    const path = this.path;
    const L = path.length;
    const k = Math.max(6, Math.round(L / 90));
    const out: CheckpointPlane[] = [];
    const blocked = (s: number) =>
      this.shortcuts.some((sc) => {
        const d = mod(s - (sc.fromS - 20), L);
        return d <= mod(sc.toS + 25 - (sc.fromS - 20), L);
      }) || this.inGap(s, 25);
    const used: number[] = [];
    for (let i = 0; i < k; i++) {
      let s = (i * L) / k;
      if (i > 0) {
        let guard = 0;
        while (blocked(s) && guard++ < 400) s += 5;
        if (guard >= 400) continue;
        if (used.some((u) => Math.abs(path.delta(u, s)) < 35)) continue;
        if (Math.abs(path.delta(s, L)) < 35) continue;
      }
      used.push(s);
    }
    used.sort((a, b) => a - b);
    for (const s of used) {
      const idx = path.indexAtS(s);
      path.pointAt(s, 0, v);
      const tx = path.tx[idx]!;
      const tz = path.tz[idx]!;
      const tl = Math.hypot(tx, tz) || 1;
      out.push({
        x: v.x,
        y: v.y,
        z: v.z,
        nx: tx / tl,
        nz: tz / tl,
        rx: -tz / tl,
        rz: tx / tl,
        halfWidth: path.width[idx]! / 2 + 16,
        s,
      });
    }
    return out;
  }
}
