import type { PerformanceMonitor } from '../systems/PerformanceMonitor';
import { el, formatNumber } from './dom';

/** Development statistics: FPS, frame time, draw calls, triangles, textures. */
export class StatsOverlay {
  private readonly root: HTMLDivElement;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(host: HTMLElement, private readonly monitor: PerformanceMonitor) {
    this.root = el('div', { class: 'tb-stats', attrs: { hidden: true, 'aria-hidden': 'true' } });
    host.append(this.root);
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    clearInterval(this.timer);
    if (visible) {
      this.render();
      this.timer = setInterval(() => this.render(), 500);
    }
  }

  private render(): void {
    const s = this.monitor.snapshot();
    const rows: Array<[string, string]> = [
      ['FPS', s.idle ? 'IDLE' : String(s.fps)],
      ['FRAME', `${s.frameTimeMs.toFixed(2)} ms`],
      ['CALLS', formatNumber(s.drawCalls)],
      ['TRIS', formatNumber(s.triangles)],
      ['TEX', formatNumber(s.textures)],
      ['GEO', formatNumber(s.geometries)],
    ];
    this.root.replaceChildren(
      ...rows.map(([k, v]) => el('div', { class: 'tb-stats__row' }, [el('span', { text: k }), el('b', { text: v })])),
    );
    this.root.title = 'FRAME = CPU time for update + render submit. IDLE = render-on-demand is sleeping.';
  }
}
