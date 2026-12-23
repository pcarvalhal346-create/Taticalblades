import { AudioManager } from '../audio/AudioManager';
import { CameraController } from '../camera/CameraController';
import { QUALITY, defaultQuality, rememberQuality } from '../config/quality';
import { TUNING } from '../config/tuning';
import { damp } from '../core/math';
import { InputManager } from '../input/InputManager';
import { GarageSystem } from '../progression/GarageSystem';
import { ProgressionSystem, STAGES, type RaceResult } from '../progression/ProgressionSystem';
import { SaveManager, type Settings } from '../progression/SaveManager';
import type { RaceMode } from '../race/RaceManager';
import { Simulation } from '../race/Simulation';
import { Renderer } from '../render/Renderer';
import { Track } from '../track/TrackGenerator';
import { ATLANTIC_HIGHWAY } from '../track/atlanticHighway';
import { Hud } from '../ui/Hud';
import { TouchControls } from '../ui/TouchControls';
import { UIManager, type Screen } from '../ui/UIManager';
import { World3D } from '../world/World3D';
import { RaceView } from './RaceView';

const DT = TUNING.sim.dt;

/** Orquestrador: ciclo principal, transições de ecrã e ligação entre simulação, imagem, som e interface. */
export class Game {
  readonly save: SaveManager;
  readonly renderer: Renderer;
  readonly track = new Track(ATLANTIC_HIGHWAY);
  readonly world: World3D;
  readonly cam: CameraController;
  readonly input = new InputManager();
  readonly audio = new AudioManager();
  readonly ui: UIManager;
  sim!: Simulation;
  view!: RaceView;
  private readonly hud = new Hud();
  private readonly touch: TouchControls;
  private readonly prog: ProgressionSystem;
  private garage: GarageSystem | null = null;
  private state: 'attract' | 'race' | 'paused' | 'over' = 'attract';
  private stage: number | null = null;
  private mode: RaceMode = 'race';
  private acc = 0; private last = 0; private slow = 1; private overT = 0; private attractT = 0; private hitStop = 0;
  private lost = false;

  constructor(private readonly host: HTMLElement) {
    let store: Storage | null = null;
    try { store = window.localStorage; } catch { /* armazenamento bloqueado pelo browser */ }
    this.save = new SaveManager(store, defaultQuality());
    const s = this.save.data.settings;
    this.renderer = new Renderer(host, QUALITY[s.quality]);
    this.world = new World3D(this.track, this.renderer, this.renderer.quality);
    this.cam = new CameraController(this.track);
    this.prog = new ProgressionSystem(this.save);
    this.touch = new TouchControls(this.input);
    this.ui = new UIManager(this.save, this.prog, {
      startRace: (m, st) => this.startRace(m, st), resume: () => this.pause(false), restart: () => this.startRace(this.mode, this.stage),
      reset: () => { this.pause(false); this.sim.player.controls.reset = true; },
      quit: () => this.toMenu(), paintChanged: () => this.paint(), settingsChanged: (x, k) => this.apply(x, k),
      screenChanged: (x) => this.onScreen(x), sound: (x) => this.audio.ui(x),
    });
    host.append(this.hud.root, this.touch.root, this.ui.root);
    this.apply(s);
    this.bindInput();
    addEventListener('resize', () => this.renderer.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'race') this.pause(true); this.audio.suspend(document.hidden); });
    const cv = this.renderer.gl.domElement;
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    cv.addEventListener('webglcontextrestored', () => location.reload());
    this.toMenu();
  }

  start(): void { this.last = performance.now(); this.renderer.gl.setAnimationLoop((t) => this.frame(t)); }

  private get useTouch(): boolean {
    const t = this.save.data.settings.touch;
    return t === 'on' || (t === 'auto' && matchMedia('(pointer: coarse)').matches);
  }
  private apply(s: Settings, key?: keyof Settings): void {
    this.audio.setVolume(s.volume);
    this.cam.cinematics = s.cinematics; this.cam.reducedMotion = s.reducedMotion;
    this.input.autoThrottle = s.autoThrottle || this.useTouch;
    this.host.classList.toggle('is-touch', this.useTouch);
    this.host.classList.toggle('calm', s.reducedMotion);
    if (this.sim) this.sim.physics.playerAssist = s.assist;
    if (key === 'quality') { if (!this.save.available) rememberQuality(s.quality); location.reload(); }
  }
  private bindInput(): void {
    const unlock = (): void => this.audio.unlock();
    for (const e of ['pointerdown', 'keydown', 'touchend'] as const) addEventListener(e, unlock);
    this.input.onMenu = (a) => this.ui.navigate(a);
    this.input.onTap = (t) => {
      if (t === 'pause') { if (this.state === 'race') this.pause(true); return; }
      if (this.state !== 'race') return;
      if (t === 'camera') { const m = this.cam.cycle(); this.hud.say(m === 'near' ? 'Câmara próxima' : m === 'far' ? 'Câmara afastada' : 'Primeira pessoa', '', 'small', 0.9); return; }
      this.sim.player.controls[t] = true;
    };
    // Garagem: arrastar e zoom sobre a área livre.
    const pts = new Map<number, [number, number]>();
    let pinch = 0;
    this.host.addEventListener('pointerdown', (e) => { if (this.ui.current === 'garage' && !(e.target as Element).closest('button, .garage')) pts.set(e.pointerId, [e.clientX, e.clientY]); });
    addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p || !this.garage) return;
      if (pts.size === 1) this.garage.drag(e.clientX - p[0], e.clientY - p[1]);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; const d = Math.hypot(a![0] - b![0], a![1] - b![1]); if (pinch) this.garage.zoom(pinch / d); pinch = d; }
    });
    for (const ev of ['pointerup', 'pointercancel'] as const) addEventListener(ev, (e) => { pts.delete(e.pointerId); pinch = 0; });
    this.host.addEventListener('wheel', (e) => { if (this.ui.current === 'garage' && !(e.target as Element).closest('.garage')) this.garage?.zoom(1 + Math.sign(e.deltaY) * 0.08); }, { passive: true });
  }

  private paint(): void { this.garage?.setPaint(this.save.data.paint); }
  private onScreen(s: Screen): void {
    if (s === 'garage' && !this.garage) this.garage = new GarageSystem(this.world.surface, this.world.scene.environment!);
    if (s === 'garage') this.paint();
  }

  private build(mode: RaceMode, stage: number | null, autopilot: boolean): void {
    this.view?.dispose();
    const st = stage !== null ? STAGES[stage] : undefined;
    this.sim = new Simulation(this.track, {
      mode, difficulty: st?.difficulty ?? this.save.data.settings.difficulty, playerName: 'Tu', playerStats: this.prog.stats, autopilot,
      opponents: autopilot ? 4 : st?.opponents, laps: autopilot ? 999 : st?.laps, traffic: st?.traffic, seed: (Math.random() * 1e9) | 0,
    });
    this.sim.physics.playerAssist = this.save.data.settings.assist;
    this.view = new RaceView(this.sim, this.world, { variant: 'streetfighter', paint: { ...this.save.data.paint } }, this.renderer.quality);
    this.acc = 0; this.slow = 1; this.hitStop = 0;
    this.cam.snap(this.sim.player);
  }

  toMenu(): void {
    this.state = 'attract';
    this.input.racing = false; this.input.clear();
    this.host.classList.remove('racing', 'paused');
    this.build('race', null, true);
    this.sim.race.phase = 'running';
    for (let i = 0; i < 700; i++) this.sim.step(DT);
    this.cam.snap(this.sim.player);
    this.attractT = 0;
    this.ui.show('menu');
  }

  startRace(mode: RaceMode, stage: number | null): void {
    this.mode = mode; this.stage = stage;
    this.build(mode, stage, false);
    this.bindRace();
    this.state = 'race';
    this.ui.show('none');
    (document.activeElement as HTMLElement | null)?.blur();
    this.input.racing = true; this.input.clear();
    this.host.classList.remove('paused'); this.host.classList.add('racing');
    this.hud.start(this.sim, this.save.data.bestLap);
    const st = stage !== null ? STAGES[stage]! : null;
    this.hud.say(st ? st.name : mode === 'race' ? 'Race' : mode === 'timeAttack' ? 'Time Attack' : 'Road Rage', st?.goalText ?? this.track.def.name, 'small', 2);
  }

  private pause(on: boolean): void {
    if (on && this.state === 'race') { this.state = 'paused'; this.host.classList.add('paused'); this.input.racing = false; this.input.clear(); this.ui.show('pause'); }
    else if (!on && this.state === 'paused') {
      this.state = 'race'; this.host.classList.remove('paused'); this.ui.show('none'); this.input.racing = true;
      (document.activeElement as HTMLElement | null)?.blur();
      this.last = performance.now();
    }
  }

  /** Traduz eventos da simulação em som, câmara e HUD. */
  private bindRace(): void {
    const { sim, audio, cam, hud } = this;
    const e = sim.events, me = sim.player;
    const near = (r: { x: number; z: number }): boolean => Math.abs(r.x - me.x) + Math.abs(r.z - me.z) < 30;
    sim.combo.onPop = (p) => { hud.pop(p); audio.score(p.tone); };
    e.on('countdown', ({ value }) => { audio.countdown(value <= 0); hud.say(value > 0 ? String(value) : 'Arranca', '', value > 0 ? 'count' : 'count go', value > 0 ? 0.95 : 0.8); });
    e.on('attack', ({ racer }) => { if (near(racer)) audio.swing(); });
    e.on('hit', ({ attacker, target, kind, blocked, counter }) => {
      if (attacker !== me && target !== me) return;
      audio.hit(kind === 'kick', blocked);
      cam.impact(target === me ? 0.55 : 0.32);
      if (attacker === me && !blocked) this.hitStop = 0.045;
      if (target === me && !blocked) hud.hurt('hit');
      if (counter && target === me) this.hitStop = 0.07;
    });
    e.on('takedown', ({ attacker, target }) => {
      if (attacker !== me) return;
      audio.takedown(); cam.impact(0.6);
      const side = -(target.x - me.x) * Math.cos(me.yaw) + (target.z - me.z) * Math.sin(me.yaw) >= 0 ? 1 : -1;
      if (near(target)) cam.cinematic('takedown', target, side);
      hud.say('Takedown', target.name, 'hot', 1.5);
    });
    e.on('crash', ({ racer }) => { if (racer === me) { audio.crash(); cam.impact(1); hud.hurt('crash'); } else if (near(racer)) audio.crash(); });
    e.on('barrier', ({ racer, impact }) => { if (racer === me) { audio.barrier(impact); cam.impact(Math.min(0.5, impact * 0.03)); } });
    e.on('bump', ({ racer, impact }) => { if (racer === me) { audio.barrier(impact + 4); cam.impact(0.3); } });
    e.on('jump', ({ racer, special }) => { if (racer === me) { audio.jump(); if (special && racer.vy > 9) cam.cinematic('jump', me, 1); } });
    e.on('land', ({ racer, impact, failed }) => { if (racer === me) { audio.land(impact); cam.landing(impact); if (failed) cam.impact(0.7); } });
    e.on('nitro', ({ racer, level }) => { if (racer === me) { audio.nitroStart(level); if (level === 2) hud.say('Fury', '', 'fury', 0.9); } });
    e.on('pickup', ({ racer, def }) => { if (racer === me) audio.pickup(def.kind === 'shield'); });
    e.on('gear', ({ racer, up }) => { if (racer === me) audio.gear(up); });
    e.on('overtake', ({ racer }) => { if (racer === me) hud.bump(); });
    e.on('shortcut', ({ racer, name }) => { if (racer === me) hud.say(name, 'Atalho', 'small', 1.3); });
    e.on('lap', ({ racer, time, best }) => {
      if (racer !== me || me.lap >= sim.race.laps) return;
      audio.lap();
      const old = this.save.data.bestLap;
      hud.newBest(time);
      const last = me.lap === sim.race.laps - 1 && sim.config.mode !== 'roadRage';
      hud.say(last ? 'Última volta' : `${Math.floor(time / 60)}:${(time % 60).toFixed(2).padStart(5, '0')}`, old && time < old ? 'Novo recorde' : best && me.lap > 1 ? 'A tua melhor volta' : '', 'small', 2);
    });
    e.on('finish', ({ racer }) => {
      if (racer !== me) return;
      audio.lap(); this.state = 'over'; this.overT = 0; this.input.racing = false; this.input.clear();
      hud.say(sim.config.mode === 'roadRage' ? 'Tempo' : sim.config.mode === 'race' ? `${me.position}.º lugar` : 'Meta', '', 'hot', 2.4);
    });
  }

  private finishRace(): void {
    const { sim } = this;
    const p = sim.player;
    const r: RaceResult = {
      mode: this.mode, position: p.position, time: p.finishTime, bestLap: p.bestLap, score: sim.combo.score, takedowns: p.takedowns, bestCombo: sim.combo.best,
    };
    const pay = this.prog.settle(r, this.stage);
    this.state = 'attract'; this.attractT = 0;
    this.host.classList.remove('racing');
    this.ui.results(r, sim.race.standings(), pay, this.stage);
  }

  private frame(now: number): void {
    const ms = now - this.last;
    this.last = now;
    if (this.lost) return;
    const dt = Math.min(0.1, Math.max(0, ms / 1000));
    this.input.poll(this.state === 'race' ? this.sim.player.controls : null);
    this.advance(dt, ms);
  }

  /** Um frame completo com `dt` segundos reais. Público para os testes no browser. */
  advance(dt: number, ms = dt * 1000): void {
    const { renderer, cam, sim } = this;
    const aspect = renderer.width / renderer.height;
    if (this.ui.current === 'garage' && this.garage) {
      this.garage.offset = aspect > 1 ? -0.17 : 0; this.garage.offsetY = aspect > 1 ? 0 : 0.23;
      this.garage.update(dt, aspect);
      renderer.setSpeedEffect(0, 0);
      this.audio.update(sim.player, sim.racers, false, false);
      renderer.render(this.garage.scene, this.garage.camera, ms);
      return;
    }
    const run = this.state !== 'paused';
    this.slow = damp(this.slow, cam.timeScale, 12, dt);
    this.hitStop = Math.max(0, this.hitStop - dt);
    const simDt = run ? dt * this.slow * (this.hitStop > 0 ? 0.25 : 1) : 0;
    this.acc += simDt;
    let n = 0;
    while (this.acc >= DT && n++ < TUNING.sim.maxSteps) { sim.step(DT); this.acc -= DT; }
    if (this.acc > DT) this.acc = 0; // Máquina demasiado lenta: abranda em vez de saltar.
    cam.camera.aspect = aspect;
    if (run) {
      this.view.update(cam, this.acc, dt, simDt, renderer.height * renderer.gl.getPixelRatio(), this.state === 'race');
      if (this.state === 'attract') this.attract(dt, aspect);
    }
    const p = sim.player;
    const calm = cam.reducedMotion ? 0.25 : 1;
    const racing = this.state === 'race' || this.state === 'paused';
    renderer.setSpeedEffect(cam.inCinematic || !racing ? 0 : (Math.max(0, (p.speed - 50) / 60) * 0.55 + (p.nitroOn ? 0.35 + p.nitroLevel * 0.25 : 0)) * calm, p.nitroOn ? 0.5 : 0);
    this.audio.update(p, sim.racers, sim.track.surfaceAt(p.loc.path, p.loc.d) === 'dirt', this.state === 'race' || this.state === 'over');
    if (this.state === 'race' || this.state === 'over') this.hud.update(sim, this.save.data.paint.body, dt);
    renderer.render(this.world.scene, cam.camera, ms);
    if (this.state === 'over' && (this.overT += dt) > 2.6) this.finishRace();
  }

  /** Câmara do menu: acompanha a corrida automática com planos laterais que alternam. */
  private attract(dt: number, aspect: number): void {
    this.attractT += dt;
    const p = this.sim.player, c = this.cam.camera;
    const shot = Math.floor(this.attractT / 7) % 3;
    const a = p.yaw + [2.5, 0.7, -2.2][shot]! + Math.sin(this.attractT * 0.22) * 0.35;
    const d = [5.2, 6, 7.5][shot]! * (aspect < 1 ? 1.35 : 1), h = [1.5, 1.1, 2.7][shot]!;
    const x = p.x + p.vx * this.acc, z = p.z + p.vz * this.acc;
    c.position.set(x + Math.sin(a) * d, Math.max(p.y + h, this.track.groundY(p.loc.path, p.loc.s, p.loc.d) + 0.7), z + Math.cos(a) * d);
    c.up.set(0, 1, 0); c.lookAt(x, p.y + 0.95, z);
    c.fov = 46; c.updateProjectionMatrix();
    // Desloca o enquadramento para a mota ficar no lado livre do menu.
    if (aspect > 1) c.projectionMatrix.elements[8] = -0.34; else c.projectionMatrix.elements[9] = -0.42;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
  }
}
