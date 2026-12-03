import { OUTCOME_LABEL, ZONE_LABEL, type KnifeDefinition, type MoveContext } from '../../game/mission/knives';
import type { LevelDefinition } from '../../game/mission/level';
import { el } from '../dom';
import { ICONS } from '../icons';
import { screenHeader, type Screen } from './common';

export interface MissionsScreenDeps {
  missions: readonly LevelDefinition[];
  knives: readonly KnifeDefinition[];
  /** Id of the equipped knife. */
  selectedKnife: () => string;
  selectKnife: (id: string) => void;
  play: (missionId: string) => void;
}

const CONTEXT_LABEL: Record<MoveContext, string> = { rear: 'From behind', front: 'Face to face' };

/** Operations: knife loadout, the playable missions and clearly locked future work. */
export class MissionsScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen tb-missions' });

  constructor(private readonly deps: MissionsScreenDeps) {}

  render(): void {
    const knife = this.deps.knives.find((k) => k.id === this.deps.selectedKnife()) ?? this.deps.knives[0];
    const cards = this.deps.missions.map((m) => {
      const guards = m.npcs.filter((n) => n.role === 'guard').length;
      const target = m.npcs.find((n) => n.role === 'target');
      return el('article', { class: 'tb-mission-card' }, [
        el('div', { class: 'tb-mission-card__head' }, [
          el('span', { class: 'tb-mission-card__icon', html: ICONS.target }),
          el('div', {}, [el('span', { class: 'tb-label', text: m.label ?? 'Operation' }), el('h2', { text: m.name })]),
        ]),
        el('p', { class: 'tb-muted', text: m.summary ?? m.briefing }),
        el('dl', { class: 'tb-kv tb-kv--compact' }, [
          el('dt', { text: 'Target' }),
          el('dd', { text: target ? `Code name ${target.name}` : '—' }),
          el('dt', { text: 'Guards' }),
          el('dd', { text: `${guards} (armed with batons)` }),
          ...(m.intel?.length ? [el('dt', { text: 'Intel' }), el('dd', { text: `${m.intel.length} items to find` })] : []),
          el('dt', { text: 'Knife' }),
          el('dd', { text: `${knife.name} (placeholder model)` }),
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
      this.loadout(knife),
      el('div', { class: 'tb-mission-grid' }, [
        ...cards,
        locked('Armoury link', 'Phase M5', 'Loadout from your inventory, mission rewards and saved results.'),
        locked('More operations', 'Phase M6', 'New maps, enemy types and knives, tuned on real devices.'),
      ]),
    );
  }

  private loadout(knife: KnifeDefinition): HTMLElement {
    const options = this.deps.knives.map((k) =>
      el('button', {
        class: 'tb-knife-chip',
        attrs: { type: 'button', role: 'radio', 'aria-checked': String(k.id === knife.id), 'data-knife': k.id },
        on: {
          click: () => {
            this.deps.selectKnife(k.id);
            this.render();
          },
        },
      }, [el('strong', { text: k.name }), el('small', { text: `${k.moves.length} moves` })]),
    );
    const bars: Array<[string, number]> = [
      ['Tempo', Math.round((1.6 - knife.tempo) * 5)],
      ['Reach', Math.round((knife.reach - 1.2) * 5)],
      ['Quiet', Math.round(5 - Math.max(...knife.moves.map((m) => m.noise)))],
    ];
    return el('section', { class: 'tb-loadout', attrs: { 'aria-label': 'Knife loadout' } }, [
      el('div', { class: 'tb-loadout__head' }, [el('span', { class: 'tb-label', text: 'Loadout · knife' }), el('div', { class: 'tb-loadout__options', attrs: { role: 'radiogroup', 'aria-label': 'Knife' } }, options)]),
      el('div', { class: 'tb-loadout__detail' }, [
        el('div', {}, [
          el('span', { class: 'tb-label', text: knife.type }),
          el('h2', { text: knife.name }),
          el('p', { class: 'tb-muted', text: knife.summary }),
          el('dl', { class: 'tb-loadout__bars', attrs: { title: 'Game balance values' } }, bars.flatMap(([label, v]) => {
            const level = Math.max(1, Math.min(5, v));
            return [el('dt', { class: 'tb-label', text: label }), el('dd', { attrs: { 'aria-label': `${level} of 5` } }, Array.from({ length: 5 }, (_, i) => el('span', { class: i < level ? 'is-on' : '' })))];
          })),
        ]),
        el('ul', { class: 'tb-mission__moves' }, knife.moves.map((m) =>
          el('li', { attrs: { 'data-outcome': m.outcome } }, [el('span', { text: m.name }), el('small', { text: `${ZONE_LABEL[m.zone]} · ${OUTCOME_LABEL[m.outcome]} · ${CONTEXT_LABEL[m.context]}` })]),
        )),
      ]),
      el('p', { class: 'tb-muted tb-loadout__note', text: 'Knife types are real categories; the models are generic placeholders. Values are game balance, and every move is a stylised game sequence.' }),
    ]);
  }
}
