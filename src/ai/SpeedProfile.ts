import { TUNING } from '../config/tuning';
import { mod } from '../core/math';
import type { Track } from '../track/TrackGenerator';

const P = TUNING.physics;

/** Velocidade máxima de passagem por ponto, medida na linha de corrida, com pré-travagem propagada para trás. */
export class SpeedProfile {
  readonly speeds: Float32Array[];

  constructor(private readonly track: Track) {
    this.speeds = track.paths.map((p, k) => {
      const line = track.lines[k]!;
      const v = new Float32Array(p.n);
      const at = (i: number): number => p.wrap(i);
      const px = (i: number): number => p.x[i]! + p.rx[i]! * line[i]!;
      const pz = (i: number): number => p.z[i]! + p.rz[i]! * line[i]!;
      for (let i = 0; i < p.n; i++) {
        const a = at(i - 5), b = at(i + 5);
        const ax = px(i) - px(a), az = pz(i) - pz(a), bx = px(b) - px(i), bz = pz(b) - pz(i);
        const ang = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
        const curv = ang / (0.5 * (Math.hypot(ax, az) + Math.hypot(bx, bz)) || 1);
        const surf = k === 0 ? P.surface.asphalt : P.surface[track.shortcuts[k - 1]!.surface];
        v[i] = Math.min(110, Math.sqrt((P.lateralAccel * surf.grip * 0.9) / Math.max(curv, 1e-4)));
      }
      const passes = p.closed ? 2 : 1;
      for (let i = p.n * passes - 2; i >= 0; i--) {
        const a = i % p.n, b = at(a + 1);
        v[a] = Math.min(v[a]!, Math.sqrt(v[b]! ** 2 + 2 * 17 * p.ds));
      }
      return v;
    });
  }

  at(path: number, s: number): number {
    const p = this.track.paths[path]!;
    if (path > 0 && s > p.length) {
      const sc = this.track.shortcuts[path - 1]!;
      return this.at(0, sc.to + s - p.length);
    }
    return this.speeds[path]![p.wrap(Math.round((p.closed ? mod(s, p.length) : s) / p.ds))]!;
  }
}
