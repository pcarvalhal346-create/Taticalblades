import type { HudFrame, MinimapDot, RaceView } from '../game-modes/RaceSession';
import type { TrackLayout } from '../tracks/TrackLayout';
import { formatTime, ordinal } from '../utils/math';
import { ITEMS, ITEM_IDS, type ItemId } from '../weapons/itemTable';
import { clear, el } from './dom';
import type { InputManager } from '../input/InputManager';

const DRIFT_COLORS = ['#9aa0b5', '#4aa8ff', '#ff9a2a', '#c64aff'];

interface PlayerHud {
  root: HTMLElement;
  pos: HTMLElement;
  posSuffix: HTMLElement;
  lap: HTMLElement;
  time: HTMLElement;
  lapTime: HTMLElement;
  best: HTMLElement;
  itemBox: HTMLElement;
  itemIcon: HTMLElement;
  itemName: HTMLElement;
  itemCount: HTMLElement;
  speed: HTMLElement;
  speedArc: HTMLElement;
  nitroFill: HTMLElement;
  nitroBar: HTMLElement;
  drift: HTMLElement;
  driftPips: HTMLElement[];
  msg: HTMLElement;
  wrong: HTMLElement;
  status: HTMLElement;
  last: Partial<Record<string, string | number | boolean | null>>;
  msgTimer: number;
}

/** In-race HUD (one panel per player) + minimap + countdown + touch controls. */
export class Hud implements RaceView {
  readonly root: HTMLElement;
  private readonly players: PlayerHud[] = [];
  private readonly countdownEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly standingsEl: HTMLElement;
  private readonly mapCanvas: HTMLCanvasElement;
  private readonly mapCtx: CanvasRenderingContext2D;
  private mapBase: HTMLCanvasElement | null = null;
  private mapXf = { minX: 0, minZ: 0, scale: 1, w: 180, h: 180 };
  private touchEl: HTMLElement | null = null;
  private rollFace = 0;
  private standingsKey = '';
  private readonly fpsEl: HTMLElement;

  constructor(parent: HTMLElement, layout: TrackLayout, playerCount: number, private readonly input: InputManager, touch: boolean, onPause: () => void) {
    this.root = el('div', { class: `hud ${playerCount > 1 ? 'hud-split' : ''}` });
    for (let i = 0; i < playerCount; i++) this.players.push(this.buildPlayer(i, playerCount));
    this.countdownEl = el('div', { class: 'hud-countdown' });
    this.bannerEl = el('div', { class: 'hud-banner hidden' });
    this.standingsEl = el('div', { class: 'hud-standings' });
    this.mapCanvas = el('canvas', { class: 'hud-map' });
    this.mapCtx = this.mapCanvas.getContext('2d')!;
    this.fpsEl = el('div', { class: 'hud-fps hidden' });
    const pause = el('button', { class: 'hud-pause', text: 'II', attrs: { 'aria-label': 'Pause' }, on: { click: () => onPause() } });
    this.root.append(this.countdownEl, this.bannerEl, this.mapCanvas, this.fpsEl, pause);
    if (playerCount === 1) this.root.append(this.standingsEl);
    this.buildMap(layout);
    if (touch && playerCount === 1) this.buildTouch();
    parent.append(this.root);
  }

  setFps(fps: number | null): void {
    this.fpsEl.classList.toggle('hidden', fps === null);
    if (fps !== null) this.fpsEl.textContent = `${fps.toFixed(0)} FPS`;
  }

  private buildPlayer(i: number, count: number): PlayerHud {
    const pos = el('span', { class: 'pos-num', text: '8' });
    const posSuffix = el('span', { class: 'pos-suffix', text: 'th' });
    const lap = el('div', { class: 'hud-lap', text: 'LAP 1/3' });
    const time = el('div', { class: 'hud-time mono', text: '0:00.000' });
    const lapTime = el('div', { class: 'hud-laptime mono', text: '' });
    const best = el('div', { class: 'hud-best mono', text: '' });
    const itemIcon = el('div', { class: 'item-icon' });
    const itemName = el('div', { class: 'item-name' });
    const itemCount = el('div', { class: 'item-count' });
    const itemBox = el('div', { class: 'hud-item empty' }, itemIcon, itemName, itemCount);
    const speed = el('div', { class: 'speed-num mono', text: '0' });
    const speedArc = el('div', { class: 'speed-arc' });
    const nitroFill = el('div', { class: 'nitro-fill' });
    const nitroBar = el('div', { class: 'nitro-bar' }, el('span', { class: 'nitro-label', text: 'NITRO' }), nitroFill);
    const driftPips = [0, 1, 2].map(() => el('span', { class: 'pip' }));
    const drift = el('div', { class: 'hud-drift' }, el('span', { class: 'drift-label', text: 'DRIFT' }), ...driftPips);
    const msg = el('div', { class: 'hud-msg' });
    const wrong = el('div', { class: 'hud-wrong hidden', text: 'WRONG WAY!' });
    const status = el('div', { class: 'hud-status' });
    const root = el(
      'div',
      { class: `hud-player p${i}`, style: count > 1 ? { top: i === 0 ? '0' : '50%', height: '50%' } : {} },
      el('div', { class: 'hud-tl' }, el('div', { class: 'hud-pos' }, pos, posSuffix), lap),
      el('div', { class: 'hud-tr' }, time, lapTime, best),
      itemBox,
      el('div', { class: 'hud-br' }, drift, el('div', { class: 'speedo' }, speedArc, speed, el('span', { class: 'speed-unit', text: 'KM/H' })), nitroBar),
      msg,
      wrong,
      status,
    );
    this.root.append(root);
    return { root, pos, posSuffix, lap, time, lapTime, best, itemBox, itemIcon, itemName, itemCount, speed, speedArc, nitroFill, nitroBar, drift, driftPips, msg, wrong, status, last: {}, msgTimer: 0 };
  }

  private buildMap(layout: TrackLayout): void {
    const path = layout.path;
    const b = path.bounds(30);
    const size = 190;
    const scale = size / Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    const w = Math.ceil((b.maxX - b.minX) * scale);
    const h = Math.ceil((b.maxZ - b.minZ) * scale);
    this.mapXf = { minX: b.minX, minZ: b.minZ, scale, w, h };
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.mapCanvas.width = w * dpr;
    this.mapCanvas.height = h * dpr;
    this.mapCanvas.style.width = `${w}px`;
    this.mapCanvas.style.height = `${h}px`;
    const base = document.createElement('canvas');
    base.width = w * dpr;
    base.height = h * dpr;
    const g = base.getContext('2d')!;
    g.scale(dpr, dpr);
    const X = (x: number) => (x - b.minX) * scale;
    const Z = (z: number) => (z - b.minZ) * scale;
    const stroke = (p: typeof path, width: number, color: string, closed: boolean) => {
      g.beginPath();
      for (let i = 0; i < p.count; i++) {
        const x = X(p.px[i]!);
        const z = Z(p.pz[i]!);
        if (i === 0) g.moveTo(x, z);
        else g.lineTo(x, z);
      }
      if (closed) g.closePath();
      g.lineWidth = width;
      g.strokeStyle = color;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.stroke();
    };
    stroke(path, 9, 'rgba(0,0,0,0.55)', true);
    stroke(path, 5, 'rgba(255,255,255,0.92)', true);
    for (const sc of layout.shortcuts) {
      g.setLineDash([3, 3]);
      stroke(sc.path, 3, 'rgba(255,220,90,0.9)', false);
      g.setLineDash([]);
    }
    // start line
    g.fillStyle = '#ff3b3b';
    g.beginPath();
    g.arc(X(path.px[0]!), Z(path.pz[0]!), 4, 0, Math.PI * 2);
    g.fill();
    this.mapBase = base;
  }

  private buildTouch(): void {
    const t = this.input.touch;
    const btn = (cls: string, label: string, key: keyof typeof t) => {
      const b = el('div', { class: `tbtn ${cls}`, text: label });
      const set = (on: boolean) => {
        (t as unknown as Record<string, boolean>)[key] = on;
        b.classList.toggle('on', on);
      };
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        set(true);
      });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(ev, () => set(false));
      return b;
    };
    this.touchEl = el(
      'div',
      { class: 'touch' },
      el('div', { class: 'touch-left' }, btn('t-left', '◀', 'left'), btn('t-right', '▶', 'right')),
      el('div', { class: 'touch-right' }, btn('t-item', 'ITEM', 'item'), btn('t-nitro', 'NITRO', 'nitro'), btn('t-drift', 'DRIFT', 'drift'), btn('t-brake', 'BRAKE', 'brake'), btn('t-gas', 'GAS', 'throttle')),
    );
    this.root.append(this.touchEl);
  }

  // ───────────────────────── RaceView ─────────────────────────

  frame(player: number, f: HudFrame): void {
    const p = this.players[player];
    if (!p) return;
    const L = p.last;
    const set = (key: string, v: string | number | boolean | null, apply: () => void) => {
      if (L[key] !== v) {
        L[key] = v;
        apply();
      }
    };
    set('pos', f.position, () => {
      p.pos.textContent = String(f.position);
      p.posSuffix.textContent = ordinal(f.position).replace(String(f.position), '');
      p.pos.parentElement!.className = `hud-pos pos-${Math.min(f.position, 4)}`;
      p.pos.parentElement!.classList.remove('bump');
      void p.pos.parentElement!.offsetWidth;
      p.pos.parentElement!.classList.add('bump');
    });
    set('lap', `${f.lap}/${f.laps}`, () => (p.lap.textContent = `LAP ${f.lap}/${f.laps}`));
    const t = formatTime(f.raceTime);
    set('time', t, () => (p.time.textContent = t));
    const lt = f.lapTime > 0 ? `LAP ${formatTime(f.lapTime)}` : '';
    set('lapTime', lt, () => (p.lapTime.textContent = lt));
    const bl = f.bestLap ? `BEST ${formatTime(f.bestLap)}` : '';
    set('best', bl, () => (p.best.textContent = bl));
    const kmh = Math.round(f.speedKmh);
    set('speed', kmh, () => {
      p.speed.textContent = String(kmh);
      p.speedArc.style.setProperty('--v', String(Math.min(1, kmh / 160)));
    });
    const nitro = Math.round(f.nitro * 100);
    set('nitro', nitro, () => (p.nitroFill.style.width = `${nitro}%`));
    set('nitroActive', f.nitroActive, () => p.nitroBar.classList.toggle('active', f.nitroActive));
    set('nitroReady', f.nitro > 0.25, () => p.nitroBar.classList.toggle('ready', f.nitro > 0.25));
    set('boost', f.boosting, () => p.root.classList.toggle('boosting', f.boosting));
    // drift indicator
    const dl = f.drifting ? f.driftLevel : -1;
    set('drift', dl, () => {
      p.drift.classList.toggle('on', f.drifting);
      p.driftPips.forEach((pip, i) => {
        pip.style.background = f.drifting && f.driftLevel > i ? DRIFT_COLORS[i + 1]! : '';
        pip.classList.toggle('lit', f.drifting && f.driftLevel > i);
      });
      p.drift.style.setProperty('--c', DRIFT_COLORS[Math.max(0, f.driftLevel)]!);
    });
    // item
    if (f.rolling) {
      this.rollFace = (this.rollFace + 1) % (ITEM_IDS.length * 3);
      const id = ITEM_IDS[Math.floor(this.rollFace / 3)]!;
      this.showItem(p, id, true, 0);
      L.item = '__roll';
    } else {
      set('item', `${f.item ?? ''}:${f.itemCount}`, () => this.showItem(p, f.item, false, f.itemCount));
    }
    set('wrong', f.wrongWay, () => p.wrong.classList.toggle('hidden', !f.wrongWay));
    const status = f.respawning ? 'RESPAWNING' : f.shield ? 'SHIELD' : f.ghost ? 'GHOST' : '';
    set('status', status, () => {
      p.status.textContent = status;
      p.status.className = `hud-status ${status.toLowerCase()}`;
    });
    // fade messages
    if (p.msgTimer > 0) {
      p.msgTimer -= 1 / 60;
      if (p.msgTimer <= 0) p.msg.classList.remove('show');
    }
  }

  private showItem(p: PlayerHud, id: ItemId | null, rolling: boolean, count: number): void {
    p.itemBox.classList.toggle('empty', !id);
    p.itemBox.classList.toggle('rolling', rolling);
    if (!id) {
      p.itemIcon.textContent = '';
      p.itemName.textContent = '';
      p.itemCount.textContent = '';
      return;
    }
    const info = ITEMS[id];
    p.itemIcon.textContent = info.icon;
    p.itemIcon.style.setProperty('--c', info.color);
    p.itemName.textContent = rolling ? '' : info.name;
    p.itemCount.textContent = count > 1 ? `×${count}` : '';
  }

  message(player: number, text: string, kind: 'info' | 'big' | 'warn' | 'good'): void {
    const p = this.players[player];
    if (!p) return;
    p.msg.textContent = text;
    p.msg.className = `hud-msg ${kind}`;
    void p.msg.offsetWidth;
    p.msg.classList.add('show');
    p.msgTimer = kind === 'big' ? 2 : 1.4;
  }

  countdown(value: string | null): void {
    clear(this.countdownEl);
    if (!value) return;
    const s = el('span', { class: `cd ${value === 'GO!' ? 'go' : ''}`, text: value });
    this.countdownEl.append(s);
  }

  banner(title: string | null, subtitle?: string): void {
    this.bannerEl.classList.toggle('hidden', !title);
    clear(this.bannerEl);
    if (title) this.bannerEl.append(el('div', { class: 'banner-title', text: title }), el('div', { class: 'banner-sub', text: subtitle ?? '' }), el('div', { class: 'banner-hint', text: 'Press any key to skip' }));
  }

  minimap(dots: MinimapDot[]): void {
    const g = this.mapCtx;
    const dpr = this.mapCanvas.width / this.mapXf.w;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.mapCanvas.width, this.mapCanvas.height);
    if (this.mapBase) g.drawImage(this.mapBase, 0, 0);
    g.scale(dpr, dpr);
    const { minX, minZ, scale } = this.mapXf;
    // draw back to front so the leader and humans are on top
    const sorted = [...dots].sort((a, b) => (a.human >= 0 ? 1 : 0) - (b.human >= 0 ? 1 : 0) || b.position - a.position);
    for (const d of sorted) {
      const x = (d.x - minX) * scale;
      const z = (d.z - minZ) * scale;
      g.beginPath();
      g.arc(x, z, d.human >= 0 ? 5.5 : 4, 0, Math.PI * 2);
      g.fillStyle = d.color;
      g.globalAlpha = d.human === -2 ? 0.5 : 1;
      g.fill();
      g.lineWidth = d.human >= 0 ? 2.5 : 1.2;
      g.strokeStyle = d.human >= 0 ? '#ffffff' : '#111111';
      g.stroke();
      if (d.human >= 0) {
        g.fillStyle = '#fff';
        g.font = 'bold 9px Rubik, sans-serif';
        g.fillText(`P${d.human + 1}`, x + 7, z + 3);
      }
    }
    g.globalAlpha = 1;
  }

  standings(rows: { name: string; color: string; human: number; finished: boolean }[]): void {
    const key = rows.map((r) => r.name + (r.finished ? '!' : '')).join('|');
    if (key === this.standingsKey) return;
    this.standingsKey = key;
    clear(this.standingsEl);
    rows.forEach((r, i) => {
      this.standingsEl.append(
        el('div', { class: `st-row ${r.human >= 0 ? 'me' : ''}` }, el('span', { class: 'st-pos', text: String(i + 1) }), el('span', { class: 'st-dot', style: { background: r.color } }), el('span', { class: 'st-name', text: r.name }), r.finished ? el('span', { class: 'st-flag', text: '⚑' }) : null),
      );
    });
  }

  dispose(): void {
    const t = this.input.touch;
    t.left = t.right = t.brake = t.drift = t.nitro = t.item = t.throttle = false;
    this.root.remove();
  }
}
