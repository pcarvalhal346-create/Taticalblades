import { el } from './dom';
import { ICONS } from './icons';

/** Subtle, non-blocking reward notifications (never steal focus or pointer). */
export class AchievementToasts {
  private readonly root = el('div', { class: 'tb-rewards', attrs: { 'aria-live': 'polite', role: 'status' } });

  constructor(host: HTMLElement) {
    host.append(this.root);
  }

  show(kind: 'achievement' | 'level' | 'collection', title: string, detail: string): void {
    const node = el('div', { class: 'tb-reward', attrs: { 'data-kind': kind } }, [
      el('span', { class: 'tb-reward__icon', html: kind === 'achievement' ? ICONS.trophy : kind === 'level' ? ICONS.star : ICONS.box }),
      el('span', {}, [el('strong', { text: title }), el('small', { text: detail })]),
    ]);
    this.root.append(node);
    while (this.root.children.length > 3) this.root.firstElementChild?.remove();
    setTimeout(() => {
      node.classList.add('is-leaving');
      setTimeout(() => node.remove(), 400);
    }, 4200);
  }
}
