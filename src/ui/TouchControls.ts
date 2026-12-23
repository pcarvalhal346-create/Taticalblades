import type { InputManager } from '../input/InputManager';
import { el } from './dom';

const ICON: Record<string, string> = {
  left: 'M15 4L7 12L15 20', right: 'M9 4L17 12L9 20', brake: 'M5 8H19M7 12H17M9 16H15', nitro: 'M13 2L5 14H11L10 22L19 9H13Z',
  drift: 'M4 18C9 18 8 6 20 6M14 3L20 6L15 10', hitL: 'M20 9H11V6L4 12L11 18V15H20Z', hitR: 'M4 9H13V6L20 12L13 18V15H4Z', block: 'M12 3L19 6V12C19 17 12 21 12 21C12 21 5 17 5 12V6Z',
  pause: 'M8 5V19M16 5V19', cam: 'M4 8H8L10 5H14L16 8H20V18H4ZM12 10A3 3 0 1 0 12 16A3 3 0 1 0 12 10',
};
function pad(id: string, label: string): HTMLDivElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(NS, 'path'); p.setAttribute('d', ICON[id]!); svg.append(p);
  const d = el('div', `pad p-${id}`); d.append(svg, el('span', '', label));
  d.setAttribute('role', 'button'); d.setAttribute('aria-label', label);
  return d;
}

/** Controlos táteis multitoque. Os dedos podem deslizar entre os dois botões de direção. */
export class TouchControls {
  readonly root = el('div', 'touch');

  constructor(private readonly input: InputManager) {
    const t = input.touch;
    const steer = el('div', 'steer', pad('left', 'Esquerda'), pad('right', 'Direita'));
    const ids = new Map<number, number>();
    const apply = (): void => {
      const v = [...ids.values()].at(-1) ?? 0;
      t.steer = v;
      steer.children[0]!.classList.toggle('on', v < 0); steer.children[1]!.classList.toggle('on', v > 0);
    };
    const side = (e: PointerEvent): number => { const r = steer.getBoundingClientRect(); return e.clientX < r.left + r.width / 2 ? -1 : 1; };
    steer.addEventListener('pointerdown', (e) => { steer.setPointerCapture(e.pointerId); ids.set(e.pointerId, side(e)); apply(); });
    steer.addEventListener('pointermove', (e) => { if (ids.has(e.pointerId)) { ids.set(e.pointerId, side(e)); apply(); } });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) steer.addEventListener(ev, (e) => { ids.delete(e.pointerId); apply(); });

    const hold = (id: string, label: string, key: 'brake' | 'nitro' | 'drift' | 'block'): HTMLElement => {
      const b = pad(id, label);
      const set = (on: boolean): void => { t[key] = on; b.classList.toggle('on', on); };
      b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); set(true); });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(ev, () => set(false));
      return b;
    };
    const tap = (id: string, label: string, a: 'attackLeft' | 'attackRight' | 'pause' | 'camera'): HTMLElement => {
      const b = pad(id, label);
      b.addEventListener('pointerdown', () => { this.input.onTap(a); b.classList.add('on'); setTimeout(() => b.classList.remove('on'), 120); });
      return b;
    };
    this.root.append(steer,
      el('div', 'acts', tap('hitL', 'Golpe', 'attackLeft'), tap('hitR', 'Golpe', 'attackRight'), hold('block', 'Bloqueio', 'block'), hold('brake', 'Travar', 'brake'), hold('drift', 'Drift', 'drift'), hold('nitro', 'Nitro', 'nitro')),
      el('div', 'sys', tap('cam', 'Câmara', 'camera'), tap('pause', 'Pausa', 'pause')));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}
