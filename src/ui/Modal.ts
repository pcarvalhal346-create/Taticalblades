import { el } from './dom';
import { ICONS } from './icons';

export interface ModalAction {
  label: string;
  primary?: boolean;
  onClick: () => void;
}

/**
 * Accessible modal dialog (Esc / scrim to close, focus returned on close).
 * Renders as a centred card on desktop and a bottom sheet on phones.
 */
export class Modal {
  private readonly root: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly footer: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private previouslyFocused: Element | null = null;
  private onCloseHandler: (() => void) | null = null;

  constructor(host: HTMLElement, id: string) {
    this.titleEl = el('h2', { class: 'tb-modal__title', attrs: { id: `${id}-title` } });
    this.body = el('div', { class: 'tb-modal__body' });
    this.footer = el('div', { class: 'tb-modal__footer' });
    const close = el('button', {
      class: 'tb-btn tb-btn--ghost tb-modal__close',
      attrs: { type: 'button', 'aria-label': 'Close' },
      html: ICONS.close,
      on: { click: () => this.close() },
    });
    this.card = el(
      'div',
      { class: 'tb-modal__card', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${id}-title`, tabindex: -1 } },
      [el('div', { class: 'tb-modal__header' }, [this.titleEl, close]), this.body, this.footer],
    );
    this.root = el('div', { class: 'tb-modal', attrs: { id, hidden: true } }, [
      el('div', { class: 'tb-modal__scrim', on: { click: () => this.close() } }),
      this.card,
    ]);
    host.append(this.root);
  }

  /** Escape closes the dialog wherever focus currently is. */
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.close();
    }
  };

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(options: { title: string; content: Node | Node[]; actions?: ModalAction[]; tone?: 'default' | 'error'; onClose?: () => void }): void {
    this.titleEl.textContent = options.title;
    this.body.replaceChildren(...(Array.isArray(options.content) ? options.content : [options.content]));
    this.footer.replaceChildren(
      ...(options.actions ?? []).map((a) =>
        el('button', {
          class: `tb-btn ${a.primary ? 'tb-btn--primary' : 'tb-btn--secondary'}`,
          attrs: { type: 'button' },
          text: a.label,
          on: { click: () => a.onClick() },
        }),
      ),
    );
    this.footer.hidden = !options.actions?.length;
    this.card.dataset.tone = options.tone ?? 'default';
    this.onCloseHandler = options.onClose ?? null;
    if (!this.isOpen) this.previouslyFocused = document.activeElement;
    this.root.hidden = false;
    document.addEventListener('keydown', this.onKeyDown, true);
    requestAnimationFrame(() => {
      const primary = this.footer.querySelector<HTMLElement>('.tb-btn--primary');
      (primary ?? this.card).focus();
    });
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.hidden = true;
    document.removeEventListener('keydown', this.onKeyDown, true);
    const handler = this.onCloseHandler;
    this.onCloseHandler = null;
    handler?.();
    if (this.previouslyFocused instanceof HTMLElement) this.previouslyFocused.focus();
  }
}
