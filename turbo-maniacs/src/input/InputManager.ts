import type { KartInput } from '../vehicles/KartPhysics';

// Keyboard (1 or 2 players), Gamepad API and on-screen touch controls, merged
// into a KartInput per player. Menu navigation from gamepads is exposed as
// edge-triggered `nav` events so every screen works without a mouse.

export type NavAction = 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back' | 'pause';

interface KeyMap {
  throttle: string[];
  brake: string[];
  left: string[];
  right: string[];
  drift: string[];
  nitro: string[];
  item: string[];
  reset: string[];
  lookBack: string[];
  camera: string[];
}

const SOLO: KeyMap = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  drift: ['Space'],
  nitro: ['ShiftLeft', 'ShiftRight'],
  item: ['KeyE', 'KeyF'],
  reset: ['KeyR'],
  lookBack: ['KeyQ'],
  camera: ['KeyC'],
};

const P1_SPLIT: KeyMap = {
  throttle: ['KeyW'],
  brake: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  drift: ['Space'],
  nitro: ['ShiftLeft'],
  item: ['KeyE'],
  reset: ['KeyR'],
  lookBack: ['KeyQ'],
  camera: ['KeyC'],
};

const P2_SPLIT: KeyMap = {
  throttle: ['ArrowUp'],
  brake: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  drift: ['ControlRight', 'Slash', 'Numpad0'],
  nitro: ['ShiftRight', 'Period'],
  item: ['Enter', 'NumpadEnter', 'Quote'],
  reset: ['Backspace'],
  lookBack: ['Comma'],
  camera: ['KeyM'],
};

export const CONTROL_HELP = {
  solo: [
    ['W / ↑', 'Accelerate'],
    ['S / ↓', 'Brake / reverse'],
    ['A D / ← →', 'Steer'],
    ['Space', 'Hop / drift'],
    ['Shift', 'Nitro'],
    ['E', 'Use item'],
    ['Q', 'Look back'],
    ['C', 'Camera'],
    ['R', 'Respawn'],
    ['Esc', 'Pause'],
  ],
  p1: [['WASD', 'Drive'], ['Space', 'Drift'], ['L-Shift', 'Nitro'], ['E', 'Item'], ['Q', 'Look back'], ['R', 'Respawn']],
  p2: [['Arrows', 'Drive'], ['R-Ctrl or /', 'Drift'], ['R-Shift or .', 'Nitro'], ['Enter', 'Item'], [',', 'Look back'], ['Backspace', 'Respawn']],
  pad: [['A / RT', 'Accelerate'], ['B / LT', 'Brake'], ['Stick / D-pad', 'Steer'], ['RB', 'Drift'], ['X', 'Nitro'], ['LB / Y', 'Item'], ['R3', 'Look back'], ['Back', 'Respawn'], ['Start', 'Pause']],
};

interface TouchState {
  left: boolean;
  right: boolean;
  brake: boolean;
  drift: boolean;
  nitro: boolean;
  item: boolean;
  throttle: boolean;
  steer: number;
}

export class InputManager {
  private readonly down = new Set<string>();
  private readonly pressedOnce = new Set<string>();
  private split = false;
  private readonly prevPad = new Map<number, boolean[]>();
  private readonly padEdges = new Map<number, boolean[]>();
  private readonly navListeners = new Set<(a: NavAction, player: number) => void>();
  private navRepeat = new Map<string, number>();
  readonly touch: TouchState = { left: false, right: false, brake: false, drift: false, nitro: false, item: false, throttle: false, steer: 0 };
  touchActive = false;
  autoAccelerate = true;
  /** Set when the user presses any key/button (skips cinematics). */
  anyPressed = false;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      if (!this.down.has(e.code)) this.pressedOnce.add(e.code);
      this.down.add(e.code);
      this.anyPressed = true;
      // keep the page from scrolling / browser shortcuts stealing race keys
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.touchActive = true;
      this.anyPressed = true;
    });
  }

  setSplit(on: boolean): void {
    this.split = on;
  }

  onNav(cb: (a: NavAction, player: number) => void): () => void {
    this.navListeners.add(cb);
    return () => this.navListeners.delete(cb);
  }

  /** Key pressed since the last call (edge). */
  consume(code: string): boolean {
    const had = this.pressedOnce.has(code);
    this.pressedOnce.delete(code);
    return had;
  }

  clearEdges(): void {
    this.pressedOnce.clear();
  }

  private any(codes: string[]): boolean {
    for (const c of codes) if (this.down.has(c)) return true;
    return false;
  }

  private padsConnected(): Gamepad[] {
    const list = navigator.getGamepads ? navigator.getGamepads() : [];
    const out: Gamepad[] = [];
    for (const p of list) if (p && p.connected) out.push(p);
    return out;
  }

  /** Which gamepad drives player `p` (or null). */
  private padFor(p: number): Gamepad | null {
    const pads = this.padsConnected();
    if (!this.split) return p === 0 ? (pads[0] ?? null) : null;
    if (pads.length >= 2) return pads[p] ?? null;
    if (pads.length === 1) return p === 1 ? pads[0]! : null;
    return null;
  }

  get gamepadCount(): number {
    return this.padsConnected().length;
  }

  /** Fill `out` with player p's controls; returns camera-toggle edge. */
  poll(p: number, out: KartInput): { camera: boolean } {
    const map = !this.split ? SOLO : p === 0 ? P1_SPLIT : P2_SPLIT;
    let steer = (this.any(map.right) ? 1 : 0) - (this.any(map.left) ? 1 : 0);
    let throttle = this.any(map.throttle) ? 1 : 0;
    let brake = this.any(map.brake) ? 1 : 0;
    let drift = this.any(map.drift);
    let nitro = this.any(map.nitro);
    let item = this.any(map.item);
    let reset = this.any(map.reset);
    let lookBack = this.any(map.lookBack);
    let camera = false;
    for (const c of map.camera) if (this.consume(c)) camera = true;

    const pad = this.padFor(p);
    if (pad) {
      const b = (i: number) => pad.buttons[i]?.pressed ?? false;
      const bv = (i: number) => pad.buttons[i]?.value ?? 0;
      const ax = pad.axes[0] ?? 0;
      const stick = Math.abs(ax) > 0.15 ? (ax - Math.sign(ax) * 0.15) / 0.85 : 0;
      const dpad = (b(15) ? 1 : 0) - (b(14) ? 1 : 0);
      if (stick !== 0) steer = stick;
      else if (dpad !== 0) steer = dpad;
      throttle = Math.max(throttle, b(0) ? 1 : bv(7));
      brake = Math.max(brake, b(1) ? 1 : bv(6));
      drift = drift || b(5);
      nitro = nitro || b(2);
      item = item || b(4) || b(3);
      reset = reset || b(8);
      lookBack = lookBack || b(11);
      const edges = this.padEdges.get(pad.index);
      if (edges?.[12]) {
        camera = true;
        edges[12] = false;
      }
    }

    if (p === 0 && this.touchActive) {
      const t = this.touch;
      const ts = t.steer !== 0 ? t.steer : (t.right ? 1 : 0) - (t.left ? 1 : 0);
      if (ts !== 0) steer = ts;
      if (t.throttle || (this.autoAccelerate && !t.brake)) throttle = Math.max(throttle, 1);
      if (t.brake) brake = 1;
      drift = drift || t.drift;
      nitro = nitro || t.nitro;
      item = item || t.item;
    }

    out.steer = Math.max(-1, Math.min(1, steer));
    out.throttle = throttle;
    out.brake = brake;
    out.drift = drift;
    out.nitro = nitro;
    out.item = item;
    out.reset = reset;
    out.lookBack = lookBack;
    return { camera };
  }

  /** Gamepad menu navigation + pause button edges. Call once per frame. */
  pollPads(now: number): void {
    const pads = this.padsConnected();
    for (const pad of pads) {
      const prev = this.prevPad.get(pad.index) ?? [];
      const cur = pad.buttons.map((b) => b.pressed);
      const player = this.split && pads.length >= 2 ? pads.indexOf(pad) : 0;
      const edge = (i: number) => cur[i] && !prev[i];
      if (cur.some((c, i) => c && !prev[i])) this.anyPressed = true;
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      const dirs: [NavAction, boolean][] = [
        ['up', !!cur[12] || ay < -0.6],
        ['down', !!cur[13] || ay > 0.6],
        ['left', !!cur[14] || ax < -0.6],
        ['right', !!cur[15] || ax > 0.6],
      ];
      for (const [a, on] of dirs) {
        const key = `${pad.index}:${a}`;
        const t = this.navRepeat.get(key);
        if (on) {
          if (t === undefined) {
            this.navRepeat.set(key, now + 400);
            this.fire(a, player);
          } else if (now > t) {
            this.navRepeat.set(key, now + 140);
            this.fire(a, player);
          }
        } else this.navRepeat.delete(key);
      }
      if (edge(0)) this.fire('confirm', player);
      if (edge(1)) this.fire('back', player);
      if (edge(9)) this.fire('pause', player);
      this.padEdges.set(pad.index, cur.map((c, i) => c && !prev[i]));
      this.prevPad.set(pad.index, cur);
    }
  }

  private fire(a: NavAction, player: number): void {
    for (const l of this.navListeners) l(a, player);
  }
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
}

export const input = new InputManager();
