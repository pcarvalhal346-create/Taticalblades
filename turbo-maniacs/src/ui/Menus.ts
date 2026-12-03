import type { Difficulty } from '../ai/AIDriver';
import { audio } from '../audio/AudioEngine';
import { ROSTER, type CharacterDef } from '../characters/roster';
import { CUPS, PAINTS, type Cup, type Settings, type Store } from '../core/Store';
import type { RaceResultRow } from '../game-modes/RaceSession';
import type { GPStanding } from '../game-modes/GrandPrix';
import { CONTROL_HELP } from '../input/InputManager';
import { STAT_BUDGET } from '../vehicles/KartStats';
import { TrackLayout } from '../tracks/TrackLayout';
import { TRACKS } from '../tracks/trackDefs';
import type { TrackDef } from '../tracks/types';
import { formatTime, ordinal } from '../utils/math';
import { clear, el } from './dom';

// Framework-free menu screens. Each builder returns a root element; buttons
// carry the `nav` class so keyboard/gamepad focus navigation works everywhere.

export function button(label: string, onClick: () => void, cls = '', sub?: string): HTMLButtonElement {
  const b = el('button', { class: `btn nav ${cls}` }, el('span', { class: 'btn-label', text: label }), sub ? el('span', { class: 'btn-sub', text: sub }) : null);
  b.addEventListener('click', () => {
    audio.unlock();
    audio.play('click');
    onClick();
  });
  b.addEventListener('mouseenter', () => audio.play('hover', 0.5));
  b.addEventListener('focus', () => audio.play('hover', 0.3));
  return b;
}

export function screen(title: string, onBack: (() => void) | null, ...body: (Node | null)[]): HTMLElement {
  const head = el('div', { class: 'screen-head' }, onBack ? button('◀ BACK', onBack, 'btn-back') : null, el('h2', { class: 'screen-title', text: title }));
  return el('div', { class: 'screen' }, head, ...body.filter((b): b is Node => b !== null));
}

// ───────────────────────── main menu ─────────────────────────

export interface MainMenuActions {
  play(): void;
  grandPrix(): void;
  quick(): void;
  timeTrial(): void;
  versus(): void;
  garage(): void;
  records(): void;
  settings(): void;
}

export function mainMenu(a: MainMenuActions, coins: number, report: { generated: number; placeholders: number }): HTMLElement {
  const logo = el('div', { class: 'logo' }, el('div', { class: 'logo-top', text: 'TURBO' }), el('div', { class: 'logo-bottom', text: 'MANIACS' }));
  const list = el(
    'div',
    { class: 'menu-list' },
    button('PLAY', a.play, 'btn-primary', 'Jump into a race'),
    button('GRAND PRIX', a.grandPrix, '', '4 races · points · trophies'),
    button('QUICK RACE', a.quick, '', 'Any track, any rules'),
    button('TIME TRIAL', a.timeTrial, '', 'Beat your ghost'),
    button('LOCAL MULTIPLAYER', a.versus, '', '2 players · split screen'),
    button('GARAGE', a.garage, '', 'Paint jobs & unlocks'),
    button('RECORDS', a.records, '', 'Best laps & trophies'),
    button('SETTINGS', a.settings, '', 'Audio · graphics · controls'),
  );
  const foot = el(
    'div',
    { class: 'menu-foot' },
    el('span', { class: 'coins', text: `◎ ${coins}` }),
    el('span', { class: 'asset-note', text: `3D models: ${report.generated} generated with Meshy${report.placeholders ? ` · ${report.placeholders} placeholders` : ''}` }),
  );
  return el('div', { class: 'screen main-menu' }, logo, list, foot);
}

// ───────────────────────── character select ─────────────────────────

export interface CharSelectOptions {
  title: string;
  store: Store;
  initial: string;
  taken: string[];
  onHighlight(def: CharacterDef): void;
  onConfirm(def: CharacterDef): void;
  onBack(): void;
}

function statBars(def: CharacterDef): HTMLElement {
  const rows: [string, number][] = [
    ['SPEED', def.stats.speed],
    ['ACCEL', def.stats.accel],
    ['HANDLING', def.stats.handling],
    ['WEIGHT', def.stats.weight],
    ['TURBO', def.stats.turbo],
    ['DRIFT', def.stats.drift],
  ];
  return el(
    'div',
    { class: 'stats' },
    ...rows.map(([label, v]) => el('div', { class: 'stat' }, el('span', { class: 'stat-label', text: label }), el('span', { class: 'stat-bar' }, el('span', { class: 'stat-fill', style: { width: `${(v / 10) * 100}%` } })), el('span', { class: 'stat-val mono', text: String(v) }))),
    el('div', { class: 'stat-total', text: `Balanced build · ${STAT_BUDGET} points` }),
  );
}

export function characterSelect(o: CharSelectOptions): HTMLElement {
  const info = el('div', { class: 'char-info' });
  let current = ROSTER.find((r) => r.id === o.initial) ?? ROSTER[0]!;
  const cards: HTMLButtonElement[] = [];
  const show = (def: CharacterDef) => {
    current = def;
    clear(info);
    const unlocked = o.store.isUnlocked(def.id, def.unlock);
    info.append(
      el('div', { class: 'char-name', text: def.name, style: { color: def.colors.primary } }),
      el('div', { class: 'char-tag', text: def.tagline }),
      el('div', { class: 'char-spec', text: `★ ${def.specialty} · ${def.kartName}` }),
      el('p', { class: 'char-bio', text: def.bio }),
      statBars(def),
    );
    if (!unlocked) info.append(el('div', { class: 'locked-note', text: `LOCKED — ${def.unlock.kind === 'cup' ? def.unlock.label : ''}` }));
    for (const c of cards) c.classList.toggle('selected', c.dataset.id === def.id);
    o.onHighlight(def);
  };
  const grid = el('div', { class: 'char-grid' });
  for (const def of ROSTER) {
    const unlocked = o.store.isUnlocked(def.id, def.unlock);
    const taken = o.taken.includes(def.id);
    const card = el(
      'button',
      { class: `char-card nav ${unlocked ? '' : 'locked'} ${taken ? 'taken' : ''}`, dataset: { id: def.id }, style: { '--c': def.colors.primary, '--c2': def.colors.accent } },
      el('span', { class: 'cc-swatch' }),
      el('span', { class: 'cc-name', text: unlocked ? def.name : '???' }),
      el('span', { class: 'cc-spec', text: unlocked ? def.specialty : 'LOCKED' }),
    );
    card.addEventListener('focus', () => show(def));
    // hover moves focus too, so the hovered card and the keyboard/gamepad focus never disagree
    card.addEventListener('mouseenter', () => card.focus({ preventScroll: true }));
    card.addEventListener('click', () => {
      audio.unlock();
      if (!unlocked || taken) {
        audio.play('back');
        card.classList.remove('shake');
        void card.offsetWidth;
        card.classList.add('shake');
        return;
      }
      audio.play('select');
      const v = def.voice;
      audio.voice(v.pitch, v.formant, v.speed, 'happy');
      o.onConfirm(def);
    });
    cards.push(card);
    grid.append(card);
  }
  const root = screen(o.title, o.onBack, el('div', { class: 'char-layout' }, el('div', { class: 'char-left' }, grid, info), el('div', { class: 'char-hint', text: 'Drag the stage to rotate · Enter / A to select' })));
  queueMicrotask(() => {
    show(current);
    cards.find((c) => c.dataset.id === current.id)?.focus();
  });
  return root;
}

// ───────────────────────── track select ─────────────────────────

const mapCache = new Map<string, string>();

export function trackPreview(def: TrackDef, size = 120): HTMLElement {
  let url = mapCache.get(def.id);
  if (!url) {
    const layout = new TrackLayout(def);
    const p = layout.path;
    const b = p.bounds(20);
    const sc = size / Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    const c = document.createElement('canvas');
    c.width = c.height = size * 2;
    const g = c.getContext('2d')!;
    g.scale(2, 2);
    const ox = (size - (b.maxX - b.minX) * sc) / 2;
    const oz = (size - (b.maxZ - b.minZ) * sc) / 2;
    const draw = (path: typeof p, closed: boolean, w: number, col: string) => {
      g.beginPath();
      for (let i = 0; i < path.count; i++) {
        const x = ox + (path.px[i]! - b.minX) * sc;
        const z = oz + (path.pz[i]! - b.minZ) * sc;
        if (i === 0) g.moveTo(x, z);
        else g.lineTo(x, z);
      }
      if (closed) g.closePath();
      g.lineWidth = w;
      g.strokeStyle = col;
      g.lineJoin = 'round';
      g.stroke();
    };
    draw(p, true, 7, 'rgba(0,0,0,0.5)');
    draw(p, true, 4, '#ffffff');
    for (const s of layout.shortcuts) draw(s.path, false, 2, '#ffd24a');
    g.fillStyle = '#ff3b3b';
    g.beginPath();
    g.arc(ox + (p.px[0]! - b.minX) * sc, oz + (p.pz[0]! - b.minZ) * sc, 3.5, 0, Math.PI * 2);
    g.fill();
    url = c.toDataURL();
    mapCache.set(def.id, url);
  }
  return el('img', { class: 'track-map', attrs: { src: url, alt: `${def.name} layout`, width: String(size), height: String(size) } });
}

export interface TrackSelectOptions {
  title: string;
  store: Store;
  showDifficulty: boolean;
  showLaps: boolean;
  showAiToggle: boolean;
  difficulty: Difficulty;
  laps: number;
  ai: boolean;
  onStart(trackId: string, laps: number, difficulty: Difficulty, ai: boolean): void;
  onBack(): void;
}

function segmented<T extends string | number>(label: string, values: T[], names: string[], value: T, onChange: (v: T) => void): HTMLElement {
  const row = el('div', { class: 'seg' }, el('span', { class: 'seg-label', text: label }));
  const btns: HTMLButtonElement[] = [];
  values.forEach((v, i) => {
    const b = el('button', { class: `seg-btn nav ${v === value ? 'on' : ''}`, text: names[i]! });
    b.addEventListener('click', () => {
      audio.play('click');
      for (const x of btns) x.classList.remove('on');
      b.classList.add('on');
      onChange(v);
    });
    btns.push(b);
    row.append(b);
  });
  return row;
}

export function trackSelect(o: TrackSelectOptions): HTMLElement {
  let laps = o.laps;
  let diff = o.difficulty;
  let ai = o.ai;
  const sorted = [...TRACKS].sort((a, b) => a.order - b.order);
  const cards = sorted.map((def) => {
    const rec = o.store.progress.records[def.id];
    const card = el(
      'button',
      { class: `track-card nav theme-${def.theme}` },
      trackPreview(def),
      el('div', { class: 'tc-body' }, el('div', { class: 'tc-name', text: def.name }), el('div', { class: 'tc-sub', text: def.subtitle }), el('div', { class: 'tc-desc', text: def.description }), el('div', { class: 'tc-rec mono', text: rec && Number.isFinite(rec.bestLap) ? `BEST LAP ${formatTime(rec.bestLap)}` : 'NO RECORD YET' })),
    );
    card.addEventListener('click', () => {
      audio.unlock();
      audio.play('select');
      o.onStart(def.id, laps, diff, ai);
    });
    return card;
  });
  const opts = el(
    'div',
    { class: 'race-opts' },
    o.showLaps ? segmented('LAPS', [1, 2, 3, 5], ['1', '2', '3', '5'], laps, (v) => (laps = v)) : null,
    o.showDifficulty ? segmented('AI', ['easy', 'normal', 'hard'] as Difficulty[], ['EASY', 'NORMAL', 'HARD'], diff, (v) => (diff = v)) : null,
    o.showAiToggle ? segmented('RIVALS', ['on', 'off'], ['6 AI KARTS', 'JUST US'], ai ? 'on' : 'off', (v) => (ai = v === 'on')) : null,
  );
  return screen(o.title, o.onBack, opts, el('div', { class: 'track-grid' }, ...cards));
}

// ───────────────────────── cup select ─────────────────────────

export function cupSelect(store: Store, difficulty: Difficulty, onStart: (cup: Cup, d: Difficulty) => void, onBack: () => void): HTMLElement {
  let diff = difficulty;
  const cards = CUPS.map((cup) => {
    const best = store.bestTrophy(cup.id);
    const unlocks = ROSTER.filter((r) => r.unlock.kind === 'cup' && r.unlock.cup === cup.id);
    const card = el(
      'button',
      { class: 'cup-card nav' },
      el('div', { class: `cup-trophy ${best ?? 'none'}`, text: '🏆' }),
      el('div', { class: 'cup-name', text: cup.name }),
      el('div', { class: 'cup-tracks' }, ...cup.tracks.map((t, i) => el('div', { class: 'cup-track', text: `${i + 1}. ${TRACKS.find((x) => x.id === t)?.name ?? t}` }))),
      unlocks.length ? el('div', { class: 'cup-unlock', text: `Podium unlocks: ${unlocks.map((u) => u.name).join(', ')}` }) : null,
      el('div', { class: 'cup-best', text: best ? `Best: ${best.toUpperCase()}` : 'No trophy yet' }),
    );
    card.addEventListener('click', () => {
      audio.play('select');
      onStart(cup, diff);
    });
    return card;
  });
  return screen('GRAND PRIX', onBack, el('div', { class: 'race-opts' }, segmented('CLASS', ['easy', 'normal', 'hard'] as Difficulty[], ['EASY', 'NORMAL', 'HARD'], diff, (v) => (diff = v))), el('div', { class: 'cup-grid' }, ...cards));
}

// ───────────────────────── loading ─────────────────────────

export function loadingScreen(title: string, tip: string): { root: HTMLElement; progress(p: number, label?: string): void } {
  const fill = el('div', { class: 'load-fill' });
  const label = el('div', { class: 'load-label', text: 'Loading…' });
  const root = el('div', { class: 'screen loading' }, el('div', { class: 'load-title', text: title }), el('div', { class: 'load-bar' }, fill), label, el('div', { class: 'load-tip', text: tip }));
  return {
    root,
    progress(p, l) {
      fill.style.width = `${Math.round(Math.min(1, Math.max(0, p)) * 100)}%`;
      if (l) label.textContent = l;
    },
  };
}

export const TIPS = [
  'Hold DRIFT through a corner: blue → orange → purple sparks. Release for a mini-turbo!',
  'Nitro capsules fill your nitro bar. Hold SHIFT (or X) to burn it on a straight.',
  'Press throttle just before GO for a rocket start. Too early floods the engine!',
  'Hit DRIFT off a ramp to perform a trick and land with a boost.',
  'Shortcuts are risky: some need a full-speed jump over the gap.',
  'The Energy Shield blocks one hit — rockets, bombs and traps.',
  'Ghost Mode lets you pass through karts, traps and moving obstacles.',
  'Off-road slows you down unless you are boosting.',
];

// ───────────────────────── pause ─────────────────────────

export function pauseMenu(onResume: () => void, onRestart: (() => void) | null, onQuit: () => void, help: 'solo' | 'split'): HTMLElement {
  const rows = help === 'solo' ? CONTROL_HELP.solo : [...CONTROL_HELP.p1.map(([k, v]) => [`P1 ${k}`, v]), ...CONTROL_HELP.p2.map(([k, v]) => [`P2 ${k}`, v])];
  return el(
    'div',
    { class: 'overlay pause' },
    el(
      'div',
      { class: 'panel' },
      el('h2', { class: 'screen-title', text: 'PAUSED' }),
      el('div', { class: 'menu-list' }, button('RESUME', onResume, 'btn-primary'), onRestart ? button('RESTART RACE', onRestart) : null, button('QUIT TO MENU', onQuit)),
      el('div', { class: 'controls-help' }, ...rows.map(([k, v]) => el('div', { class: 'ch-row' }, el('span', { class: 'kbd', text: k! }), el('span', { text: v! })))),
      el('div', { class: 'controls-help pad' }, ...CONTROL_HELP.pad.map(([k, v]) => el('div', { class: 'ch-row' }, el('span', { class: 'kbd', text: k! }), el('span', { text: v! })))),
    ),
  );
}

// ───────────────────────── results ─────────────────────────

export interface ResultsOptions {
  title: string;
  rows: RaceResultRow[];
  points?: Map<string, number>;
  coins: number[];
  records: string[];
  buttons: { label: string; action: () => void; primary?: boolean }[];
}

export function resultsScreen(o: ResultsOptions): HTMLElement {
  const table = el(
    'div',
    { class: 'results-table' },
    el('div', { class: 'rt-row rt-head' }, el('span', { text: 'POS' }), el('span', { text: 'RACER' }), el('span', { text: 'TIME' }), el('span', { text: 'BEST LAP' }), o.points ? el('span', { text: 'PTS' }) : null),
    ...o.rows.map((r, i) => {
      const def = ROSTER.find((x) => x.id === r.characterId);
      return el(
        'div',
        { class: `rt-row ${r.human >= 0 ? 'me' : ''}`, style: { animationDelay: `${i * 0.07}s` } },
        el('span', { class: `rt-pos pos-${Math.min(4, r.position)}`, text: ordinal(r.position) }),
        el('span', { class: 'rt-name' }, el('span', { class: 'st-dot', style: { background: def?.colors.primary ?? '#fff' } }), `${r.name}${r.human >= 0 ? ` (P${r.human + 1})` : ''}`),
        el('span', { class: 'mono', text: `${r.estimated ? '~' : ''}${formatTime(r.time)}` }),
        el('span', { class: 'mono', text: r.bestLap > 0 ? formatTime(r.bestLap) : '—' }),
        o.points ? el('span', { class: 'mono pts', text: `+${o.points.get(r.characterId) ?? 0}` }) : null,
      );
    }),
  );
  const extras = el(
    'div',
    { class: 'results-extras' },
    ...o.coins.map((c, i) => el('div', { class: 'coins-earned', text: `${o.coins.length > 1 ? `P${i + 1} ` : ''}+${c} ◎ coins` })),
    ...o.records.map((t) => el('div', { class: 'record-badge', text: t })),
    o.rows.some((r) => r.estimated) ? el('div', { class: 'note', text: '~ estimated: racer had not finished when the race ended' }) : null,
  );
  const btns = el('div', { class: 'menu-list row' }, ...o.buttons.map((b) => button(b.label, b.action, b.primary ? 'btn-primary' : '')));
  return el('div', { class: 'screen results' }, el('h2', { class: 'screen-title big', text: o.title }), table, extras, btns);
}

export function gpStandingsScreen(cupName: string, race: number, total: number, standings: GPStanding[], final: boolean, trophyLine: string | null, unlocked: string[], buttons: { label: string; action: () => void; primary?: boolean }[]): HTMLElement {
  const rows = standings.map((s, i) => {
    const def = ROSTER.find((r) => r.id === s.characterId)!;
    return el(
      'div',
      { class: `rt-row ${s.human >= 0 ? 'me' : ''}`, style: { animationDelay: `${i * 0.06}s` } },
      el('span', { class: `rt-pos pos-${Math.min(4, i + 1)}`, text: ordinal(i + 1) }),
      el('span', { class: 'rt-name' }, el('span', { class: 'st-dot', style: { background: def.colors.primary } }), `${def.name}${s.human >= 0 ? ` (P${s.human + 1})` : ''}`),
      el('span', { class: 'mono pts', text: `${s.points} PTS` }),
    );
  });
  return el(
    'div',
    { class: 'screen results' },
    el('h2', { class: 'screen-title big', text: final ? `${cupName} — FINAL` : `${cupName} — RACE ${race}/${total}` }),
    trophyLine ? el('div', { class: 'trophy-line', text: trophyLine }) : null,
    ...unlocked.map((u) => el('div', { class: 'unlock-badge', text: `NEW RACER UNLOCKED: ${u}` })),
    el('div', { class: 'results-table gp' }, ...rows),
    el('div', { class: 'menu-list row' }, ...buttons.map((b) => button(b.label, b.action, b.primary ? 'btn-primary' : ''))),
  );
}

// ───────────────────────── garage ─────────────────────────

export function garageScreen(store: Store, initial: string, onPreview: (def: CharacterDef, tint: string | null) => void, onBack: () => void): HTMLElement {
  const available = ROSTER.filter((r) => store.isUnlocked(r.id, r.unlock));
  let idx = Math.max(0, available.findIndex((r) => r.id === initial));
  const body = el('div', { class: 'garage' });
  const render = () => {
    clear(body);
    const def = available[idx]!;
    const current = store.paintFor(def.id);
    onPreview(def, current.tint);
    const coins = el('div', { class: 'coins big', text: `◎ ${store.progress.coins}` });
    const nav = el(
      'div',
      { class: 'garage-nav' },
      button('◀', () => { idx = (idx - 1 + available.length) % available.length; render(); }, 'btn-small'),
      el('div', { class: 'garage-name', text: `${def.name} · ${def.kartName}`, style: { color: def.colors.primary } }),
      button('▶', () => { idx = (idx + 1) % available.length; render(); }, 'btn-small'),
    );
    const paints = el('div', { class: 'paint-grid' });
    for (const p of PAINTS) {
      const owned = store.progress.ownedPaints.includes(p.id);
      const active = current.id === p.id;
      const label = active ? 'EQUIPPED' : owned ? 'EQUIP' : p.price > 0 ? `BUY ◎${p.price}` : 'HARD GP GOLD';
      const b = el(
        'button',
        { class: `paint nav ${active ? 'on' : ''} ${owned ? '' : 'locked'}` },
        el('span', { class: 'paint-swatch', style: { background: p.tint ?? 'linear-gradient(135deg,#e8262b,#2f7bff,#ffd24a)' } }),
        el('span', { class: 'paint-name', text: p.name }),
        el('span', { class: 'paint-act', text: label }),
      );
      b.addEventListener('mouseenter', () => onPreview(def, p.tint));
      b.addEventListener('focus', () => onPreview(def, p.tint));
      b.addEventListener('mouseleave', () => onPreview(def, store.paintFor(def.id).tint));
      b.addEventListener('click', () => {
        if (owned) {
          store.setPaint(def.id, p.id);
          audio.play('select');
        } else if (store.buyPaint(p.id)) {
          store.setPaint(def.id, p.id);
          audio.play('capsule');
        } else {
          audio.play('back');
          return;
        }
        render();
      });
      paints.append(b);
    }
    const locked = ROSTER.filter((r) => !store.isUnlocked(r.id, r.unlock));
    body.append(coins, nav, paints, el('div', { class: 'garage-note', text: 'Earn coins by racing. Paint jobs are cosmetic and apply to the selected racer.' }));
    if (locked.length) body.append(el('div', { class: 'garage-locked' }, el('div', { class: 'seg-label', text: 'LOCKED RACERS' }), ...locked.map((l) => el('div', { text: `${l.name} — ${l.unlock.kind === 'cup' ? l.unlock.label : ''}` }))));
  };
  render();
  return screen('GARAGE', onBack, body);
}

// ───────────────────────── records ─────────────────────────

export function recordsScreen(store: Store, ghosts: Record<string, number | null>, onReset: () => void, onBack: () => void): HTMLElement {
  const p = store.progress;
  const rows = [...TRACKS].sort((a, b) => a.order - b.order).map((t) => {
    const r = p.records[t.id];
    const ch = ROSTER.find((x) => x.id === r?.character);
    const g = ghosts[t.id];
    return el(
      'div',
      { class: 'rt-row' },
      el('span', { class: 'rt-name', text: t.name }),
      el('span', { class: 'mono', text: r && Number.isFinite(r.bestLap) ? formatTime(r.bestLap) : '—' }),
      el('span', { class: 'mono', text: r && Number.isFinite(r.bestRace) ? formatTime(r.bestRace) : '—' }),
      el('span', { text: ch?.name ?? '—' }),
      el('span', { class: 'mono', text: g ? formatTime(g) : '—' }),
    );
  });
  const trophies = CUPS.flatMap((c) =>
    (['easy', 'normal', 'hard'] as const).map((d) => {
      const t = p.trophies[`${c.id}:${d}`];
      return el('div', { class: `trophy-cell ${t ?? 'none'}` }, el('span', { class: 'tc-cup', text: `${c.name} · ${d.toUpperCase()}` }), el('span', { class: 'tc-t', text: t ? t.toUpperCase() : '—' }));
    }),
  );
  let armed = false;
  const reset = button('RESET PROGRESS', () => {
    if (!armed) {
      armed = true;
      reset.querySelector('.btn-label')!.textContent = 'CLICK AGAIN TO CONFIRM';
      return;
    }
    onReset();
  }, 'btn-danger');
  return screen(
    'RECORDS',
    onBack,
    el('div', { class: 'records-stats', text: `Races: ${p.races} · Wins: ${p.wins} · Coins: ${p.coins}` }),
    el('div', { class: 'results-table records' }, el('div', { class: 'rt-row rt-head' }, el('span', { text: 'TRACK' }), el('span', { text: 'BEST LAP' }), el('span', { text: 'BEST RACE' }), el('span', { text: 'BY' }), el('span', { text: 'GHOST' })), ...rows),
    el('h3', { class: 'sub-title', text: 'TROPHIES' }),
    el('div', { class: 'trophy-grid' }, ...trophies),
    el('div', { class: 'menu-list row' }, reset),
  );
}

// ───────────────────────── settings ─────────────────────────

export function settingsScreen(s: Settings, onChange: (patch: Partial<Settings>) => void, onBack: () => void): HTMLElement {
  const slider = (label: string, key: 'master' | 'music' | 'sfx') => {
    const input = el('input', { class: 'nav', attrs: { type: 'range', min: '0', max: '1', step: '0.05', value: String(s[key]) } });
    const val = el('span', { class: 'mono', text: `${Math.round(s[key] * 100)}%` });
    input.addEventListener('input', () => {
      const v = Number(input.value);
      val.textContent = `${Math.round(v * 100)}%`;
      onChange({ [key]: v });
    });
    input.addEventListener('change', () => audio.play('click'));
    return el('label', { class: 'set-row' }, el('span', { class: 'seg-label', text: label }), input, val);
  };
  const toggle = (label: string, key: 'motionBlur' | 'cameraShake' | 'dynamicResolution' | 'autoAccelerate' | 'showFps') =>
    segmented(label, ['on', 'off'], ['ON', 'OFF'], s[key] ? 'on' : 'off', (v) => onChange({ [key]: v === 'on' }));
  return screen(
    'SETTINGS',
    onBack,
    el(
      'div',
      { class: 'settings' },
      el('h3', { class: 'sub-title', text: 'AUDIO' }),
      slider('MASTER', 'master'),
      slider('MUSIC', 'music'),
      slider('EFFECTS', 'sfx'),
      el('h3', { class: 'sub-title', text: 'GRAPHICS' }),
      segmented('QUALITY', ['auto', 'low', 'medium', 'high'], ['AUTO', 'LOW', 'MEDIUM', 'HIGH'], s.quality, (v) => onChange({ quality: v })),
      toggle('MOTION BLUR', 'motionBlur'),
      toggle('DYNAMIC RES', 'dynamicResolution'),
      toggle('FPS COUNTER', 'showFps'),
      el('h3', { class: 'sub-title', text: 'GAMEPLAY' }),
      segmented('CAMERA', ['near', 'far'], ['NEAR', 'FAR'], s.camera, (v) => onChange({ camera: v })),
      toggle('CAMERA SHAKE', 'cameraShake'),
      segmented('DEFAULT AI', ['easy', 'normal', 'hard'], ['EASY', 'NORMAL', 'HARD'], s.difficulty, (v) => onChange({ difficulty: v })),
      segmented('TOUCH PAD', ['auto', 'on', 'off'], ['AUTO', 'ON', 'OFF'], s.touchControls, (v) => onChange({ touchControls: v })),
      toggle('AUTO-GAS (TOUCH)', 'autoAccelerate'),
      el('h3', { class: 'sub-title', text: 'CONTROLS' }),
      el('div', { class: 'controls-help' }, ...CONTROL_HELP.solo.map(([k, v]) => el('div', { class: 'ch-row' }, el('span', { class: 'kbd', text: k! }), el('span', { text: v! })))),
      el('div', { class: 'controls-help pad' }, ...CONTROL_HELP.pad.map(([k, v]) => el('div', { class: 'ch-row' }, el('span', { class: 'kbd', text: k! }), el('span', { text: v! })))),
    ),
  );
}
