import type { PlayerControl } from '../game/mission/MissionSimulation';

export interface MissionInputCallbacks {
  /** Look delta in pixels (already accumulated). */
  onLook: (dx: number, dy: number) => void;
  /** focus: open/close focus mode; back: close focus or pause (Esc). */
  onAction: (action: 'focus' | 'back' | 'pause' | 'crouch' | 'carry' | 'throw' | 'inspect') => void;
  /** Choose the candidate's move at this index (keys 1–4). */
  onMove: (index: number) => void;
  /** Pointer lock was lost (Esc on desktop): the game should pause. */
  onPointerLockLost: () => void;
}

const JOYSTICK_RADIUS = 56;
/** Fraction of the joystick radius beyond which the player runs. */
const RUN_THRESHOLD = 0.92;

/** Mouse deltas are ignored this long after pointer lock engages. */
const LOCK_SETTLE_MS = 150;
const MAX_MOUSE_DELTA = 160;
const clampDelta = (v: number) => Math.max(-MAX_MOUSE_DELTA, Math.min(MAX_MOUSE_DELTA, v));

interface Stick {
  id: number;
  ox: number;
  oy: number;
  x: number;
  y: number;
}

/**
 * Mission controls. Touch: left half = floating joystick (push to the edge to
 * run), right half = drag to look; buttons are separate DOM elements.
 * Desktop: WASD/arrows, Shift run, C/Ctrl crouch, mouse look with pointer
 * lock, E focus, 1–4 choose a move, F carry/drop a body, G throw a bolt,
 * I (or a double tap on the look side) inspect the knife,
 * Esc close focus / pause, P pause.
 */
export class MissionInput {
  /** Crouch toggle state (the HUD button and C key flip it). */
  crouch = false;
  private stick: Stick | null = null;
  private lookPointer: { id: number; x: number; y: number; t0: number; moved: number } | null = null;
  /** Last quick tap on the look side (touch): a second one soon after inspects the knife. */
  private lastTap = { t: 0, x: 0, y: 0 };
  private readonly keys = new Set<string>();
  private readonly cleanups: Array<() => void> = [];
  private enabled = false;
  private lockedAt = 0;

  constructor(
    private readonly surface: HTMLElement,
    private readonly joystickKnob: HTMLElement,
    private readonly joystickBase: HTMLElement,
    private readonly callbacks: MissionInputCallbacks,
  ) {
    const on = <K extends keyof HTMLElementEventMap>(target: HTMLElement | Document | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.cleanups.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };
    on(surface, 'pointerdown', (e) => this.pointerDown(e));
    on(surface, 'pointermove', (e) => this.pointerMove(e));
    on(surface, 'pointerup', (e) => this.pointerUp(e));
    on(surface, 'pointercancel', (e) => this.pointerUp(e));
    on(surface, 'contextmenu', (e) => e.preventDefault());
    on(surface, 'touchmove', (e) => e.preventDefault(), { passive: false });
    on(window, 'keydown', (e) => this.keyDown(e as KeyboardEvent));
    on(window, 'keyup', (e) => this.keys.delete((e as KeyboardEvent).code));
    on(window, 'blur', () => this.reset());
    on(document, 'mousemove' as keyof HTMLElementEventMap, (e) => {
      if (!this.enabled || document.pointerLockElement !== this.surface) return;
      // Browsers can report one huge spurious delta when the lock engages.
      if (performance.now() - this.lockedAt < LOCK_SETTLE_MS) return;
      const m = e as MouseEvent;
      this.callbacks.onLook(clampDelta(m.movementX), clampDelta(m.movementY));
    });
    on(document, 'pointerlockchange' as keyof HTMLElementEventMap, () => {
      if (document.pointerLockElement === this.surface) this.lockedAt = performance.now();
      else if (this.enabled) this.callbacks.onPointerLockLost();
    });
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.surface;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.reset();
      if (this.pointerLocked) document.exitPointerLock();
    }
  }

  /** Desktop: capture the mouse (must be called from a user gesture). */
  requestPointerLock(): void {
    if (matchMedia('(pointer: coarse)').matches) return;
    // Deltas can arrive (with stale/huge values) before 'pointerlockchange'.
    this.lockedAt = performance.now();
    try {
      const result = this.surface.requestPointerLock() as unknown;
      if (result instanceof Promise) result.catch(() => undefined);
    } catch {
      /* not available (e.g. iframe sandbox): drag-to-look still works */
    }
  }

  /** Write the current movement state into the control object. */
  read(control: PlayerControl): void {
    let x = 0;
    let y = 0;
    let run = false;
    if (this.stick) {
      const dx = this.stick.x - this.stick.ox;
      const dy = this.stick.y - this.stick.oy;
      const len = Math.hypot(dx, dy);
      const mag = Math.min(1, len / JOYSTICK_RADIUS);
      if (len > 4) {
        x = (dx / len) * mag;
        y = (-dy / len) * mag;
      }
      run = mag >= RUN_THRESHOLD;
    }
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('ShiftLeft') || k.has('ShiftRight')) run = true;
    if (run && this.crouch && (x || y)) this.crouch = false; // running stands up
    control.moveX = x;
    control.moveY = y;
    control.run = run;
    control.crouch = this.crouch;
  }

  dispose(): void {
    this.setEnabled(false);
    for (const off of this.cleanups) off();
  }

  private reset(): void {
    this.keys.clear();
    this.stick = null;
    this.lookPointer = null;
    this.renderStick();
  }

  private pointerDown(e: PointerEvent): void {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse') {
      if (!this.pointerLocked) this.requestPointerLock();
      // Without pointer lock, mouse drag looks around.
      this.lookPointer = { id: e.pointerId, x: e.clientX, y: e.clientY, t0: e.timeStamp, moved: 0 };
      return;
    }
    const rect = this.surface.getBoundingClientRect();
    const leftHalf = e.clientX - rect.left < rect.width * 0.45;
    try {
      this.surface.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (leftHalf && !this.stick) {
      this.stick = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY };
      this.renderStick();
    } else if (!this.lookPointer) {
      this.lookPointer = { id: e.pointerId, x: e.clientX, y: e.clientY, t0: e.timeStamp, moved: 0 };
    }
  }

  private pointerMove(e: PointerEvent): void {
    if (!this.enabled) return;
    if (this.stick?.id === e.pointerId) {
      this.stick.x = e.clientX;
      this.stick.y = e.clientY;
      this.renderStick();
    } else if (this.lookPointer?.id === e.pointerId) {
      if (e.pointerType === 'mouse' && this.pointerLocked) return;
      const dx = e.clientX - this.lookPointer.x;
      const dy = e.clientY - this.lookPointer.y;
      this.lookPointer.x = e.clientX;
      this.lookPointer.y = e.clientY;
      this.lookPointer.moved += Math.abs(dx) + Math.abs(dy);
      // Touch drags are scaled up: a phone screen is small.
      const k = e.pointerType === 'touch' ? 1.6 : 1;
      this.callbacks.onLook(dx * k, dy * k);
    }
  }

  private pointerUp(e: PointerEvent): void {
    if (this.stick?.id === e.pointerId) {
      this.stick = null;
      this.renderStick();
    }
    if (this.lookPointer?.id === e.pointerId) {
      // Double tap on the look side (touch): inspect the knife.
      const lp = this.lookPointer;
      if (e.pointerType === 'touch' && e.type === 'pointerup' && lp.moved < 12 && e.timeStamp - lp.t0 < 260) {
        const near = Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 48;
        if (e.timeStamp - this.lastTap.t < 340 && near) {
          this.lastTap.t = 0;
          this.callbacks.onAction('inspect');
        } else this.lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
      }
      this.lookPointer = null;
    }
  }

  private keyDown(e: KeyboardEvent): void {
    if (!this.enabled) {
      return;
    }
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    const handled = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
    if (handled.includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    if (e.code === 'KeyC' || e.code === 'ControlLeft') this.callbacks.onAction('crouch');
    else if (e.code === 'KeyE') this.callbacks.onAction('focus');
    else if (e.code === 'KeyF') this.callbacks.onAction('carry');
    else if (e.code === 'KeyG') this.callbacks.onAction('throw');
    else if (e.code === 'KeyI') this.callbacks.onAction('inspect');
    else if (/^(Digit|Numpad)[1-4]$/.test(e.code)) this.callbacks.onMove(Number(e.code.slice(-1)) - 1);
    else if (e.code === 'Escape') this.callbacks.onAction('back');
    else if (e.code === 'KeyP') this.callbacks.onAction('pause');
  }

  private renderStick(): void {
    const s = this.stick;
    this.joystickBase.hidden = !s;
    if (!s) return;
    const dx = s.x - s.ox;
    const dy = s.y - s.oy;
    const len = Math.hypot(dx, dy);
    const k = len > JOYSTICK_RADIUS ? JOYSTICK_RADIUS / len : 1;
    const rect = this.surface.getBoundingClientRect();
    this.joystickBase.style.transform = `translate(${s.ox - rect.left}px, ${s.oy - rect.top}px)`;
    this.joystickKnob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    this.joystickBase.classList.toggle('is-running', len / JOYSTICK_RADIUS >= RUN_THRESHOLD);
  }
}
