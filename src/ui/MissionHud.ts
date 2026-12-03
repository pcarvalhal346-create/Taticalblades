import type { LevelDefinition } from '../game/mission/level';
import type { MissionStats } from '../game/mission/MissionSimulation';
import { formatMissionTime, RANK_LABEL, type MissionRating } from '../game/mission/rating';
import type { TakedownKind } from '../game/mission/takedowns';
import type { MissionHudState } from '../scenes/mission/MissionScene';
import { el, rangeField } from './dom';
import { ICONS } from './icons';

export interface MissionHudSettings {
  bloodEffects: boolean;
  visionCones: boolean;
  lookSensitivity: number;
}

export interface MissionHudCallbacks {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onExit: () => void;
  onPause: () => void;
  onTakedown: (kind: TakedownKind) => void;
  onCrouch: () => void;
  onSettings: (patch: Partial<MissionHudSettings>) => void;
}

const TOUCH = () => matchMedia('(pointer: coarse)').matches;

/**
 * Mission HUD and menus (DOM, no framework): objective, detection meter,
 * contextual takedown buttons, crouch toggle, joystick visuals, briefing,
 * pause and results panels. Updates the DOM only when values change.
 */
export class MissionHud {
  readonly root: HTMLDivElement;
  readonly surface: HTMLDivElement;
  readonly joystickBase: HTMLDivElement;
  readonly joystickKnob: HTMLDivElement;
  private readonly objective: HTMLDivElement;
  private readonly timer: HTMLSpanElement;
  private readonly meter: HTMLDivElement;
  private readonly meterFill: HTMLSpanElement;
  private readonly prompt: HTMLDivElement;
  private readonly crouchButton: HTMLButtonElement;
  private readonly eliminateButton: HTMLButtonElement;
  private readonly neutralizeButton: HTMLButtonElement;
  private readonly flashLayer: HTMLDivElement;
  private readonly toasts: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private last = { objective: '', time: -1, meter: -1, kinds: '', target: false, crouched: false, status: '' };

  constructor(host: HTMLElement, private readonly level: LevelDefinition, private readonly cb: MissionHudCallbacks) {
    const touch = TOUCH();
    this.surface = el('div', { class: 'tb-mission__surface', attrs: { 'aria-hidden': 'true' } });
    this.joystickKnob = el('div', { class: 'tb-joystick__knob' });
    this.joystickBase = el('div', { class: 'tb-joystick', attrs: { hidden: true } }, [this.joystickKnob]);
    this.surface.append(this.joystickBase);

    this.objective = el('div', { class: 'tb-mission__objective' });
    this.timer = el('span', { class: 'tb-mission__timer tb-mono' });
    this.meterFill = el('span', { class: 'tb-mission__meter-fill' });
    this.meter = el('div', { class: 'tb-mission__meter', attrs: { role: 'meter', 'aria-label': 'Detection', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0 } }, [
      el('span', { class: 'tb-label', text: 'Detection' }),
      el('span', { class: 'tb-mission__meter-track' }, [this.meterFill]),
    ]);
    const pauseButton = el('button', { class: 'tb-btn tb-mission__icon', attrs: { type: 'button', 'aria-label': 'Pause', title: 'Pause (Esc)' }, html: ICONS.pause, on: { pointerdown: (e) => e.stopPropagation(), click: () => cb.onPause() } });

    this.prompt = el('div', { class: 'tb-mission__prompt', attrs: { hidden: true, role: 'status' } });
    const actionButton = (kind: TakedownKind, label: string, key: string) =>
      el('button', {
        class: `tb-mission__action tb-mission__action--${kind}`,
        attrs: { type: 'button', hidden: true, 'aria-label': label },
        on: {
          pointerdown: (e) => e.stopPropagation(),
          click: () => cb.onTakedown(kind),
        },
      }, [el('span', { text: label.toUpperCase() }), touch ? null : el('kbd', { text: key })]);
    this.eliminateButton = actionButton('eliminate', 'Eliminate', 'E');
    this.neutralizeButton = actionButton('neutralize', 'Neutralize', 'Q');
    this.crouchButton = el('button', {
      class: 'tb-mission__action tb-mission__action--crouch',
      attrs: { type: 'button', 'aria-pressed': 'false', 'aria-label': 'Crouch' },
      on: { pointerdown: (e) => e.stopPropagation(), click: () => cb.onCrouch() },
    }, [el('span', { text: 'CROUCH' }), touch ? null : el('kbd', { text: 'C' })]);

    this.flashLayer = el('div', { class: 'tb-mission__flash' });
    this.toasts = el('div', { class: 'tb-mission__toasts', attrs: { 'aria-live': 'polite' } });
    this.panel = el('div', { class: 'tb-mission__overlay', attrs: { hidden: true } });

    this.root = el('div', { class: 'tb-mission', attrs: { 'data-touch': touch ? 'on' : 'off' } }, [
      this.surface,
      el('div', { class: 'tb-mission__crosshair', attrs: { 'aria-hidden': 'true' } }),
      el('div', { class: 'tb-mission__top' }, [el('div', { class: 'tb-mission__brief' }, [this.objective, this.timer]), this.meter, pauseButton]),
      this.toasts,
      this.prompt,
      el('div', { class: 'tb-mission__actions' }, [this.neutralizeButton, this.eliminateButton, this.crouchButton]),
      el('div', { class: 'tb-mission__placeholder', text: 'PROTOTYPE · placeholder figures & training blade' }),
      this.flashLayer,
      this.panel,
    ]);
    host.append(this.root);
  }

  update(s: Readonly<MissionHudState>): void {
    const last = this.last;
    const objective = s.targetDown ? (s.inExtraction ? 'Extracting…' : 'Reach the extraction zone') : `Eliminate the target: ${this.targetName()}`;
    if (objective !== last.objective) {
      last.objective = objective;
      this.objective.replaceChildren(el('span', { class: 'tb-label', text: s.targetDown ? 'Objective 2/2' : 'Objective 1/2' }), el('strong', { text: objective }));
    }
    const sec = Math.floor(s.time);
    if (sec !== last.time) {
      last.time = sec;
      this.timer.textContent = formatMissionTime(s.time);
    }
    const meter = Math.round(s.detection * 100);
    if (meter !== last.meter) {
      last.meter = meter;
      this.meterFill.style.transform = `scaleX(${s.detection})`;
      this.meter.dataset.level = s.detection >= 0.7 ? 'high' : s.detection >= 0.2 ? 'mid' : s.detection > 0 ? 'low' : 'none';
      this.meter.setAttribute('aria-valuenow', String(meter));
    }
    const kinds = s.status === 'playing' ? s.takedown.join(',') : '';
    if (kinds !== last.kinds || s.candidateIsTarget !== last.target) {
      last.kinds = kinds;
      last.target = s.candidateIsTarget;
      this.eliminateButton.hidden = !kinds.includes('eliminate');
      this.neutralizeButton.hidden = !kinds.includes('neutralize');
      this.prompt.hidden = !kinds;
      this.prompt.textContent = kinds ? (s.candidateIsTarget ? `Behind the target (${this.targetName()})` : 'Behind a guard') : '';
    }
    if (s.crouched !== last.crouched) {
      last.crouched = s.crouched;
      this.crouchButton.setAttribute('aria-pressed', String(s.crouched));
    }
    if (s.status !== last.status) {
      last.status = s.status;
      this.root.dataset.status = s.status;
    }
  }

  notify(message: string, tone: 'info' | 'warn' | 'ok' = 'info'): void {
    const node = el('div', { class: `tb-mission__toast tb-mission__toast--${tone}`, text: message });
    this.toasts.append(node);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild?.remove();
    setTimeout(() => node.remove(), 2800);
  }

  flash(kind: 'blood' | 'neutral'): void {
    this.flashLayer.dataset.kind = kind;
    this.flashLayer.classList.remove('is-on');
    void this.flashLayer.offsetWidth; // restart the CSS animation
    this.flashLayer.classList.add('is-on');
  }

  showBriefing(): void {
    const touch = TOUCH();
    const controls = touch
      ? [['Move', 'Left side: drag (push to the edge to run)'], ['Look', 'Right side: drag'], ['Crouch', 'CROUCH button — silent, harder to see'], ['Takedown', 'Approach from behind: ELIMINATE / NEUTRALIZE']]
      : [['Move', 'W A S D · Shift to run'], ['Look', 'Mouse (click to capture)'], ['Crouch', 'C — silent, harder to see'], ['Takedown', 'From behind: E eliminate · Q neutralize'], ['Pause', 'Esc']];
    this.openPanel([
      el('span', { class: 'tb-label', text: 'Operation · Prototype M1' }),
      el('h2', { class: 'tb-mission__title', text: this.level.name }),
      el('p', { text: this.level.briefing }),
      el('dl', { class: 'tb-kv tb-kv--compact' }, controls.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
      el('p', { class: 'tb-muted', text: 'Grey-box prototype: figures and the training blade are placeholders. Getting fully detected ends the mission.' }),
      touch ? el('p', { class: 'tb-muted tb-mission__rotate', text: 'Landscape orientation recommended.' }) : null,
      el('div', { class: 'tb-actions' }, [
        el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Deploy', on: { click: () => this.cb.onStart() } }),
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Back', on: { click: () => this.cb.onExit() } }),
      ]),
    ]);
  }

  showPause(settings: MissionHudSettings): void {
    const toggle = (key: 'bloodEffects' | 'visionCones', label: string, hint: string) => {
      const id = `tb-mission-${key}`;
      return el('label', { class: 'tb-toggle', attrs: { for: id } }, [
        el('span', { class: 'tb-toggle__text' }, [el('strong', { text: label }), el('small', { text: hint })]),
        el('input', { attrs: { type: 'checkbox', id, role: 'switch', checked: settings[key] }, on: { change: (e) => this.cb.onSettings({ [key]: (e.target as HTMLInputElement).checked }) } }),
        el('span', { class: 'tb-toggle__track', attrs: { 'aria-hidden': 'true' } }),
      ]);
    };
    this.openPanel([
      el('span', { class: 'tb-label', text: 'Paused' }),
      el('h2', { class: 'tb-mission__title', text: this.level.name }),
      el('div', { class: 'tb-actions tb-actions--stack' }, [
        el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Resume', on: { click: () => this.cb.onResume() } }),
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Restart mission', on: { click: () => this.cb.onRestart() } }),
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Abort to missions', on: { click: () => this.cb.onExit() } }),
      ]),
      el('h3', { class: 'tb-label', text: 'Options' }),
      toggle('bloodEffects', 'Blood effects', 'Stylised particles on eliminations'),
      toggle('visionCones', 'Guard vision cones', 'Show where guards are looking'),
      rangeField({ label: 'Look sensitivity', min: 0.4, max: 2.5, step: 0.1, value: settings.lookSensitivity, format: (v) => `${v.toFixed(1)}×`, onInput: (v) => this.cb.onSettings({ lookSensitivity: v }) }),
    ]);
  }

  showResults(outcome: { completed: boolean; reason: string; rating: MissionRating; stats: MissionStats }): void {
    const { rating, stats } = outcome;
    const rows: Array<[string, string]> = [
      ['Time', formatMissionTime(stats.time)],
      ['Eliminated', String(stats.eliminated)],
      ['Neutralised', String(stats.neutralized)],
      ['Times spotted', String(stats.spotted)],
      ['Bodies found', String(stats.bodiesFound)],
      ['Noise heard', String(stats.heard)],
      ['Score', String(rating.score)],
    ];
    this.openPanel([
      el('span', { class: 'tb-label', text: outcome.completed ? 'Mission complete' : 'Mission failed' }),
      el('h2', { class: 'tb-mission__title tb-mission__rank', attrs: { 'data-rank': rating.rank }, text: RANK_LABEL[rating.rank].toUpperCase() }),
      outcome.completed ? null : el('p', { text: outcome.reason }),
      el('dl', { class: 'tb-kv tb-kv--compact' }, rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { class: 'tb-mono', text: v })])),
      rating.notes.length && outcome.completed ? el('p', { class: 'tb-muted', text: rating.notes.join(' · ') }) : null,
      el('div', { class: 'tb-actions' }, [
        el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: outcome.completed ? 'Play again' : 'Retry', on: { click: () => this.cb.onRestart() } }),
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Exit to missions', on: { click: () => this.cb.onExit() } }),
      ]),
    ]);
  }

  hidePanel(): void {
    this.panel.hidden = true;
    this.panel.replaceChildren();
    this.root.dataset.panel = 'off';
  }

  dispose(): void {
    this.root.remove();
  }

  private openPanel(children: Array<Node | null>): void {
    this.panel.replaceChildren(el('div', { class: 'tb-mission__card', attrs: { role: 'dialog', 'aria-modal': 'true' } }, children));
    this.panel.hidden = false;
    this.root.dataset.panel = 'on';
    this.panel.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }

  private targetName(): string {
    return this.level.npcs.find((n) => n.role === 'target')?.name ?? 'target';
  }
}
