import type { Difficulty } from '../ai/AIDriver';
import { AssetLibrary } from '../assets/AssetLibrary';
import { audio } from '../audio/AudioEngine';
import { getCharacter, ROSTER, type CharacterDef } from '../characters/roster';
import { GrandPrix } from '../game-modes/GrandPrix';
import { loadGhost, saveGhostIfBest } from '../game-modes/Ghost';
import { RaceSession, type RaceConfig, type RaceResult } from '../game-modes/RaceSession';
import { input, type NavAction } from '../input/InputManager';
import { initPhysics } from '../physics/PhysicsWorld';
import { autoQuality, PRESETS } from '../rendering/Quality';
import { TRACKS } from '../tracks/trackDefs';
import { TrackLayout } from '../tracks/TrackLayout';
import { formatTime } from '../utils/math';
import { Hud } from '../ui/Hud';
import { MenuStage } from '../ui/MenuStage';
import {
  characterSelect,
  cupSelect,
  garageScreen,
  gpStandingsScreen,
  loadingScreen,
  mainMenu,
  pauseMenu,
  recordsScreen,
  resultsScreen,
  settingsScreen,
  TIPS,
  trackSelect,
} from '../ui/Menus';
import { GameRenderer } from './Renderer';
import { CUPS, Store, type Cup } from './Store';

type State = 'boot' | 'menu' | 'loading' | 'race' | 'paused' | 'results';
type Mode = 'quick' | 'gp' | 'timetrial' | 'versus';

interface Flow {
  mode: Mode;
  players: number;
  chars: string[];
  trackId: string;
  laps: number;
  difficulty: Difficulty;
  ai: boolean;
  cup: Cup | null;
  gp: GrandPrix | null;
}

/**
 * Top-level state machine: boot → menu ↔ loading → race ↔ paused → results.
 * Owns the single renderer, the asset library, the menu stage and the
 * current RaceSession; every screen button maps to a real transition.
 */
export class Game {
  state: State = 'boot';
  readonly store = new Store();
  readonly gfx: GameRenderer;
  readonly assets = new AssetLibrary('./');
  private stage: MenuStage | null = null;
  private session: RaceSession | null = null;
  private hud: Hud | null = null;
  private overlay: HTMLElement | null = null;
  private screenEl: HTMLElement | null = null;
  private last = performance.now();
  private flow: Flow;
  private lastChar = 'nitro-jack';
  private fpsFrames = 0;
  private fpsTime = 0;
  private stageFrame = true;
  private raceToken = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly ui: HTMLElement) {
    this.gfx = new GameRenderer(canvas);
    this.flow = { mode: 'quick', players: 1, chars: [], trackId: TRACKS[0]!.id, laps: 3, difficulty: this.store.settings.difficulty, ai: true, cup: null, gp: null };
    this.applySettings();
    input.onNav((a) => this.onNav(a));
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.state === 'race') this.pause();
        audio.suspend();
      } else audio.resume();
    });
    window.addEventListener('resize', () => this.gfx.resize());
    // first interaction unlocks audio (browser autoplay policy)
    const unlock = () => {
      audio.unlock();
      if (this.state === 'menu') audio.playMusic('menu');
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  applySettings(): void {
    const s = this.store.settings;
    const level = s.quality === 'auto' ? autoQuality() : s.quality;
    if (this.gfx.preset.level !== level) this.gfx.setQuality(PRESETS[level]);
    this.gfx.motionBlur = s.motionBlur;
    this.gfx.dynamicResolution = s.dynamicResolution;
    audio.setVolumes({ master: s.master, music: s.music, sfx: s.sfx });
    input.autoAccelerate = s.autoAccelerate;
    this.hud?.setFps(s.showFps ? 0 : null);
  }

  async boot(): Promise<void> {
    const load = loadingScreen('TURBO MANIACS', TIPS[Math.floor(Math.random() * TIPS.length)]!);
    this.show(load.root);
    this.gfx.resize(true);
    load.progress(0.05, 'Starting physics…');
    await initPhysics();
    load.progress(0.1, 'Reading asset manifest…');
    await this.assets.init();
    // racers are needed by every menu: preload them now (tracks load per race)
    const ids = ROSTER.flatMap((r) => [r.kartAsset, r.characterAsset]);
    await this.assets.preload(ids, (p) => load.progress(0.1 + p * 0.85, `Loading racers… ${Math.round(p * 100)}%`));
    this.stage = new MenuStage(this.gfx, this.assets, this.canvas);
    requestAnimationFrame((t) => this.loop(t));
    this.mainMenu();
    this.debugAutostart();
  }

  // ───────────────────────── loop ─────────────────────────

  private loop(now: number): void {
    requestAnimationFrame((t) => this.loop(t));
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    input.pollPads(now);
    if (document.hidden) return;
    this.gfx.resize();
    if ((this.state === 'race' || this.state === 'paused') && this.session) {
      if (this.state === 'race' && input.consume('Escape')) this.pause();
      this.session.frame(dt);
    } else if (this.stage && this.stageFrame && this.state !== 'loading') {
      this.stage.frame(dt);
    }
    this.gfx.trackFrame(dt * 1000, now);
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime > 0.5) {
      if (this.store.settings.showFps) this.hud?.setFps(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
  }

  // ───────────────────────── screens ─────────────────────────

  private show(root: HTMLElement): void {
    this.screenEl?.remove();
    this.screenEl = root;
    this.ui.append(root);
    const first = root.querySelector<HTMLElement>('.btn-primary.nav, .nav');
    if (first && !root.querySelector('.char-card')) first.focus({ preventScroll: true });
  }

  private setMenuMusic(kind: 'menu' | 'results'): void {
    audio.playMusic(kind);
  }

  mainMenu(): void {
    this.state = 'menu';
    this.stageFrame = true;
    this.stage?.setFocus('wide');
    void this.stage?.show(getCharacter(this.lastChar), this.store.paintFor(this.lastChar).tint);
    this.setMenuMusic('menu');
    const rep = this.assets.report();
    this.show(
      mainMenu(
        {
          play: () => this.startFlow('quick', 1, true),
          grandPrix: () => this.startFlow('gp', 1),
          quick: () => this.startFlow('quick', 1),
          timeTrial: () => this.startFlow('timetrial', 1),
          versus: () => this.startFlow('versus', 2),
          garage: () => this.garage(),
          records: () => this.records(),
          settings: () => this.settings(),
        },
        this.store.progress.coins,
        { generated: rep.generated, placeholders: rep.placeholders.length },
      ),
    );
  }

  private startFlow(mode: Mode, players: number, quickPlay = false): void {
    this.flow = { ...this.flow, mode, players, chars: [], cup: null, gp: null, difficulty: this.store.settings.difficulty, ai: true };
    this.pickCharacter(0, () => {
      if (quickPlay) {
        // PLAY: random track, default rules
        const t = TRACKS[Math.floor(Math.random() * TRACKS.length)]!;
        this.flow.trackId = t.id;
        this.flow.laps = 3;
        void this.startRace();
      } else if (mode === 'gp') this.cupMenu();
      else this.trackMenu();
    });
  }

  private pickCharacter(player: number, done: () => void): void {
    this.stageFrame = true;
    this.stage?.setFocus('kart');
    const total = this.flow.players;
    const back = () => {
      if (player === 0) this.mainMenu();
      else {
        this.flow.chars.pop();
        this.pickCharacter(player - 1, done);
      }
    };
    const initial = player === 0 ? this.lastChar : ROSTER.find((r) => !this.flow.chars.includes(r.id) && this.store.isUnlocked(r.id, r.unlock))!.id;
    this.show(
      characterSelect({
        title: total > 1 ? `PLAYER ${player + 1}: CHOOSE YOUR RACER` : 'CHOOSE YOUR RACER',
        store: this.store,
        initial,
        taken: this.flow.chars,
        onHighlight: (def) => void this.stage?.show(def, this.store.paintFor(def.id).tint),
        onConfirm: (def) => {
          this.flow.chars[player] = def.id;
          if (player === 0) this.lastChar = def.id;
          this.stage?.celebrate();
          const token = ++this.raceToken;
          setTimeout(() => {
            if (token !== this.raceToken) return;
            if (player + 1 < total) this.pickCharacter(player + 1, done);
            else done();
          }, 900);
        },
        onBack: back,
      }),
    );
  }

  private trackMenu(): void {
    const f = this.flow;
    const back = () => {
      f.chars = [];
      this.startFlow(f.mode, f.players);
    };
    this.stage?.setFocus('wide');
    this.show(
      trackSelect({
        title: f.mode === 'timetrial' ? 'TIME TRIAL — PICK A TRACK' : f.mode === 'versus' ? '2 PLAYERS — PICK A TRACK' : 'QUICK RACE — PICK A TRACK',
        store: this.store,
        showDifficulty: f.mode !== 'timetrial',
        showLaps: true,
        showAiToggle: f.mode === 'versus',
        difficulty: f.difficulty,
        laps: f.laps,
        ai: f.ai,
        onStart: (trackId, laps, difficulty, ai) => {
          f.trackId = trackId;
          f.laps = laps;
          f.difficulty = difficulty;
          f.ai = ai;
          void this.startRace();
        },
        onBack: back,
      }),
    );
  }

  private cupMenu(): void {
    const f = this.flow;
    this.stage?.setFocus('wide');
    this.show(
      cupSelect(
        this.store,
        f.difficulty,
        (cup, d) => {
          f.cup = cup;
          f.difficulty = d;
          f.laps = 3;
          const field = this.raceField();
          f.gp = new GrandPrix(cup, d, f.chars.slice(), field);
          f.trackId = f.gp.trackId;
          void this.startRace();
        },
        () => {
          f.chars = [];
          this.startFlow('gp', 1);
        },
      ),
    );
  }

  /**
   * Humans + AI opponents (8 karts total, no character twice). The roster is
   * larger than the grid, so rivals are drawn at random; a Grand Prix keeps
   * the field it was created with for all four races.
   */
  private raceField(): string[] {
    const f = this.flow;
    if (f.mode === 'timetrial') return [...f.chars];
    if (f.mode === 'versus' && !f.ai) return [...f.chars];
    if (f.gp) return [...f.gp.field];
    const others = ROSTER.map((r) => r.id).filter((id) => !f.chars.includes(id));
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j]!, others[i]!];
    }
    return [...f.chars, ...others.slice(0, 8 - f.chars.length)];
  }

  private garage(): void {
    this.stage?.setFocus('kart');
    this.show(garageScreen(this.store, this.lastChar, (def, tint) => void this.stage?.show(def, tint), () => this.mainMenu()));
  }

  private records(): void {
    const ghosts: Record<string, number | null> = {};
    for (const t of TRACKS) ghosts[t.id] = loadGhost(t.id)?.time ?? null;
    this.show(
      recordsScreen(
        this.store,
        ghosts,
        () => {
          this.store.resetProgress();
          this.records();
        },
        () => this.mainMenu(),
      ),
    );
  }

  private settings(from: 'menu' | 'pause' = 'menu'): void {
    const el2 = settingsScreen(
      this.store.settings,
      (patch) => {
        this.store.updateSettings(patch);
        this.applySettings();
      },
      () => {
        if (from === 'menu') this.mainMenu();
        else this.showPause();
      },
    );
    if (from === 'pause') {
      el2.classList.add('overlay-screen');
      this.overlay?.remove();
      this.overlay = el2;
      this.ui.append(el2);
    } else this.show(el2);
  }

  // ───────────────────────── race ─────────────────────────

  private async startRace(): Promise<void> {
    const f = this.flow;
    const token = ++this.raceToken;
    this.disposeRace();
    this.state = 'loading';
    audio.stopMusic();
    const def = TRACKS.find((t) => t.id === f.trackId)!;
    const load = loadingScreen(def.name.toUpperCase(), TIPS[Math.floor(Math.random() * TIPS.length)]!);
    this.show(load.root);
    const field = this.raceField();
    const paints: Record<string, string | null> = {};
    for (const c of field) paints[c] = f.chars.includes(c) ? this.store.paintFor(c).tint : null;
    const ghost = f.mode === 'timetrial' ? loadGhost(f.trackId) : null;
    const config: RaceConfig = {
      mode: f.mode,
      trackId: f.trackId,
      laps: f.mode === 'gp' ? 3 : f.laps,
      humans: f.chars.slice(),
      opponents: field.filter((c) => !f.chars.includes(c)),
      difficulty: f.difficulty,
      paints,
      ghost,
      seed: Math.floor(Math.random() * 1e9),
      gridOrder: f.gp ? f.gp.gridOrder() : undefined,
    };
    await this.assets.preload(RaceSession.requiredAssets(config), (p) => load.progress(p * 0.8, `Loading ${def.name}… ${Math.round(p * 100)}%`));
    if (token !== this.raceToken) return;
    load.progress(0.85, 'Building the circuit…');
    await new Promise((r) => setTimeout(r, 30));
    if (token !== this.raceToken) return;
    input.setSplit(f.players > 1);
    const touch = this.store.settings.touchControls === 'on' || (this.store.settings.touchControls === 'auto' && (input.touchActive || matchMedia('(pointer: coarse)').matches));
    if (touch) input.touchActive = true;
    try {
      this.hud = new Hud(this.ui, new TrackLayout(def), f.players, input, touch && f.players === 1, () => this.pause());
      const session = new RaceSession(config, this.gfx, this.assets, input, this.hud, { cameraShake: this.store.settings.cameraShake, camera: this.store.settings.camera });
      session.build();
      session.onFinish = (res) => this.onRaceFinished(res);
      this.session = session;
    } catch (err) {
      console.error('[race] failed to build', err);
      this.disposeRace();
      this.mainMenu();
      return;
    }
    this.screenEl?.remove();
    this.screenEl = null;
    this.state = 'race';
    this.applySettings();
    input.clearEdges();
    (window as unknown as { __tm: unknown }).__tm = { game: this, session: this.session };
  }

  private pause(): void {
    if (this.state !== 'race' || !this.session) return;
    this.state = 'paused';
    this.session.pause(true);
    audio.play('back');
    this.showPause();
  }

  private showPause(): void {
    this.overlay?.remove();
    const f = this.flow;
    this.overlay = pauseMenu(
      () => this.resume(),
      f.mode === 'gp' ? null : () => void this.startRace(),
      () => {
        this.disposeRace();
        this.mainMenu();
      },
      f.players > 1 ? 'split' : 'solo',
    );
    this.ui.append(this.overlay);
    this.overlay.querySelector<HTMLElement>('.nav')?.focus();
  }

  private resume(): void {
    if (this.state !== 'paused' || !this.session) return;
    this.overlay?.remove();
    this.overlay = null;
    this.state = 'race';
    this.session.pause(false);
    input.clearEdges();
  }

  private onRaceFinished(res: RaceResult): void {
    const f = this.flow;
    this.state = 'results';
    const humans = res.rows.filter((r) => r.human >= 0).sort((a, b) => a.human - b.human);
    // coins, stats, records
    const coins: number[] = [];
    const records: string[] = [];
    for (const h of humans) {
      const c = Math.max(5, (9 - h.position) * 6) + (h.position === 1 ? 20 : 0);
      coins.push(c);
      this.store.addCoins(c);
      this.store.progress.races++;
      if (h.position === 1) this.store.progress.wins++;
      if (!h.estimated) {
        const rec = this.store.submitRecord(f.trackId, h.characterId, h.bestLap, f.laps === 3 ? h.time : null);
        if (rec.lap) records.push(`NEW BEST LAP ${formatTime(h.bestLap)}${humans.length > 1 ? ` (P${h.human + 1})` : ''}`);
        if (rec.race) records.push(`NEW TRACK RECORD ${formatTime(h.time)}`);
      }
    }
    this.store.save();
    if (res.ghost && saveGhostIfBest(res.ghost)) records.push('NEW GHOST SAVED');
    this.setMenuMusic('results');
    const top = humans[0];
    const title = f.mode === 'timetrial' ? 'TIME TRIAL' : top && top.position === 1 ? 'VICTORY!' : top ? `${top.position}${['th', 'st', 'nd', 'rd'][top.position] ?? 'th'} PLACE` : 'RESULTS';

    if (f.mode === 'gp' && f.gp) {
      const gp = f.gp;
      const awarded = gp.addResult(res.rows.map((r) => ({ characterId: r.characterId, position: r.position, human: r.human })));
      this.hud?.dispose();
      this.hud = null;
      this.show(
        resultsScreen({
          title,
          rows: res.rows,
          points: awarded,
          coins,
          records,
          buttons: [{ label: 'STANDINGS', primary: true, action: () => this.gpStandings() }],
        }),
      );
      return;
    }
    this.hud?.dispose();
    this.hud = null;
    this.show(
      resultsScreen({
        title,
        rows: res.rows,
        coins,
        records,
        buttons: [
          { label: f.mode === 'timetrial' ? 'RACE THE GHOST' : 'RACE AGAIN', primary: true, action: () => void this.startRace() },
          { label: 'CHANGE TRACK', action: () => { this.disposeRace(); this.trackMenu(); this.state = 'menu'; } },
          { label: 'MAIN MENU', action: () => { this.disposeRace(); this.mainMenu(); } },
        ],
      }),
    );
  }

  private gpStandings(): void {
    const f = this.flow;
    const gp = f.gp!;
    const standings = gp.standings();
    if (!gp.finished) {
      this.show(
        gpStandingsScreen(gp.cup.name, gp.race, gp.totalRaces, standings, false, null, [], [
          { label: `NEXT: ${TRACKS.find((t) => t.id === gp.trackId)?.name ?? ''}`, primary: true, action: () => { f.trackId = gp.trackId; void this.startRace(); } },
          { label: 'QUIT CUP', action: () => { this.disposeRace(); this.mainMenu(); } },
        ]),
      );
      return;
    }
    const human = f.chars[0]!;
    const trophy = gp.trophyFor(human);
    const unlockables = ROSTER.filter((r) => r.unlock.kind === 'cup').map((r) => ({ id: r.id, cup: (r.unlock as { cup: string }).cup }));
    const fresh = this.store.awardTrophy(gp.cup.id, gp.difficulty, trophy, unlockables);
    if (trophy) this.store.addCoins(trophy === 'gold' ? 100 : trophy === 'silver' ? 60 : 30);
    const rank = gp.rankOf(human);
    const line = trophy ? `${trophy.toUpperCase()} TROPHY! (${rank}${['th', 'st', 'nd', 'rd'][rank] ?? 'th'} overall)` : `Finished ${rank}th overall — reach the top 3 for a trophy`;
    if (trophy) audio.play('win');
    this.show(
      gpStandingsScreen(gp.cup.name, gp.race, gp.totalRaces, standings, true, line, fresh.map((id) => getCharacter(id).name), [
        { label: 'MAIN MENU', primary: true, action: () => { this.disposeRace(); this.mainMenu(); } },
        { label: 'RETRY CUP', action: () => { f.gp = new GrandPrix(gp.cup, gp.difficulty, f.chars.slice(), gp.field); f.trackId = f.gp.trackId; void this.startRace(); } },
      ]),
    );
  }

  private disposeRace(): void {
    this.overlay?.remove();
    this.overlay = null;
    this.hud?.dispose();
    this.hud = null;
    if (this.session) {
      this.session.dispose();
      this.session = null;
    }
    input.setSplit(false);
    this.gfx.setSpeedEffect(0, 0);
    this.gfx.renderer.toneMappingExposure = 1;
  }

  // ───────────────────────── navigation ─────────────────────────

  private onKey(e: KeyboardEvent): void {
    if (this.state === 'race') return;
    if (e.code === 'Escape') {
      if (this.state === 'paused') this.resume();
      else this.back();
      return;
    }
    const map: Record<string, NavAction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    const a = map[e.code];
    if (a && !(document.activeElement instanceof HTMLInputElement)) {
      e.preventDefault();
      this.moveFocus(a);
    }
  }

  private onNav(a: NavAction): void {
    if (this.state === 'race') {
      if (a === 'pause') this.pause();
      return;
    }
    if (a === 'confirm') (document.activeElement as HTMLElement | null)?.click();
    else if (a === 'back') this.state === 'paused' ? this.resume() : this.back();
    else if (a === 'pause' && this.state === 'paused') this.resume();
    else if (a !== 'pause') this.moveFocus(a);
  }

  private back(): void {
    const btn = (this.overlay ?? this.screenEl)?.querySelector<HTMLElement>('.btn-back');
    btn?.click();
  }

  /** Spatial focus navigation across `.nav` elements of the active screen. */
  private moveFocus(dir: NavAction): void {
    const root = this.overlay ?? this.screenEl;
    if (!root) return;
    const items = [...root.querySelectorAll<HTMLElement>('.nav')].filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const cur = document.activeElement as HTMLElement | null;
    if (!cur || !items.includes(cur)) {
      items[0]!.focus();
      return;
    }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const it of items) {
      if (it === cur) continue;
      const b = it.getBoundingClientRect();
      const dx = b.left + b.width / 2 - ax;
      const dy = b.top + b.height / 2 - ay;
      const ok = dir === 'up' ? dy < -4 : dir === 'down' ? dy > 4 : dir === 'left' ? dx < -4 : dx > 4;
      if (!ok) continue;
      const along = dir === 'up' || dir === 'down' ? Math.abs(dy) : Math.abs(dx);
      const across = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
      const score = along + across * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = it;
      }
    }
    if (best) {
      best.focus();
      best.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  /** `?race=track-id&char=id` jumps straight into a quick race (testing aid). */
  private debugAutostart(): void {
    const q = new URLSearchParams(location.search);
    const track = q.get('race');
    if (!track || !TRACKS.some((t) => t.id === track)) return;
    const char = q.get('char') ?? 'nitro-jack';
    const mode = (q.get('mode') as Mode | null) ?? 'quick';
    const players = mode === 'versus' ? 2 : 1;
    const chars = players === 2 ? [char, ROSTER.find((r) => r.id !== char)!.id] : [char];
    this.flow = { ...this.flow, mode, players, chars, trackId: track, laps: Number(q.get('laps') ?? 3), difficulty: (q.get('ai') as Difficulty | null) ?? 'normal', ai: true, cup: null, gp: null };
    if (mode === 'gp') {
      this.flow.cup = CUPS[0]!;
      this.flow.gp = new GrandPrix(CUPS[0]!, this.flow.difficulty, chars, this.raceField());
      this.flow.trackId = this.flow.gp.trackId;
    }
    void this.startRace().then(() => {
      if (q.get('autopilot')) this.session?.enableAutopilot();
    });
  }

  get debug(): { session: RaceSession | null; state: State; flow: Flow } {
    return { session: this.session, state: this.state, flow: this.flow };
  }
}

export type { CharacterDef };
