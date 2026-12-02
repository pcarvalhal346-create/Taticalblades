import { el } from './dom';
import { ICONS } from './icons';

/** Full-page error for unrecoverable start-up failures (e.g. no WebGL 2). */
export function showFatalScreen(host: HTMLElement, title: string, message: string, detail?: string): void {
  host.replaceChildren(
    el('div', { class: 'tb-fatal', attrs: { role: 'alert' } }, [
      el('div', { class: 'tb-fatal__card' }, [
        el('span', { class: 'tb-fatal__icon', html: ICONS.warning }),
        el('div', { class: 'tb-label', text: 'TACTICAL BLADES' }),
        el('h1', { text: title }),
        el('p', { text: message }),
        detail ? el('details', {}, [el('summary', { text: 'Technical details' }), el('pre', { text: detail })]) : null,
        el('button', {
          class: 'tb-btn tb-btn--primary',
          attrs: { type: 'button' },
          text: 'Reload',
          on: { click: () => location.reload() },
        }),
      ]),
    ]),
  );
}
