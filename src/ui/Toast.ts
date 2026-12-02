import { el } from './dom';

/** Short, non-blocking notifications announced to screen readers. */
export class ToastLayer {
  private readonly root: HTMLDivElement;

  constructor(host: HTMLElement) {
    this.root = el('div', { class: 'tb-toasts', attrs: { 'aria-live': 'polite', role: 'status' } });
    host.append(this.root);
  }

  show(message: string, tone: 'info' | 'warn' | 'error' = 'info', durationMs = 3600): void {
    const toast = el('div', { class: 'tb-toast', attrs: { 'data-tone': tone }, text: message });
    this.root.append(toast);
    while (this.root.children.length > 3) this.root.firstElementChild?.remove();
    setTimeout(() => {
      toast.classList.add('is-leaving');
      setTimeout(() => toast.remove(), 250);
    }, durationMs);
  }
}
