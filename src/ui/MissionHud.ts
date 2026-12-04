import type { IntelDefinition, LevelDefinition } from '../game/mission/level';
import type { MissionStats } from '../game/mission/MissionSimulation';
import { formatMissionTime, RANK_LABEL, type MissionRating } from '../game/mission/rating';
import { OUTCOME_LABEL, ZONE_LABEL, type KnifeDefinition, type MoveContext } from '../game/mission/knives';
import type { MissionHudState } from '../scenes/mission/MissionScene';
import type { MissionResultSummary } from '../game/GameSession';
import type { MissionRecord } from '../game/types';
import { el, rangeField } from './dom';
import { ICONS } from './icons';
import { MissionRadar, type RadarSource } from './MissionRadar';

export interface MissionHudSettings {
  bloodEffects: boolean;
  visionCones: boolean;
  radar: boolean;
  lookSensitivity: number;
  cameraMotion: number;
  soundVolume: number;
  ambienceVolume: number;
}

/** Phase M5: what the player carries in (names only) and the saved record before this run. */
export interface MissionGear {
  finish: string | null;
  item: string | null;
  record: MissionRecord | null;
}

export interface MissionHudCallbacks {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onExit: () => void;
  onPause: () => void;
  /** Open/close focus mode on the current candidate. */
  onFocus: () => void;
  /** Choose the candidate's move at this index. */
  onMove: (index: number) => void;
  /** Pick up / drop / hide a body. */
  onCarry: () => void;
  /** Throw a distraction. */
  onThrow: () => void;
  onCrouch: () => void;
  onSettings: (patch: Partial<MissionHudSettings>) => void;
}

const TOUCH = () => matchMedia('(pointer: coarse)').matches;

/**
 * Mission HUD and menus (DOM, no framework): objective, detection meter,
 * contextual takedown/disarm button, focus move picker, crouch toggle,
 * joystick visuals, briefing, pause and results panels. Updates the DOM only
 * when values change.
 */
export class MissionHud {
  readonly root: HTMLDivElement;
  readonly surface: HTMLDivElement;
  readonly joystickBase: HTMLDivElement;
  readonly joystickKnob: HTMLDivElement;
  private readonly radar = new MissionRadar();
  private readonly objective: HTMLDivElement;
  private readonly timer: HTMLSpanElement;
  private readonly meter: HTMLDivElement;
  private readonly meterFill: HTMLSpanElement;
  private readonly prompt: HTMLDivElement;
  private readonly crouchButton: HTMLButtonElement;
  private readonly focusButton: HTMLButtonElement;
  private readonly focusLabel: HTMLSpanElement;
  private readonly focusPanel: HTMLDivElement;
  private readonly focusTitle: HTMLSpanElement;
  private readonly focusMoves: HTMLDivElement;
  private readonly focusTimer: HTMLSpanElement;
  private readonly flashLayer: HTMLDivElement;
  private readonly toasts: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private readonly phaseBadge: HTMLSpanElement;
  private readonly lightTag: HTMLSpanElement;
  private readonly radio: HTMLDivElement;
  private readonly carryButton: HTMLButtonElement;
  private readonly carryLabel: HTMLSpanElement;
  private readonly throwButton: HTMLButtonElement;
  private readonly throwLabel: HTMLSpanElement;
  private readonly activity: HTMLDivElement;
  private readonly intelLine: HTMLDivElement;
  private readonly clearanceTag: HTMLSpanElement;
  private last = { objective: '', time: -1, meter: -1, moves: '', crouched: false, status: '', focus: -1, phase: '', radio: '', light: '', carry: '', throw: '', activity: '', intel: '', clearance: false };

  constructor(
    host: HTMLElement,
    private readonly level: LevelDefinition,
    private readonly knife: KnifeDefinition,
    private readonly gear: MissionGear,
    private readonly cb: MissionHudCallbacks,
  ) {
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
    const stop = (e: Event) => e.stopPropagation();
    this.focusLabel = el('span', { text: 'TAKEDOWN' });
    this.focusButton = el('button', {
      class: 'tb-mission__action tb-mission__action--focus',
      attrs: { type: 'button', hidden: true, 'aria-label': 'Takedown: choose a move' },
      on: { pointerdown: stop, click: () => cb.onFocus() },
    }, [this.focusLabel, touch ? null : el('kbd', { text: 'E' })]);

    this.focusTitle = el('span', { class: 'tb-label' });
    this.focusMoves = el('div', { class: 'tb-focus__moves' });
    this.focusTimer = el('span', { class: 'tb-focus__timer-fill' });
    this.focusPanel = el('div', { class: 'tb-focus', attrs: { hidden: true, role: 'group', 'aria-label': 'Choose a move' } }, [
      el('div', { class: 'tb-focus__head' }, [
        this.focusTitle,
        el('button', { class: 'tb-btn tb-btn--ghost tb-focus__cancel', attrs: { type: 'button' }, text: touch ? 'Cancel' : 'Cancel (Esc)', on: { pointerdown: stop, click: () => cb.onFocus() } }),
      ]),
      el('span', { class: 'tb-focus__timer', attrs: { 'aria-hidden': 'true' } }, [this.focusTimer]),
      this.focusMoves,
    ]);
    this.crouchButton = el('button', {
      class: 'tb-mission__action tb-mission__action--crouch',
      attrs: { type: 'button', 'aria-pressed': 'false', 'aria-label': 'Crouch' },
      on: { pointerdown: (e) => e.stopPropagation(), click: () => cb.onCrouch() },
    }, [el('span', { text: 'CROUCH' }), touch ? null : el('kbd', { text: 'C' })]);

    this.phaseBadge = el('span', { class: 'tb-mission__phase tb-mono', attrs: { hidden: true, role: 'status' } });
    this.lightTag = el('span', { class: 'tb-mission__light' });
    this.radio = el('div', { class: 'tb-mission__radio tb-mono', attrs: { hidden: true } });
    this.activity = el('div', { class: 'tb-mission__activity', attrs: { hidden: true } });
    this.intelLine = el('div', { class: 'tb-mission__intel tb-mono', attrs: { hidden: true } });
    this.clearanceTag = el('span', { class: 'tb-mission__light tb-mission__clearance', attrs: { hidden: true }, text: 'Low clearance' });
    this.carryLabel = el('span', { text: 'CARRY' });
    this.carryButton = el('button', {
      class: 'tb-mission__action tb-mission__action--carry',
      attrs: { type: 'button', hidden: true, 'aria-label': 'Carry or drop a body' },
      on: { pointerdown: stop, click: () => cb.onCarry() },
    }, [this.carryLabel, touch ? null : el('kbd', { text: 'F' })]);
    this.throwLabel = el('span', { text: 'THROW' });
    this.throwButton = el('button', {
      class: 'tb-mission__action tb-mission__action--throw',
      attrs: { type: 'button', 'aria-label': 'Throw a bolt to distract guards' },
      on: { pointerdown: stop, click: () => cb.onThrow() },
    }, [this.throwLabel, touch ? null : el('kbd', { text: 'G' })]);

    this.flashLayer = el('div', { class: 'tb-mission__flash' });
    this.toasts = el('div', { class: 'tb-mission__toasts', attrs: { 'aria-live': 'polite' } });
    this.panel = el('div', { class: 'tb-mission__overlay', attrs: { hidden: true } });

    this.root = el('div', { class: 'tb-mission', attrs: { 'data-touch': touch ? 'on' : 'off' } }, [
      this.surface,
      el('div', { class: 'tb-mission__crosshair', attrs: { 'aria-hidden': 'true' } }),
      el('div', { class: 'tb-mission__top' }, [
        el('div', { class: 'tb-mission__brief' }, [this.objective, this.activity, this.timer, this.intelLine, this.radio]),
        el('div', { class: 'tb-mission__status' }, [this.meter, el('div', { class: 'tb-mission__status-row' }, [this.lightTag, this.clearanceTag, this.phaseBadge])]),
        pauseButton,
      ]),
      this.radar.element,
      this.toasts,
      this.prompt,
      el('div', { class: 'tb-mission__actions' }, [this.focusButton, this.carryButton, this.throwButton, this.crouchButton]),
      this.focusPanel,
      el('div', { class: 'tb-mission__placeholder', text: `PROTOTYPE · ${knife.name} · placeholder models` }),
      this.flashLayer,
      this.panel,
    ]);
    host.append(this.root);
  }

  update(s: Readonly<MissionHudState>): void {
    const last = this.last;
    const exitText = this.level.exits?.length ? 'Reach an extraction point' : 'Reach the extraction zone';
    const objective = s.targetDown ? (s.inExtraction ? 'Extracting…' : exitText) : `Eliminate the target: ${this.targetName()}`;
    if (objective !== last.objective) {
      last.objective = objective;
      this.objective.replaceChildren(el('span', { class: 'tb-label', text: s.targetDown ? 'Objective 2/2' : 'Objective 1/2' }), el('strong', { text: objective }));
    }
    const activity = s.targetDown ? '' : s.activity;
    if (activity !== last.activity) {
      last.activity = activity;
      this.activity.hidden = !activity;
      this.activity.textContent = activity;
    }
    const intel = s.intelTotal ? `INTEL ${s.intel}/${s.intelTotal}` : '';
    if (intel !== last.intel) {
      last.intel = intel;
      this.intelLine.hidden = !intel;
      this.intelLine.textContent = intel;
    }
    if (s.lowClearance !== last.clearance) {
      last.clearance = s.lowClearance;
      this.clearanceTag.hidden = !s.lowClearance;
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
    const canAct = s.status === 'playing' || s.status === 'focus';
    const moves = canAct && s.context ? `${s.status}|${s.counter}|${s.context}|${s.candidateIsTarget}|${s.candidateStunned}|${s.moves.map((m) => m.id).join(',')}` : '';
    if (moves !== last.moves) {
      last.moves = moves;
      this.renderActions(s);
    }
    const focus = Math.round(s.focus * 100);
    if (focus !== last.focus) {
      last.focus = focus;
      this.focusTimer.style.transform = `scaleX(${s.focus})`;
    }
    const phase = s.phase === 'normal' ? '' : `${s.phase === 'alert' ? 'ALERT' : 'CAUTION'} ${formatMissionTime(Math.ceil(s.phaseLeft))}`;
    if (phase !== last.phase) {
      last.phase = phase;
      this.phaseBadge.hidden = !phase;
      this.phaseBadge.textContent = phase;
      this.phaseBadge.dataset.phase = s.phase;
      this.root.dataset.phase = s.phase;
    }
    const radio = s.radio >= 0 ? `RADIO CHECK-IN ${formatMissionTime(Math.ceil(s.radio))}` : '';
    if (radio !== last.radio) {
      last.radio = radio;
      this.radio.hidden = !radio;
      this.radio.textContent = radio;
      this.radio.title = radio ? 'A downed guard will miss the next radio check-in' : '';
    }
    const light = s.light < 0.5 ? 'shadow' : 'lit';
    if (light !== last.light) {
      last.light = light;
      this.lightTag.dataset.level = light;
      this.lightTag.textContent = light === 'shadow' ? 'In shadow' : 'Lit';
    }
    const carry = s.carry ?? '';
    if (carry !== last.carry) {
      last.carry = carry;
      this.carryButton.hidden = !carry;
      this.carryButton.dataset.action = carry;
      this.carryLabel.textContent = carry === 'hide' ? 'HIDE BODY' : carry === 'drop' ? 'DROP' : 'CARRY';
    }
    const canThrow = s.status === 'playing' && s.carry !== 'drop' && s.carry !== 'hide';
    const throwKey = `${s.throwables}|${canThrow}`;
    if (throwKey !== last.throw) {
      last.throw = throwKey;
      this.throwLabel.textContent = `THROW ×${s.throwables}`;
      this.throwButton.disabled = !canThrow || s.throwables <= 0;
      this.throwButton.hidden = !canThrow;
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

  /** Redraw the radar (throttled inside); hidden when the setting is off. */
  updateRadar(src: RadarSource, now: number, enabled: boolean): void {
    this.radar.setEnabled(enabled);
    this.radar.update(src, now);
  }

  private renderActions(s: Readonly<MissionHudState>): void {
    const ctx = (s.status === 'playing' || s.status === 'focus') && s.moves.length ? s.context : null;
    const inFocus = s.status === 'focus' && ctx !== null;
    this.focusButton.hidden = !ctx || inFocus;
    this.focusButton.dataset.context = ctx ?? '';
    this.focusLabel.textContent = ctx === 'front' ? 'DISARM' : 'TAKEDOWN';
    this.prompt.hidden = !ctx || inFocus;
    this.prompt.textContent = ctx ? this.promptText(ctx, s) : '';
    this.focusPanel.hidden = !inFocus;
    this.root.dataset.focus = inFocus ? (s.counter ? 'counter' : 'on') : 'off';
    if (!inFocus) {
      this.focusMoves.replaceChildren();
      return;
    }
    this.focusTitle.textContent = s.counter ? 'Counter · you have been spotted' : `Focus · ${this.promptText(ctx, s)}`;
    const touch = TOUCH();
    this.focusMoves.replaceChildren(
      ...s.moves.map((m, i) =>
        el('button', {
          class: 'tb-focus__move',
          attrs: { type: 'button', 'data-outcome': m.outcome, 'aria-label': `${m.name}: ${ZONE_LABEL[m.zone]}, ${OUTCOME_LABEL[m.outcome]}` },
          on: { pointerdown: (e) => e.stopPropagation(), click: () => this.cb.onMove(i) },
        }, [
          touch ? null : el('kbd', { text: String(i + 1) }),
          el('strong', { text: m.name }),
          el('span', { class: 'tb-focus__tags' }, [el('span', { text: ZONE_LABEL[m.zone] }), el('span', { class: 'tb-focus__outcome', text: OUTCOME_LABEL[m.outcome] })]),
        ]),
      ),
    );
  }

  private promptText(ctx: MoveContext, s: Readonly<MissionHudState>): string {
    if (s.candidateStunned) return 'Disarmed guard — act before it recovers';
    if (ctx === 'front') return 'Armed guard — disarm possible';
    return s.candidateIsTarget ? `Behind the target (${this.targetName()})` : 'Behind a guard';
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
      ? [['Move', 'Left side: drag (push to the edge to run)'], ['Look', 'Right side: drag'], ['Crouch', 'CROUCH button — silent, harder to see'], ['Takedown', 'Close in, tap TAKEDOWN / DISARM, then pick a move while time slows'], ['Bodies', 'CARRY a body to a dashed circle by a bin, then HIDE BODY'], ['Distract', 'THROW a bolt: guards go to check the noise']]
      : [['Move', 'W A S D · Shift to run'], ['Look', 'Mouse (click to capture)'], ['Crouch', 'C — silent, harder to see'], ['Takedown', 'E focus (time slows) · 1–4 pick a move'], ['Bodies', 'F carry / drop · drop in a dashed circle to hide'], ['Distract', 'G throw a bolt along your view'], ['Pause', 'P · Esc closes focus or pauses']];
    if (this.level.intel?.length) controls.push(['Intel', 'Walk up to an amber marker to pick it up (see it in the pause menu)']);
    const k = this.knife;
    const ctxLabel: Record<MoveContext, string> = { rear: 'from behind', front: 'face to face' };
    this.openPanel([
      el('span', { class: 'tb-label', text: this.level.label ?? 'Operation' }),
      el('h2', { class: 'tb-mission__title', text: this.level.name }),
      el('p', { text: this.level.briefing }),
      el('div', { class: 'tb-mission__loadout' }, [
        el('span', { class: 'tb-label', text: `Knife · ${k.type}` }),
        el('strong', { text: k.name }),
        this.gear.item || this.gear.finish
          ? el('small', { class: 'tb-mission__gear', text: [this.gear.item ? `Carried from your collection: ${this.gear.item}` : null, this.gear.finish ? `Finish: ${this.gear.finish}` : null].filter(Boolean).join(' · ') })
          : null,
        el('ul', { class: 'tb-mission__moves' }, k.moves.map((m) => el('li', { attrs: { 'data-outcome': m.outcome } }, [el('span', { text: m.name }), el('small', { text: `${ZONE_LABEL[m.zone]} · ${OUTCOME_LABEL[m.outcome]} · ${ctxLabel[m.context]}` })]))),
      ]),
      this.recordLine(),
      el('dl', { class: 'tb-kv tb-kv--compact' }, controls.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
      el('p', { class: 'tb-muted', text: 'Grey-box prototype: figures and knife models are placeholders. Full detection gives you a short counter window; miss it and the alarm sends everyone hunting. Get caught during the alert and the mission fails. Shadows make you harder to see at range.' }),
      touch ? el('p', { class: 'tb-muted tb-mission__rotate', text: 'Landscape orientation recommended.' }) : null,
      el('div', { class: 'tb-actions' }, [
        el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Deploy', on: { click: () => this.cb.onStart() } }),
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Back', on: { click: () => this.cb.onExit() } }),
      ]),
    ]);
  }

  /** @param intel the level's intel; `found` marks what the player has collected */
  showPause(settings: MissionHudSettings, intel: ReadonlyArray<{ item: IntelDefinition; found: boolean }> = []): void {
    const toggle = (key: 'bloodEffects' | 'visionCones' | 'radar', label: string, hint: string) => {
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
      intel.length ? el('h3', { class: 'tb-label', text: `Intel ${intel.filter((i) => i.found).length}/${intel.length}` }) : null,
      intel.length
        ? el(
            'ul',
            { class: 'tb-mission__intel-list' },
            intel.map(({ item, found }) => el('li', { attrs: { 'data-found': String(found) } }, [el('strong', { text: found ? item.title : 'Not found yet' }), found ? el('small', { text: item.text }) : null])),
          )
        : null,
      el('h3', { class: 'tb-label', text: 'Options' }),
      toggle('bloodEffects', 'Blood effects', 'Stylised particles on eliminations'),
      toggle('visionCones', 'Guard vision cones', 'Show where guards are looking'),
      toggle('radar', 'Radar', 'Nearby guards, walls and exits'),
      rangeField({ label: 'Look sensitivity', min: 0.4, max: 2.5, step: 0.1, value: settings.lookSensitivity, format: (v) => `${v.toFixed(1)}×`, onInput: (v) => this.cb.onSettings({ lookSensitivity: v }) }),
      rangeField({ label: 'Camera motion', min: 0, max: 1, step: 0.05, value: settings.cameraMotion, format: (v) => (v < 0.05 ? 'Off' : `${Math.round(v * 100)}%`), onInput: (v) => this.cb.onSettings({ cameraMotion: v }) }),
      rangeField({ label: 'Sound volume', min: 0, max: 1, step: 0.05, value: settings.soundVolume, format: (v) => (v < 0.05 ? 'Off' : `${Math.round(v * 100)}%`), onInput: (v) => this.cb.onSettings({ soundVolume: v }) }),
      rangeField({ label: 'Ambience', min: 0, max: 1, step: 0.05, value: settings.ambienceVolume, format: (v) => (v < 0.05 ? 'Off' : `${Math.round(v * 100)}%`), onInput: (v) => this.cb.onSettings({ ambienceVolume: v }) }),
    ]);
  }

  showResults(outcome: { completed: boolean; reason: string; rating: MissionRating; stats: MissionStats; summary?: MissionResultSummary }): void {
    const { rating, stats, summary } = outcome;
    const rows: Array<[string, string]> = [
      ['Time', formatMissionTime(stats.time)],
      ['Eliminated', String(stats.eliminated)],
      ['Neutralised', String(stats.neutralized)],
      ['Disarms', String(stats.disarms)],
      ['Counters', String(stats.counters)],
      ['Alarms', String(stats.alarms)],
      ['Bodies hidden', String(stats.bodiesHidden)],
      ['Missed check-ins', String(stats.radioMissed)],
      ['Bolts thrown', String(stats.distractions)],
      ...(this.level.intel?.length ? ([['Intel', `${stats.intel}/${this.level.intel.length}`]] as Array<[string, string]>) : []),
      ['Times spotted', String(stats.spotted)],
      ['Bodies found', String(stats.bodiesFound)],
      ['Noise heard', String(stats.heard)],
      ['Score', String(rating.score)],
    ];
    this.openPanel([
      el('span', { class: 'tb-label', text: outcome.completed ? 'Mission complete' : 'Mission failed' }),
      el('h2', { class: 'tb-mission__title tb-mission__rank', attrs: { 'data-rank': rating.rank }, text: RANK_LABEL[rating.rank].toUpperCase() }),
      outcome.completed ? null : el('p', { text: outcome.reason }),
      el('dl', { class: 'tb-kv tb-kv--compact tb-mission__stats' }, rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { class: 'tb-mono', text: v })])),
      rating.notes.length && outcome.completed ? el('p', { class: 'tb-muted', text: rating.notes.join(' · ') }) : null,
      summary ? this.rewardsBlock(summary, outcome.completed) : null,
      el('div', { class: 'tb-actions' }, [
        el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: outcome.completed ? 'Play again' : 'Retry', on: { click: () => this.cb.onRestart() } }),
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Exit to missions', on: { click: () => this.cb.onExit() } }),
      ]),
    ]);
  }

  /** Saved best result before this deployment (briefing). */
  private recordLine(): HTMLElement | null {
    const r = this.gear.record;
    if (!r || (!r.completions && !r.failures)) return null;
    const parts = [
      r.bestRank ? `Best ${RANK_LABEL[r.bestRank]}` : 'Not completed yet',
      r.completions ? `score ${r.bestScore}` : null,
      r.bestTime !== null ? `fastest ${formatMissionTime(r.bestTime)}` : null,
      this.level.intel?.length ? `intel ${r.intelFound.length}/${this.level.intel.length}` : null,
    ].filter(Boolean);
    return el('p', { class: 'tb-mission__record tb-mono', text: `Record · ${parts.join(' · ')}` });
  }

  private rewardsBlock(summary: MissionResultSummary, completed: boolean): HTMLElement {
    const flags = [
      summary.firstCompletion ? 'First completion' : null,
      !summary.firstCompletion && summary.newBestRank ? 'New best rank' : null,
      !summary.firstCompletion && summary.newBestScore ? 'New best score' : null,
      !summary.firstCompletion && summary.newBestTime ? 'New fastest time' : null,
    ].filter((f): f is string => !!f);
    const lines = summary.granted.map((g) =>
      el('li', {}, [el('span', { text: g.label }), el('small', { class: 'tb-mono', text: [g.xp ? `+${g.xp} XP` : null, g.credits ? `+${g.credits} cr` : null].filter(Boolean).join(' · ') })]),
    );
    return el('section', { class: 'tb-mission__rewards', attrs: { 'aria-label': 'Rewards' } }, [
      el('h3', { class: 'tb-label', text: completed ? `Rewards · +${summary.xp} XP · +${summary.credits} credits` : 'No rewards for a failed run' }),
      flags.length ? el('p', { class: 'tb-mission__flags', text: flags.join(' · ') }) : null,
      lines.length ? el('ul', { class: 'tb-mission__reward-list' }, lines) : null,
      el('p', { class: 'tb-muted', text: 'Result saved. Credits are a fictional game currency — spend them in the Operations armoury.' }),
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
