import type { LoadProgress } from '../core/GameEvents';
import { el, formatBytes } from './dom';

const STAGE_LABEL: Record<LoadProgress['stage'], string> = {
  download: 'Transferring',
  parse: 'Decoding geometry and textures',
  prepare: 'Preparing display',
};

/** In-viewport loading indicator with determinate/indeterminate progress and cancel. */
export class LoadingOverlay {
  private readonly root: HTMLDivElement;
  private readonly label: HTMLDivElement;
  private readonly stage: HTMLDivElement;
  private readonly bar: HTMLDivElement;
  private readonly fill: HTMLDivElement;
  private readonly amount: HTMLDivElement;
  private readonly cancelButton: HTMLButtonElement;
  private showTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: HTMLElement, onCancel: () => void) {
    this.label = el('div', { class: 'tb-loading__label' });
    this.stage = el('div', { class: 'tb-loading__stage' });
    this.fill = el('div', { class: 'tb-loading__fill' });
    this.bar = el('div', { class: 'tb-loading__bar', attrs: { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 } }, [this.fill]);
    this.amount = el('div', { class: 'tb-loading__amount' });
    this.cancelButton = el('button', {
      class: 'tb-btn tb-btn--secondary tb-loading__cancel',
      attrs: { type: 'button' },
      text: 'Cancel',
      on: { click: onCancel },
    });
    this.root = el('div', { class: 'tb-loading', attrs: { hidden: true, 'aria-live': 'polite' } }, [
      el('div', { class: 'tb-loading__panel' }, [
        el('div', { class: 'tb-loading__eyebrow', text: 'LOADING ASSET' }),
        this.label,
        this.bar,
        el('div', { class: 'tb-loading__meta' }, [this.stage, this.amount]),
        this.cancelButton,
      ]),
    ]);
    host.append(this.root);
  }

  start(label: string, cancellable: boolean): void {
    this.label.textContent = label;
    this.cancelButton.hidden = !cancellable;
    this.update({ loaded: 0, total: 0, ratio: -1, stage: 'download' });
    clearTimeout(this.showTimer);
    // Short delay avoids a flash for instant (cached / built-in) loads.
    this.showTimer = setTimeout(() => (this.root.hidden = false), 160);
  }

  update(progress: LoadProgress): void {
    this.stage.textContent = STAGE_LABEL[progress.stage];
    const determinate = progress.ratio >= 0;
    this.bar.classList.toggle('is-indeterminate', !determinate);
    if (determinate) {
      const pct = Math.round(progress.ratio * 100);
      this.fill.style.width = `${pct}%`;
      this.bar.setAttribute('aria-valuenow', String(pct));
    } else {
      this.fill.style.width = '';
      this.bar.removeAttribute('aria-valuenow');
    }
    this.amount.textContent =
      progress.stage === 'download' && progress.loaded > 0
        ? progress.total > 0
          ? `${formatBytes(progress.loaded)} / ${formatBytes(progress.total)}`
          : formatBytes(progress.loaded)
        : '';
  }

  hide(): void {
    clearTimeout(this.showTimer);
    this.root.hidden = true;
  }
}
