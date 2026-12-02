export interface ViewportInputCallbacks {
  onDoubleTap: () => void;
  onFirstInteraction: () => void;
  onFileDrop: (file: File) => void;
}

const DOUBLE_TAP_MS = 300;
const TAP_SLOP_PX = 12;

/**
 * Viewport-level input policy (camera gestures themselves are handled by
 * OrbitControls): blocks browser scrolling/zooming inside the viewport,
 * detects double-tap to reset, and accepts dropped model files.
 */
export class ViewportInput {
  private lastTapTime = 0;
  private lastTapX = 0;
  private lastTapY = 0;
  private downX = 0;
  private downY = 0;
  private interacted = false;
  private readonly cleanups: Array<() => void> = [];

  constructor(element: HTMLElement, private readonly callbacks: ViewportInputCallbacks) {
    element.style.touchAction = 'none';
    const listen = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      element.addEventListener(type, fn, opts);
      this.cleanups.push(() => element.removeEventListener(type, fn, opts));
    };

    // iOS Safari page-zoom gestures and long-press callouts.
    const prevent = (e: Event) => e.preventDefault();
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      element.addEventListener(type, prevent, { passive: false });
      this.cleanups.push(() => element.removeEventListener(type, prevent));
    }
    listen('contextmenu', prevent);
    listen('touchmove', prevent, { passive: false });

    listen('pointerdown', (e) => {
      this.downX = e.clientX;
      this.downY = e.clientY;
      if (!this.interacted) {
        this.interacted = true;
        callbacks.onFirstInteraction();
      }
    });
    listen('pointerup', (e) => this.handleTap(e));

    listen('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        element.classList.add('is-dropping');
      }
    });
    listen('dragleave', () => element.classList.remove('is-dropping'));
    listen('drop', (e) => {
      e.preventDefault();
      element.classList.remove('is-dropping');
      const file = e.dataTransfer?.files?.[0];
      if (file) callbacks.onFileDrop(file);
    });
  }

  dispose(): void {
    for (const cleanup of this.cleanups) cleanup();
  }

  private handleTap(e: PointerEvent): void {
    if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > TAP_SLOP_PX) return; // was a drag
    const now = performance.now();
    const near = Math.hypot(e.clientX - this.lastTapX, e.clientY - this.lastTapY) < TAP_SLOP_PX * 3;
    if (now - this.lastTapTime < DOUBLE_TAP_MS && near) {
      this.lastTapTime = 0;
      this.callbacks.onDoubleTap();
      return;
    }
    this.lastTapTime = now;
    this.lastTapX = e.clientX;
    this.lastTapY = e.clientY;
  }
}
