import type { Simulation } from '../race/Simulation';
import { el, hex } from './dom';

export class Minimap {
  readonly root = el('canvas', 'minimap');
  private bg: HTMLCanvasElement | null = null;
  private k = 1; private ox = 0; private oz = 0;
  private readonly S = 260;

  prepare(sim: Simulation): void {
    const { S } = this;
    this.root.width = this.root.height = S;
    this.bg = el('canvas'); this.bg.width = this.bg.height = S;
    const g = this.bg.getContext('2d')!;
    const m = sim.track.main;
    const x0 = Math.min(...m.x), x1 = Math.max(...m.x), z0 = Math.min(...m.z), z1 = Math.max(...m.z);
    this.k = (S - 36) / Math.max(x1 - x0, z1 - z0);
    this.ox = S / 2 - ((x0 + x1) / 2) * this.k; this.oz = S / 2 - ((z0 + z1) / 2) * this.k;
    g.lineJoin = g.lineCap = 'round';
    const path = (p: typeof m, w: number, c: string): void => {
      g.beginPath();
      for (let i = 0; i < p.n; i += 2) g.lineTo(p.x[i]! * this.k + this.ox, p.z[i]! * this.k + this.oz);
      if (p.closed) g.closePath();
      g.lineWidth = w; g.strokeStyle = c; g.stroke();
    };
    path(m, 13, 'rgba(14,20,34,.72)');
    for (const s of sim.track.shortcuts) { path(s.path, 8, 'rgba(14,20,34,.72)'); path(s.path, 3, '#ffc21a'); }
    path(m, 6, '#f7f1e3');
    g.fillStyle = '#f0432a'; g.fillRect(m.x[0]! * this.k + this.ox - 9, m.z[0]! * this.k + this.oz - 2.5, 18, 5);
  }

  draw(sim: Simulation, playerColor: number): void {
    const g = this.root.getContext('2d')!;
    g.clearRect(0, 0, this.S, this.S);
    if (this.bg) g.drawImage(this.bg, 0, 0);
    for (let i = sim.racers.length - 1; i >= 0; i--) {
      const r = sim.racers[i]!;
      g.beginPath();
      g.arc(r.x * this.k + this.ox, r.z * this.k + this.oz, r.isPlayer ? 9.5 : 6, 0, 7);
      g.fillStyle = hex(r.isPlayer ? playerColor : sim.rivals[i - 1]!.paint.body);
      g.fill();
      g.lineWidth = r.isPlayer ? 4 : 2; g.strokeStyle = r.isPlayer ? '#fff' : '#0e1422'; g.stroke();
    }
  }
}
