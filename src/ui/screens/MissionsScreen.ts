import { ArmouryError, type GameSession } from '../../game/GameSession';
import { DEFAULT_MISSION_REWARD, MISSION_REWARDS, type MissionFinish } from '../../game/Armoury';
import { OUTCOME_LABEL, ZONE_LABEL, type KnifeDefinition, type MoveContext } from '../../game/mission/knives';
import type { LevelDefinition } from '../../game/mission/level';
import { formatMissionTime, RANK_LABEL } from '../../game/mission/rating';
import { BLADE_CATEGORY_LABELS } from '../../game/types';
import { el } from '../dom';
import { ICONS } from '../icons';
import { screenHeader, type Screen } from './common';

export interface MissionsScreenDeps {
  missions: readonly LevelDefinition[];
  session: GameSession;
  play: (missionId: string) => void;
  toast: (message: string, tone?: 'info' | 'warn' | 'error') => void;
  isDeveloper: () => boolean;
}

const CONTEXT_LABEL: Record<MoveContext, string> = { rear: 'From behind', front: 'Face to face' };

const rewardText = (xp: number, credits: number) => [xp ? `+${xp} XP` : null, credits ? `+${credits} cr` : null].filter(Boolean).join(' · ');

/**
 * Operations (Phase M5): the armoury (knives owned, requisitioned with
 * credits or issued by a linked inventory item; finishes bought or carried
 * over from the workshop), the playable missions with their saved records
 * and rewards, and clearly locked future work.
 */
export class MissionsScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen tb-missions' });
  /** Knife shown in the armoury detail (may be one not owned yet). */
  private viewKnifeId: string | null = null;
  /** A locked finish the player tapped: shows its buy button. */
  private pendingFinishId: string | null = null;

  constructor(private readonly deps: MissionsScreenDeps) {}

  render(): void {
    const session = this.deps.session;
    const loadout = session.loadout();
    const view = session.knives.find((k) => k.id === this.viewKnifeId) ?? loadout.knife;
    this.element.replaceChildren(
      screenHeader('Operations', 'First-person stealth missions. Approach unseen; every takedown is a short, stylised sequence.'),
      this.armoury(view),
      el('div', { class: 'tb-mission-grid' }, [
        ...this.deps.missions.map((m) => this.missionCard(m)),
        el('article', { class: 'tb-mission-card is-locked', attrs: { 'aria-disabled': 'true' } }, [
          el('div', { class: 'tb-mission-card__head' }, [
            el('span', { class: 'tb-mission-card__icon', html: ICONS.lock }),
            el('div', {}, [el('span', { class: 'tb-label', text: 'Phase M6' }), el('h2', { text: 'More operations' })]),
          ]),
          el('p', { class: 'tb-muted', text: 'New maps, enemy types and knives, licensed art, tuned on real devices.' }),
        ]),
      ]),
    );
  }

  // ---------------------------------------------------------------- missions

  private missionCard(m: LevelDefinition): HTMLElement {
    const session = this.deps.session;
    const guards = m.npcs.filter((n) => n.role === 'guard').length;
    const target = m.npcs.find((n) => n.role === 'target');
    const record = session.missionRecord(m.id);
    const loadout = session.loadout();
    const intelTotal = m.intel?.length ?? 0;
    const first = m.reward ?? DEFAULT_MISSION_REWARD;
    const bonus = (key: string, label: string, xp: number, credits: number) =>
      el('li', { attrs: { 'data-claimed': String(session.hasReward(key)) } }, [el('span', { text: label }), el('small', { class: 'tb-mono', text: session.hasReward(key) ? 'Earned' : rewardText(xp, credits) })]);
    const rows: Array<[string, string]> = [
      ['Target', target ? `Code name ${target.name}` : '—'],
      ['Guards', `${guards} (armed with batons)`],
      ...(intelTotal ? ([['Intel', `${intelTotal} items to find`]] as Array<[string, string]>) : []),
      ['Knife', `${loadout.knife.name}${loadout.finish ? ` · ${loadout.finish.name}` : ''} (placeholder model)`],
    ];
    const recordRows: Array<[string, string]> = record && (record.completions || record.failures)
      ? [
          ['Best rank', record.bestRank ? RANK_LABEL[record.bestRank] : 'Not completed'],
          ['Best score', record.completions ? String(record.bestScore) : '—'],
          ['Fastest', record.bestTime !== null ? formatMissionTime(record.bestTime) : '—'],
          ['Runs', `${record.completions} completed · ${record.failures} failed`],
          ...(intelTotal ? ([['Intel extracted', `${record.intelFound.length}/${intelTotal}`]] as Array<[string, string]>) : []),
        ]
      : [];
    return el('article', { class: 'tb-mission-card', attrs: { 'data-mission': m.id } }, [
      el('div', { class: 'tb-mission-card__head' }, [
        el('span', { class: 'tb-mission-card__icon', html: ICONS.target }),
        el('div', {}, [el('span', { class: 'tb-label', text: m.label ?? 'Operation' }), el('h2', { text: m.name })]),
        record?.bestRank ? el('span', { class: 'tb-mission-card__rank', attrs: { 'data-rank': record.bestRank }, text: RANK_LABEL[record.bestRank] }) : null,
      ]),
      el('p', { class: 'tb-muted', text: m.summary ?? m.briefing }),
      el('dl', { class: 'tb-kv tb-kv--compact' }, rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
      recordRows.length
        ? el('div', { class: 'tb-mission-card__record' }, [
            el('span', { class: 'tb-label', text: 'Your record' }),
            el('dl', { class: 'tb-kv tb-kv--compact' }, recordRows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { class: 'tb-mono', text: v })])),
          ])
        : null,
      el('div', { class: 'tb-mission-card__rewards' }, [
        el('span', { class: 'tb-label', text: 'Rewards' }),
        el('ul', {}, [
          bonus(`mission:${m.id}:complete`, 'First completion', first.xp, first.credits),
          bonus(`mission:${m.id}:rank:shadow`, 'Shadow rank', MISSION_REWARDS.rank.shadow.xp, MISSION_REWARDS.rank.shadow.credits),
          bonus(`mission:${m.id}:rank:ghost`, 'Ghost rank', MISSION_REWARDS.rank.ghost.xp, MISSION_REWARDS.rank.ghost.credits),
          ...(intelTotal ? [el('li', {}, [el('span', { text: 'Each intel extracted' }), el('small', { class: 'tb-mono', text: rewardText(MISSION_REWARDS.intel.xp, MISSION_REWARDS.intel.credits) })])] : []),
          el('li', {}, [el('span', { text: 'Every completed run' }), el('small', { class: 'tb-mono', text: `+${MISSION_REWARDS.fieldPay.professional}–${MISSION_REWARDS.fieldPay.ghost} cr` })]),
        ]),
      ]),
      el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Brief & deploy', on: { click: () => this.deps.play(m.id) } }),
    ]);
  }

  // ---------------------------------------------------------------- armoury

  private armoury(view: KnifeDefinition): HTMLElement {
    const session = this.deps.session;
    const loadout = session.loadout();
    const chips = session.knives.map((k) => {
      const own = session.knifeOwnership(k);
      const equipped = k.id === loadout.knife.id;
      const sub = equipped ? 'Equipped' : own.owned ? (own.armoury ? `${k.moves.length} moves` : 'From collection') : `${k.price} cr`;
      return el('button', {
        class: 'tb-knife-chip',
        attrs: { type: 'button', role: 'radio', 'aria-checked': String(k.id === view.id), 'data-knife': k.id, 'data-owned': String(own.owned) },
        on: {
          click: () => {
            this.viewKnifeId = k.id;
            this.pendingFinishId = null;
            if (own.owned && !equipped) this.act(() => session.equipKnife(k.id));
            else this.render();
          },
        },
      }, [el('strong', {}, [own.owned ? null : el('span', { class: 'tb-knife-chip__lock', html: ICONS.lock }), k.name]), el('small', { text: sub })]);
    });
    return el('section', { class: 'tb-loadout', attrs: { 'aria-label': 'Armoury' } }, [
      el('div', { class: 'tb-loadout__head' }, [
        el('span', { class: 'tb-label', text: 'Armoury · knife' }),
        el('div', { class: 'tb-loadout__options', attrs: { role: 'radiogroup', 'aria-label': 'Knife' } }, chips),
        el('div', { class: 'tb-credits', attrs: { title: 'Fictional game currency, earned only by playing missions' } }, [
          el('span', { class: 'tb-label', text: 'Credits' }),
          el('strong', { class: 'tb-mono', attrs: { 'data-credits': String(session.credits) }, text: String(session.credits) }),
        ]),
      ]),
      el('div', { class: 'tb-loadout__detail' }, [
        el('div', {}, [
          el('span', { class: 'tb-label', text: view.type }),
          el('h2', { text: view.name }),
          el('p', { class: 'tb-muted', text: view.summary }),
          this.bars(view),
          this.ownershipBlock(view),
        ]),
        el('ul', { class: 'tb-mission__moves' }, view.moves.map((m) =>
          el('li', { attrs: { 'data-outcome': m.outcome } }, [el('span', { text: m.name }), el('small', { text: `${ZONE_LABEL[m.zone]} · ${OUTCOME_LABEL[m.outcome]} · ${CONTEXT_LABEL[m.context]}` })]),
        )),
      ]),
      session.knifeOwnership(view).owned ? this.finishBlock(view) : null,
      el('p', { class: 'tb-muted tb-loadout__note', text: 'Knife types are real categories; the mission models are generic placeholders. Finishes are visual only, values are game balance, and every move is a stylised game sequence. Credits are a fictional currency earned by playing — there are no real-money purchases.' }),
      this.deps.isDeveloper()
        ? el('div', { class: 'tb-actions' }, [
            el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Developer: +500 credits', on: { click: () => this.act(() => session.developerGrantCredits(500)) } }),
          ])
        : null,
    ]);
  }

  private bars(knife: KnifeDefinition): HTMLElement {
    const bars: Array<[string, number]> = [
      ['Tempo', Math.round((1.6 - knife.tempo) * 5)],
      ['Reach', Math.round((knife.reach - 1.2) * 5)],
      ['Quiet', Math.round(5 - Math.max(...knife.moves.map((m) => m.noise)))],
    ];
    return el('dl', { class: 'tb-loadout__bars', attrs: { title: 'Game balance values' } }, bars.flatMap(([label, v]) => {
      const level = Math.max(1, Math.min(5, v));
      return [el('dt', { class: 'tb-label', text: label }), el('dd', { attrs: { 'aria-label': `${level} of 5` } }, Array.from({ length: 5 }, (_, i) => el('span', { class: i < level ? 'is-on' : '' })))];
    }));
  }

  /** Requisition button, or the issue source (armoury / a linked inventory item). */
  private ownershipBlock(knife: KnifeDefinition): HTMLElement {
    const session = this.deps.session;
    const own = session.knifeOwnership(knife);
    const loadout = session.loadout();
    const categories = knife.workshopCategories.map((c) => BLADE_CATEGORY_LABELS[c]).join(' or ');
    const linkHint = el('p', { class: 'tb-field__hint', text: `Workshop link: an owned ${categories} item in your inventory issues this knife and carries its name and finish into missions.` });
    if (!own.owned) {
      const short = session.credits < knife.price;
      return el('div', { class: 'tb-armoury__buy' }, [
        el('button', {
          class: 'tb-btn tb-btn--primary',
          attrs: { type: 'button', disabled: short, 'data-buy-knife': knife.id },
          text: `Requisition · ${knife.price} cr`,
          on: { click: () => this.act(() => session.purchaseKnife(knife.id), `${knife.name} requisitioned and equipped.`, () => session.equipKnife(knife.id)) },
        }),
        short ? el('small', { class: 'tb-muted', text: `${knife.price - session.credits} more credits needed — complete missions to earn them.` }) : null,
        linkHint,
      ]);
    }
    const items = session.linkedItems(knife);
    if (!items.length) return el('div', { class: 'tb-armoury__source' }, [linkHint]);
    const equippedHere = loadout.knife.id === knife.id;
    const current = equippedHere ? loadout.item?.instanceId ?? null : null;
    const option = (instanceId: string | null, label: string, sub: string) =>
      el('button', {
        class: 'tb-knife-chip tb-knife-chip--small',
        attrs: { type: 'button', role: 'radio', 'aria-checked': String(equippedHere && current === instanceId), 'data-item': instanceId ?? 'armoury' },
        on: { click: () => this.act(() => session.equipKnife(knife.id, instanceId)) },
      }, [el('strong', { text: label }), el('small', { text: sub })]);
    return el('div', { class: 'tb-armoury__source' }, [
      el('span', { class: 'tb-label', text: 'Carry into missions' }),
      el('div', { class: 'tb-loadout__options', attrs: { role: 'radiogroup', 'aria-label': 'Item carried' } }, [
        own.armoury ? option(null, 'Armoury issue', 'Placeholder') : null,
        ...items.map((i) => {
          const finish = session.finishes.find((f) => f.id === i.variantId);
          return option(i.instanceId, i.customName ?? session.catalog.blade(i.bladeId)?.displayName ?? 'Item', finish ? finish.name : 'Factory finish');
        }),
      ]),
      el('p', { class: 'tb-field__hint', text: 'The mission still uses the placeholder knife model; the item’s name and finish come with it.' }),
    ]);
  }

  private finishBlock(knife: KnifeDefinition): HTMLElement {
    const session = this.deps.session;
    const loadout = session.loadout();
    const equippedHere = loadout.knife.id === knife.id;
    if (equippedHere && loadout.item) {
      return el('div', { class: 'tb-armoury__finishes' }, [
        el('span', { class: 'tb-label', text: 'Finish' }),
        el('p', { class: 'tb-muted', text: `${loadout.finish?.name ?? 'Factory finish'} — taken from the carried item. Change it in the inventory, or carry the armoury issue to pick a finish here.` }),
      ]);
    }
    const chosen = session.profile.armoury.knifeFinish[knife.id] ?? null;
    const swatch = (f: MissionFinish | null) => {
      const own = f ? session.finishOwnership(f) : { owned: true, bought: false, collection: false };
      const active = (f?.id ?? null) === chosen && own.owned;
      const sub = !f ? 'Placeholder colours' : own.owned ? (own.collection && !own.bought ? 'From collection' : 'Unlocked') : `${f.price} cr`;
      return el('button', {
        class: 'tb-finish',
        attrs: { type: 'button', role: 'radio', 'aria-checked': String(active), 'data-finish': f?.id ?? 'factory', 'data-owned': String(own.owned), 'data-pending': String(!!f && f.id === this.pendingFinishId) },
        on: {
          click: () => {
            if (!f || own.owned) {
              this.pendingFinishId = null;
              this.act(() => session.setKnifeFinish(knife.id, f?.id ?? null));
            } else {
              this.pendingFinishId = f.id;
              this.render();
            }
          },
        },
      }, [el('span', { class: 'tb-finish__swatch', attrs: { style: `background:${f?.swatch ?? knife.shape.bladeColor}` } }), el('strong', { text: f?.name ?? 'Factory' }), el('small', { text: sub })]);
    };
    const pending = session.finishes.find((f) => f.id === this.pendingFinishId && !session.finishOwnership(f).owned);
    return el('div', { class: 'tb-armoury__finishes' }, [
      el('span', { class: 'tb-label', text: equippedHere ? 'Finish' : `Finish · ${knife.name}` }),
      el('div', { class: 'tb-finish-row', attrs: { role: 'radiogroup', 'aria-label': 'Finish' } }, [swatch(null), ...session.finishes.map(swatch)]),
      pending
        ? el('div', { class: 'tb-armoury__buy' }, [
            el('p', { class: 'tb-muted', text: `${pending.name}: ${pending.description}` }),
            el('button', {
              class: 'tb-btn tb-btn--primary',
              attrs: { type: 'button', disabled: session.credits < pending.price, 'data-buy-finish': pending.id },
              text: `Buy ${pending.name} · ${pending.price} cr`,
              on: {
                click: () => {
                  this.pendingFinishId = null;
                  this.act(() => session.purchaseFinish(pending.id), `${pending.name} unlocked for every knife.`, () => session.setKnifeFinish(knife.id, pending.id));
                },
              },
            }),
            session.credits < pending.price ? el('small', { class: 'tb-muted', text: `${pending.price - session.credits} more credits needed.` }) : null,
          ])
        : null,
      el('p', { class: 'tb-field__hint', text: 'Finishes are workshop cosmetic variants. Owning an inventory item in a finish unlocks it here too; a bought finish works on every knife.' }),
    ]);
  }

  /** Run an armoury action; errors become toasts, success re-renders. */
  private act(fn: () => void, success?: string, then?: () => void): void {
    try {
      fn();
      then?.();
      if (success) this.deps.toast(success);
    } catch (error) {
      if (error instanceof ArmouryError) this.deps.toast(error.message, 'warn');
      else throw error;
    }
    this.render();
  }
}
