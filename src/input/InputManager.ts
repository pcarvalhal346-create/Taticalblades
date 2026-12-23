import type { Controls } from '../vehicle/Racer';

export type MenuAction = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';
type Hold = 'throttle' | 'brake' | 'left' | 'right' | 'nitro' | 'drift' | 'block';
type Tap = 'attackLeft' | 'attackRight' | 'camera' | 'reset' | 'pause';

const HOLD: Record<string, Hold> = {
  KeyW: 'throttle', ArrowUp: 'throttle', KeyS: 'brake', ArrowDown: 'brake', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  ShiftLeft: 'nitro', ShiftRight: 'nitro', Space: 'drift', KeyF: 'block',
};
const TAP: Record<string, Tap> = { KeyQ: 'attackLeft', KeyE: 'attackRight', KeyC: 'camera', KeyR: 'reset', Escape: 'pause', KeyP: 'pause' };
const MENU: Record<string, MenuAction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Escape: 'back' };

/** Junta teclado, gamepad e toque num único conjunto de comandos. */
export class InputManager {
  /** Alimentado pelos controlos táteis. */
  readonly touch = { active: false, steer: 0, brake: false, nitro: false, drift: false, block: false };
  autoThrottle = false;
  onTap: (t: Tap) => void = () => undefined;
  onMenu: (a: MenuAction) => void = () => undefined;
  private readonly held = new Set<Hold>();
  private readonly padPrev: boolean[] = [];
  private stickPrev = 0;
  padActive = false;
  racing = false;

  constructor() {
    addEventListener('keydown', (e) => {
      if (!this.racing) {
        const m = MENU[e.code];
        if (m && !(e.target instanceof HTMLInputElement && m !== 'back')) { this.onMenu(m); if (m !== 'back') e.preventDefault(); }
        return;
      }
      const h = HOLD[e.code], t = TAP[e.code];
      if (h) { this.held.add(h); e.preventDefault(); }
      if (t && !e.repeat) { this.onTap(t); e.preventDefault(); }
    });
    addEventListener('keyup', (e) => { const h = HOLD[e.code]; if (h) this.held.delete(h); });
    addEventListener('blur', () => { this.clear(); if (this.racing) this.onTap('pause'); });
  }

  clear(): void {
    this.held.clear();
    Object.assign(this.touch, { steer: 0, brake: false, nitro: false, drift: false, block: false });
  }

  /** Lê o gamepad (mapeamento standard) e escreve os comandos contínuos do jogador. */
  poll(c: Controls | null): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard') ?? null;
    this.padActive = !!pad;
    let steer = 0, throttle = 0, brake = 0, nitro = false, drift = false, block = false;
    if (pad) {
      const b = (i: number): boolean => pad.buttons[i]?.pressed ?? false;
      const edge = (i: number, f: () => void): void => { if (b(i) && !this.padPrev[i]) f(); this.padPrev[i] = b(i); };
      const x = pad.axes[0] ?? 0;
      if (this.racing) {
        steer = Math.abs(x) > 0.12 ? Math.sign(x) * ((Math.abs(x) - 0.12) / 0.88) ** 1.3 : 0;
        if (b(14)) steer = -1; if (b(15)) steer = 1;
        throttle = pad.buttons[7]?.value ?? 0; brake = pad.buttons[6]?.value ?? 0;
        nitro = b(0); drift = b(1); block = b(3);
        edge(4, () => this.onTap('attackLeft')); edge(5, () => this.onTap('attackRight'));
        edge(8, () => this.onTap('camera')); edge(11, () => this.onTap('reset')); edge(9, () => this.onTap('pause'));
      } else {
        const y = pad.axes[1] ?? 0;
        const dir = y < -0.5 ? 1 : y > 0.5 ? 2 : x < -0.5 ? 3 : x > 0.5 ? 4 : 0;
        if (dir && dir !== this.stickPrev) this.onMenu((['up', 'down', 'left', 'right'] as const)[dir - 1]!);
        this.stickPrev = dir;
        edge(12, () => this.onMenu('up')); edge(13, () => this.onMenu('down')); edge(14, () => this.onMenu('left')); edge(15, () => this.onMenu('right'));
        edge(0, () => this.onMenu('ok')); edge(1, () => this.onMenu('back')); edge(9, () => this.onMenu('ok'));
      }
    }
    if (!c) return;
    const h = this.held, t = this.touch;
    const keySteer = (h.has('right') ? 1 : 0) - (h.has('left') ? 1 : 0);
    c.steer = keySteer || t.steer || steer;
    c.brake = Math.max(h.has('brake') || t.brake ? 1 : 0, brake);
    c.throttle = c.brake > 0.1 ? 0 : Math.max(h.has('throttle') || this.autoThrottle ? 1 : 0, throttle);
    c.nitro = h.has('nitro') || t.nitro || nitro;
    c.drift = h.has('drift') || t.drift || drift;
    c.block = h.has('block') || t.block || block;
  }
}
