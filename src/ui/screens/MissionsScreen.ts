import type { LevelDefinition } from '../../game/mission/level';
import { el } from '../dom';
import { ICONS } from '../icons';
import { screenHeader, type Screen } from './common';

export interface MissionsScreenDeps {
  missions: readonly LevelDefinition[];
  play: (missionId: string) => void;
}

/** Operations list: the playable missions plus clearly locked future work. */
export class MissionsScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen tb-missions' });

  constructor(private readonly deps: MissionsScreenDeps) {}

  render(): void {
    const cards = this.deps.missions.map((m) => {
      const guards = m.npcs.filter((n) => n.role === 'guard').length;
      const target = m.npcs.find((n) => n.role === 'target');
      return el('article', { class: 'tb-mission-card' }, [
        el('div', { class: 'tb-mission-card__head' }, [
          el('span', { class: 'tb-mission-card__icon', html: ICONS.target }),
          el('div', {}, [el('span', { class: 'tb-label', text: 'Prototype · grey-box' }), el('h2', { text: m.name })]),
        ]),
        el('p', { class: 'tb-muted', text: m.briefing }),
        el('dl', { class: 'tb-kv tb-kv--compact' }, [
          el('dt', { text: 'Target' }),
          el('dd', { text: target ? `Code name ${target.name}` : '—' }),
          el('dt', { text: 'Guards' }),
          el('dd', { text: String(guards) }),
          el('dt', { text: 'Blade' }),
          el('dd', { text: 'Training blade (placeholder)' }),
        ]),
        el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Brief & deploy', on: { click: () => this.deps.play(m.id) } }),
      ]);
    });
    const locked = (title: string, phase: string, text: string) =>
      el('article', { class: 'tb-mission-card is-locked', attrs: { 'aria-disabled': 'true' } }, [
        el('div', { class: 'tb-mission-card__head' }, [
          el('span', { class: 'tb-mission-card__icon', html: ICONS.lock }),
          el('div', {}, [el('span', { class: 'tb-label', text: phase }), el('h2', { text: title })]),
        ]),
        el('p', { class: 'tb-muted', text }),
      ]);
    this.element.replaceChildren(
      screenHeader('Operations', 'First-person stealth missions. Approach unseen; every takedown is a short, stylised sequence.'),
      el('div', { class: 'tb-mission-grid' }, [
        ...cards,
        locked('Knife movesets', 'Phase M2', 'Each knife type with its own takedown and disarm sequences, and a focus mode to choose them.'),
        locked('Story missions', 'Phase M4', 'Authored maps with targets, routines and multiple routes.'),
      ]),
    );
  }
}
