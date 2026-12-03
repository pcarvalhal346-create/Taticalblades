import {
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Scene,
  Texture,
  Vector3,
} from 'three';
import { AIDriver, type AIWorld, type Difficulty } from '../ai/AIDriver';
import type { AssetLibrary } from '../assets/AssetLibrary';
import { audio, type Sfx } from '../audio/AudioEngine';
import { ChaseCamera } from '../camera/ChaseCamera';
import { getCharacter, type CharacterDef } from '../characters/roster';
import type { GameRenderer, Viewport } from '../core/Renderer';
import { ParticleSystem } from '../effects/Particles';
import { SkidMarks } from '../effects/SkidMarks';
import type { InputManager } from '../input/InputManager';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { PRESETS, type QualityPreset } from '../rendering/Quality';
import { Sky } from '../rendering/Sky';
import { THEMES, type ThemeVisual } from '../rendering/themes';
import { Hazards } from '../tracks/Hazards';
import { LapTracker, raceScore } from '../tracks/LapTracker';
import { TrackBuilder, type BuiltTrack } from '../tracks/TrackBuilder';
import { TrackLayout } from '../tracks/TrackLayout';
import type { Projection } from '../tracks/TrackPath';
import { getTrack } from '../tracks/trackDefs';
import { clamp, createRng, hashString, lerp, mod, wrapAngle } from '../utils/math';
import { emptyInput, KartPhysics, type KartEnv } from '../vehicles/KartPhysics';
import { KartVisual } from '../vehicles/KartVisual';
import type { ItemId } from '../weapons/itemTable';
import { ItemSystem, type ItemEvent } from '../weapons/ItemSystem';
import { GhostRecorder, type GhostData } from './Ghost';
import type { Racer } from './Racer';

export type RaceMode = 'quick' | 'gp' | 'timetrial' | 'versus';

export interface RaceConfig {
  mode: RaceMode;
  trackId: string;
  laps: number;
  /** Human players' characters (1 or 2). */
  humans: string[];
  /** AI opponents' characters. */
  opponents: string[];
  difficulty: Difficulty;
  /** Paint tint per character id. */
  paints: Record<string, string | null>;
  ghost: GhostData | null;
  seed: number;
  /** Grand Prix: grid order of characters (front first) based on standings. */
  gridOrder?: string[];
}

export interface HudFrame {
  position: number;
  racers: number;
  lap: number;
  laps: number;
  raceTime: number;
  lapTime: number;
  lastLap: number | null;
  bestLap: number | null;
  speedKmh: number;
  nitro: number;
  nitroActive: boolean;
  item: ItemId | null;
  rolling: boolean;
  itemCount: number;
  driftLevel: number;
  drifting: boolean;
  driftCharge: number;
  wrongWay: boolean;
  boosting: boolean;
  finished: boolean;
  shield: boolean;
  ghost: boolean;
  respawning: boolean;
}

export interface MinimapDot {
  x: number;
  z: number;
  color: string;
  human: number;
  position: number;
}

/** What the session needs from the UI layer. */
export interface RaceView {
  frame(player: number, f: HudFrame): void;
  message(player: number, text: string, kind: 'info' | 'big' | 'warn' | 'good'): void;
  countdown(value: string | null): void;
  banner(title: string | null, subtitle?: string): void;
  minimap(dots: MinimapDot[]): void;
  standings(rows: { name: string; color: string; human: number; finished: boolean }[]): void;
}

export interface RaceResultRow {
  racerId: number;
  characterId: string;
  name: string;
  human: number;
  position: number;
  time: number;
  bestLap: number;
  estimated: boolean;
  hits: number;
}

export interface RaceResult {
  config: RaceConfig;
  rows: RaceResultRow[];
  ghost: GhostData | null;
}

type Phase = 'intro' | 'countdown' | 'race' | 'outro' | 'done';

const STEP = 1 / 60;
const proj: Projection = { index: 0, s: 0, lateral: 0, vertical: 0, dist2: 0 };
const tmpV = new Vector3();
const tmpV2 = new Vector3();
const DRIFT_COLORS = ['#cfcfcf', '#4aa8ff', '#ff9a2a', '#c64aff'];

/**
 * One race: builds the world, runs the fixed-step simulation (karts, AI,
 * items, hazards, laps, standings) and renders it with 1 or 2 cameras.
 */
export class RaceSession {
  readonly scene = new Scene();
  readonly layout: TrackLayout;
  readonly theme: ThemeVisual;
  readonly racers: Racer[] = [];
  readonly humans: Racer[] = [];
  phase: Phase = 'intro';
  paused = false;
  /** Race clock (starts at GO). */
  time = 0;
  /** Session clock (always running while not paused). */
  clock = 0;
  private physics!: PhysicsWorld;
  private track!: BuiltTrack;
  private hazards!: Hazards;
  private items!: ItemSystem;
  private particles!: ParticleSystem;
  private skids!: SkidMarks;
  private sky!: Sky;
  private env: Texture | null = null;
  private sun!: DirectionalLight;
  private cams: ChaseCamera[] = [];
  private acc = 0;
  private phaseTime = 0;
  private countdownShown = '';
  private env3!: KartEnv;
  private quality: QualityPreset;
  private rand: () => number;
  private readonly world: AIWorld;
  private readonly dangers: { x: number; z: number; r: number }[] = [];
  private ghostRec: GhostRecorder | null = null;
  private ghostVisual: KartVisual | null = null;
  private ghostKart: KartPhysics | null = null;
  private ttTurbos = 0;
  private result: RaceResult | null = null;
  private readonly startPress = new Map<number, number>();
  private voiceCooldown = new Map<number, number>();
  private wrongWayShown: boolean[] = [false, false];
  private lastPositions = new Map<number, number>();
  private finishOrder = 0;
  private outroTime = 0;
  onFinish: ((r: RaceResult) => void) | null = null;
  /** Demo / testing: humans are driven by the AI. */
  autopilot = false;

  constructor(
    readonly config: RaceConfig,
    private readonly gfx: GameRenderer,
    private readonly assets: AssetLibrary,
    private readonly input: InputManager,
    private readonly view: RaceView,
    private readonly settings: { cameraShake: boolean; camera: 'near' | 'far' },
  ) {
    const def = getTrack(config.trackId);
    this.layout = new TrackLayout(def);
    this.theme = THEMES[def.theme];
    this.quality = gfx.preset ?? PRESETS.medium;
    this.rand = createRng(config.seed ^ hashString(config.trackId));
    this.world = {
      time: 0,
      racers: this.racers,
      obstacles: [],
      dangers: this.dangers,
      boxes: [],
      incoming: (id) => this.items.incoming(id),
      leaderHumanScore: 0,
    };
  }

  /** Asset ids this race needs (preload before build). */
  static requiredAssets(config: RaceConfig): string[] {
    const def = getTrack(config.trackId);
    const ids = new Set<string>(['item_box', 'item_nitro_capsule', 'item_rocket_punch', 'item_slime_trap', 'item_chaos_bomb', 'prop_tire_stack', 'prop_traffic_cone']);
    for (const d of def.decor) ids.add(d.asset);
    const hazardAssets: Record<string, string> = { crab: 'env_crab', traffic: 'env_hover_car', dino: 'env_dinosaur', geyser: 'env_lava_vent', rock: 'env_volcanic_rock', bumper: 'env_gumdrop', snowball: 'env_snowball' };
    for (const h of def.hazards) if (hazardAssets[h.kind]) ids.add(hazardAssets[h.kind]!);
    for (const c of [...config.humans, ...config.opponents]) {
      const ch = getCharacter(c);
      ids.add(ch.kartAsset);
      ids.add(ch.characterAsset);
    }
    if (config.ghost) {
      const ch = getCharacter(config.ghost.character);
      ids.add(ch.kartAsset);
      ids.add(ch.characterAsset);
    }
    return [...ids];
  }

  /** Build world, karts and cameras. Assets must already be loaded. */
  build(): void {
    const cfg = this.config;
    const def = this.layout.def;
    this.physics = new PhysicsWorld();
    // ── environment ──
    const th = this.theme;
    this.scene.background = new Color(th.skyHorizon);
    const far = Math.min(th.fogFar, this.quality.drawDistance);
    this.scene.fog = new Fog(th.fogColor, Math.min(th.fogNear, far * 0.5), far);
    this.sky = new Sky(th);
    this.scene.add(this.sky.group);
    this.env = this.sky.createEnvironment(this.gfx.renderer);
    this.scene.environment = this.env;
    const hemi = new HemisphereLight(th.hemiSky, th.hemiGround, th.hemiIntensity);
    this.scene.add(hemi);
    this.sun = new DirectionalLight(th.sunColor, th.sunIntensity);
    this.sun.castShadow = this.quality.shadows;
    if (this.sun.castShadow) {
      this.sun.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
      const c = this.sun.shadow.camera;
      c.left = -70; c.right = 70; c.top = 70; c.bottom = -70; c.near = 1; c.far = 400;
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.04;
    }
    this.scene.add(this.sun, this.sun.target);
    this.gfx.renderer.toneMappingExposure = th.exposure;

    // ── track ──
    this.track = new TrackBuilder(this.layout, th, this.assets, this.physics, this.quality).build();
    this.scene.add(this.track.group);
    this.particles = new ParticleSystem(this.quality.particleBudget);
    for (const o of this.particles.objects) this.scene.add(o);
    this.skids = new SkidMarks(this.quality.skidmarks);
    this.scene.add(this.skids.mesh);
    this.hazards = new Hazards(this.layout, this.physics, this.assets, this.particles);
    this.scene.add(this.hazards.group);
    const itemsOn = cfg.mode !== 'timetrial';
    this.items = new ItemSystem(this.layout, this.physics, this.assets, this.particles, itemsOn ? this.track.itemSpots : [], this.track.capsuleSpots, this.rand);
    this.scene.add(this.items.group);

    // ── racers ──
    const all: { id: string; human: number }[] = [
      ...cfg.opponents.map((id) => ({ id, human: -1 })),
      ...cfg.humans.map((id, i) => ({ id, human: i })),
    ];
    if (cfg.gridOrder) {
      all.sort((a, b) => cfg.gridOrder!.indexOf(a.id) - cfg.gridOrder!.indexOf(b.id));
    }
    const physics = this.physics;
    this.env3 = {
      probeGround: (x, y, z, maxDist, out) => physics.probeGround(x, y, z, maxDist, out),
      move: (k, dx, dy, dz, ghost, out) => {
        physics.moveKart(k.collider as never, dx, dy, dz, ghost, out);
        return physics.contacts;
      },
    };
    all.forEach((entry, slot) => {
      const ch = getCharacter(entry.id);
      const k = new KartPhysics(ch.stats);
      k.stats.recovery *= ch.recoveryMul;
      const g = this.layout.gridSlot(slot);
      k.place(g.x, g.y + 0.05, g.z, g.heading);
      k.collider = physics.createKartCollider(g.x, g.y + 0.1 + k.radius, g.z, k.radius);
      k.roadGrip = def.grip.road;
      k.offroadGrip = def.grip.offroad;
      k.offroadSpeed = def.grip.offroadSpeed;
      const visual = new KartVisual(ch, this.assets, entry.human >= 0);
      visual.setPaint(cfg.paints[ch.id] ?? null);
      visual.snap(k);
      this.scene.add(visual.root);
      const id = this.racers.length;
      const r: Racer = {
        id, character: ch, kart: k, visual,
        tracker: new LapTracker(this.layout.checkpoints, cfg.laps),
        input: emptyInput(), human: entry.human, ai: null,
        item: null, rolling: 0, rollResult: null, position: slot + 1,
        s: g.s, lateral: 0, projHint: -1, score: 0, finished: false, finishTime: -1, bestLap: Infinity,
        magnetTime: 0, oilTime: 0, wrongWay: 0, respawn: 0,
        safe: { x: g.x, y: g.y, z: g.z, heading: g.heading, s: g.s },
        px: k.x, py: k.y, pz: k.z, itemHeld: false, hitsTaken: 0, itemsUsed: 0,
      };
      if (entry.human < 0) {
        r.ai = new AIDriver(r, this.layout, cfg.difficulty, createRng(cfg.seed + id * 977));
        k.speedScale = r.ai.speedScale;
      }
      this.racers.push(r);
    });
    this.humans.push(...this.racers.filter((r) => r.human >= 0).sort((a, b) => a.human - b.human));
    // cameras
    for (let i = 0; i < this.humans.length; i++) {
      const cam = new ChaseCamera(physics);
      cam.mode = this.settings.camera;
      cam.shakeEnabled = this.settings.cameraShake;
      cam.camera.far = this.quality.drawDistance + 400;
      this.cams.push(cam);
    }
    // time trial: ghost + turbo canisters
    if (cfg.mode === 'timetrial') {
      this.ttTurbos = 3;
      const h = this.humans[0]!;
      h.item = 'turbo';
      this.ghostRec = new GhostRecorder(cfg.trackId, h.character.id);
      if (cfg.ghost) {
        const gch = getCharacter(cfg.ghost.character);
        this.ghostKart = new KartPhysics(gch.stats);
        this.ghostKart.ghostTime = 1e9;
        this.ghostVisual = new KartVisual(gch, this.assets, false);
        this.scene.add(this.ghostVisual.root);
      }
    }
    physics.step();
    for (const r of this.racers) this.project(r);
    this.view.banner(def.name, def.subtitle);
    this.input.anyPressed = false;
    audio.createEngines(this.humans.length + 1);
    audio.playAmbience(this.theme.ambience);
    audio.playMusic(this.theme.music, hashString(def.id));
  }

  // ───────────────────────── frame ─────────────────────────

  frame(dtReal: number): void {
    const dt = Math.min(dtReal, 0.1);
    if (this.paused) {
      this.render(0, 1);
      return;
    }
    this.clock += dt;
    // human input (sampled once per frame, used by every step of this frame)
    for (const h of this.humans) {
      if (h.finished || this.autopilot) continue;
      const { camera } = this.input.poll(h.human, h.input);
      if (camera) {
        const c = this.cams[h.human]!;
        c.mode = c.mode === 'near' ? 'far' : 'near';
      }
    }
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < 6) {
      this.step(STEP);
      this.acc -= STEP;
      steps++;
    }
    if (steps === 6) this.acc = 0;
    this.render(dt, this.acc / STEP);
  }

  // ───────────────────────── simulation ─────────────────────────

  private step(dt: number): void {
    this.phaseTime += dt;
    switch (this.phase) {
      case 'intro':
        if (this.phaseTime > 4.2 || (this.phaseTime > 0.6 && this.input.anyPressed)) {
          this.phase = 'countdown';
          this.phaseTime = 0;
          this.view.banner(null);
          for (let i = 0; i < this.humans.length; i++) this.cams[i]!.reset(this.humans[i]!.kart);
        }
        this.hazards.update(this.clock, dt);
        this.items.update(dt, this.clock, []);
        return;
      case 'countdown':
        this.countdownStep();
        this.hazards.update(this.clock, dt);
        this.items.update(dt, this.clock, []);
        return;
      default:
        break;
    }
    this.time += dt;
    this.world.time = this.time;
    // world snapshot for AI
    this.world.obstacles = this.hazards.obstacles;
    this.dangers.length = 0;
    this.items.dangers(this.dangers);
    let hs = -Infinity;
    for (const h of this.humans) hs = Math.max(hs, h.score);
    this.world.leaderHumanScore = hs;

    for (const r of this.racers) {
      if (r.ai && (r.human < 0 || r.finished || this.autopilot)) r.ai.update(dt, this.world);
      this.stepRacer(r, dt);
    }
    this.physics.step();
    this.kartCollisions();
    this.hazards.update(this.time + this.clock * 0, dt);
    this.items.update(dt, this.time, this.racers);
    this.handleItemEvents();
    this.handleHazardEvents();
    this.updateStandings();
    // time-trial ghost
    if (this.ghostRec && !this.humans[0]!.finished && this.humans[0]!.tracker.lap > 0) this.ghostRec.sample(this.time, this.humans[0]!.kart);
    if (this.ghostKart && this.config.ghost) {
      const g = this.config.ghost;
      const st = GhostRecorder.sampleAt(g, this.time);
      if (st) {
        this.ghostKart.x = st.x; this.ghostKart.y = st.y; this.ghostKart.z = st.z; this.ghostKart.heading = st.h;
        this.ghostVisual?.pushState(this.ghostKart);
      }
    }
    // outro / end
    if (this.phase === 'race' && this.humans.every((h) => h.finished)) {
      this.phase = 'outro';
      this.outroTime = 0;
    }
    if (this.phase === 'outro') {
      this.outroTime += dt;
      const allDone = this.racers.every((r) => r.finished);
      if ((this.outroTime > 6 && allDone) || this.outroTime > 9) this.finishRace();
    }
  }

  private countdownStep(): void {
    const t = this.phaseTime;
    const goAt = 3.6;
    const label = t < 0.6 ? '' : t < 1.6 ? '3' : t < 2.6 ? '2' : t < goAt ? '1' : 'GO!';
    if (label !== this.countdownShown) {
      this.countdownShown = label;
      this.view.countdown(label || null);
      if (label === 'GO!') audio.play('go');
      else if (label) audio.play('count');
    }
    // start-boost timing: remember when each racer first pressed throttle
    for (const h of this.humans) {
      this.input.poll(h.human, h.input);
      if (h.input.throttle > 0.5 && !this.startPress.has(h.id)) this.startPress.set(h.id, t);
      if (h.input.throttle < 0.2 && t < goAt - 1.2) this.startPress.delete(h.id);
    }
    for (const r of this.racers) {
      if (r.human >= 0) continue;
      // AI: some get a good start depending on difficulty
      if (!this.startPress.has(r.id)) {
        const skill = this.config.difficulty === 'hard' ? 0.75 : this.config.difficulty === 'normal' ? 0.5 : 0.25;
        this.startPress.set(r.id, this.rand() < skill ? goAt - 0.7 - this.rand() * 0.3 : goAt + 0.1);
      }
    }
    // engines rev on the grid
    for (const r of this.racers) r.visual?.pushState(r.kart);
    if (t >= goAt) {
      this.phase = 'race';
      this.phaseTime = 0;
      this.time = 0;
      for (const r of this.racers) {
        const p = this.startPress.get(r.id);
        if (p === undefined) continue;
        const early = goAt - p;
        if (early > 0.35 && early < 1.05) {
          r.kart.boost('start', 1.3, 1.45);
          if (r.human >= 0) this.view.message(r.human, 'ROCKET START!', 'good');
        } else if (early >= 1.6 && r.human >= 0) {
          // flooded the engine
          r.kart.stunTime = 0.9;
          this.view.message(r.human, 'ENGINE STALL', 'warn');
        }
      }
      setTimeout(() => this.view.countdown(null), 700);
    }
  }

  private stepRacer(r: Racer, dt: number): void {
    const k = r.kart;
    r.px = k.x; r.py = k.y; r.pz = k.z;
    if (r.respawn > 0) {
      r.respawn -= dt;
      if (r.respawn <= 0) {
        k.invulnTime = Math.max(k.invulnTime, 1.6);
      }
      r.visual?.pushState(k);
      return;
    }
    // items (edge-triggered)
    if (r.input.item && !r.itemHeld && r.item && !r.finished) {
      this.items.use(r, this.racers, r.input.brake > 0.5);
      if (this.ttTurbos > 0 && r.human >= 0) {
        this.ttTurbos--;
        if (this.ttTurbos > 0) r.item = 'turbo';
      }
    }
    r.itemHeld = r.input.item;
    if (r.input.reset && k.speed < 6) {
      this.respawnRacer(r, false);
      return;
    }
    // physics
    this.physics.setKartPosition(k.collider as never, k.x, k.y + k.radius + 0.05, k.z);
    const before = k.boostStarted;
    k.boostStarted = null;
    k.step(dt, r.input, this.env3);
    this.physics.setKartPosition(k.collider as never, k.x, k.y + k.radius + 0.05, k.z);
    this.kartEvents(r, before);
    this.hazards.interact(k);
    this.project(r);
    // lap tracking
    const ev = r.tracker.update(r.px, r.py, r.pz, k.x, k.y, k.z, this.time);
    if (ev !== 'none') this.lapEvent(r, ev);
    // safe point for respawns: grounded on the main road
    if (k.grounded && k.surface !== 'offroad' && !this.layout.isVoid(r.s) && Math.abs(r.lateral) < this.layout.path.widthAt(r.s) / 2 && Math.abs(proj.vertical) < 2.5) {
      r.safe.s = r.s;
    }
    // falls: kill plane, liquids, void sections
    const td = this.layout.def.terrain;
    const inLiquid = td.liquid !== 'none' && td.liquid !== 'ice' && k.y < td.liquidLevel - 0.2 && !k.grounded;
    const fellVoid = this.layout.isVoid(r.s) && k.y < this.layout.path.py[proj.index]! - 7;
    if (k.y < td.killY || inLiquid || fellVoid) {
      if (inLiquid) {
        audio.play('splash', this.volumeAt(k.x, k.z));
        const col = td.liquid === 'lava' ? '#ff7a1f' : '#bfe8ff';
        this.particles.burst(k.x, td.liquidLevel + 0.3, k.z, col, 30, 10, 0.8, 0.8);
      }
      this.respawnRacer(r, true);
    }
    // wrong way
    if (r.human >= 0 && !r.finished) {
      const tangent = this.layout.path.headingAt(r.s);
      const err = Math.abs(wrapAngle(k.heading - tangent));
      if (err > 1.9 && Math.abs(k.speed) > 3 && Math.abs(r.lateral) < this.layout.path.widthAt(r.s) / 2 + 8) r.wrongWay += dt;
      else r.wrongWay = Math.max(0, r.wrongWay - dt * 3);
    }
    r.visual?.pushState(k);
  }

  private project(r: Racer): void {
    const k = r.kart;
    this.layout.path.project(k.x, k.y, k.z, r.projHint, proj);
    r.projHint = proj.index;
    r.s = proj.s;
    r.lateral = proj.lateral;
  }

  private respawnRacer(r: Racer, fell: boolean): void {
    const k = r.kart;
    const path = this.layout.path;
    // step back to the last safe point, centred on the road
    let s = r.safe.s;
    for (let i = 0; i < 40 && (this.layout.isVoid(s) || this.layout.inGap(s, 6)); i++) s = mod(s - 4, path.length);
    path.pointAt(s, 0, tmpV, 0);
    const h = path.headingAt(s);
    k.place(tmpV.x, tmpV.y + 0.4, tmpV.z, h);
    k.nitroActive = false;
    this.physics.setKartPosition(k.collider as never, k.x, k.y + k.radius + 0.05, k.z);
    r.px = k.x; r.py = k.y; r.pz = k.z;
    r.respawn = 1.0;
    r.visual?.snap(k);
    this.project(r);
    // the tracker must not count checkpoints skipped by the teleport: fine, respawn is behind them
    this.particles.burst(k.x, k.y + 1, k.z, '#ffffff', 24, 6, 0.6, 0.6);
    if (r.human >= 0) {
      audio.play('respawn');
      if (fell) this.view.message(r.human, 'OUCH!', 'warn');
      this.cams[r.human]?.reset(k);
    }
  }

  private kartEvents(r: Racer, _prevBoost: unknown): void {
    const k = r.kart;
    const vol = this.volumeAt(k.x, k.z);
    if (k.boostStarted) {
      const src = k.boostStarted;
      if (src === 'pad') audio.play('pad', vol);
      else if (src === 'mini') audio.play(k.driftReleasedLevel >= 3 ? 'mini3' : k.driftReleasedLevel === 2 ? 'mini2' : 'mini1', vol);
      else audio.play('boost', vol);
      if (r.human >= 0) this.cams[r.human]?.addShake(0.15);
      if (src === 'mini' && r.human >= 0) this.view.message(r.human, ['', 'BOOST', 'SUPER BOOST', 'ULTRA BOOST'][k.driftReleasedLevel] ?? 'BOOST', 'good');
      if (src === 'trick' && r.human >= 0) this.view.message(r.human, 'TRICK!', 'good');
    }
    if (k.impact > 5) {
      audio.play('wall', vol * clamp(k.impact / 15, 0.3, 1));
      const fx = Math.sin(k.heading);
      const fz = Math.cos(k.heading);
      this.particles.burst(k.x + fx, k.y + 0.4, k.z + fz, '#ffd27a', Math.round(clamp(k.impact, 4, 18)), 7, 0.35, 0.4);
      if (r.human >= 0) this.cams[r.human]?.addShake(clamp(k.impact / 25, 0.1, 0.6));
    }
    if (k.landed > 7) {
      audio.play('land', vol * 0.8);
      this.particles.smoke(k.x, k.y + 0.2, k.z, this.theme.terrain.near, 1.4, 0.8, 4);
      if (r.human >= 0) this.cams[r.human]?.addShake(clamp(k.landed / 40, 0.05, 0.3));
    }
  }

  private lapEvent(r: Racer, ev: string): void {
    const t = r.tracker;
    if (ev === 'lap' || ev === 'finish') {
      const last = t.lapTimes[t.lapTimes.length - 1];
      if (last !== undefined) r.bestLap = Math.min(r.bestLap, last);
    }
    if (r.human < 0) {
      if (ev === 'finish') {
        r.finished = true;
        r.finishTime = t.finishTime;
      }
      return;
    }
    if (ev === 'lap') {
      if (t.lap === t.totalLaps) {
        audio.play('finallap');
        this.view.message(r.human, 'FINAL LAP!', 'big');
      } else {
        audio.play('lap');
        this.view.message(r.human, `LAP ${t.lap}/${t.totalLaps}`, 'big');
      }
    } else if (ev === 'finish') {
      r.finished = true;
      r.finishTime = t.finishTime;
      // the AI takes over for the cool-down lap
      r.ai = new AIDriver(r, this.layout, 'normal', createRng(r.id + 5));
      r.item = null;
      const pos = r.position;
      audio.play(pos <= 3 ? 'win' : 'finish');
      this.view.message(r.human, pos === 1 ? 'YOU WIN!' : `FINISHED ${ordinalShort(pos)}`, 'big');
      r.visual?.rig?.triggerCheer();
      const v = r.character.voice;
      audio.voice(v.pitch, v.formant, v.speed, pos <= 3 ? 'happy' : 'angry');
    } else if (ev === 'reverted') {
      // nothing to show — progress simply went backwards
    }
  }

  private kartCollisions(): void {
    const rs = this.racers;
    for (let i = 0; i < rs.length; i++) {
      const a = rs[i]!;
      if (a.respawn > 0 || a.kart.ghostTime > 0) continue;
      for (let j = i + 1; j < rs.length; j++) {
        const b = rs[j]!;
        if (b.respawn > 0 || b.kart.ghostTime > 0) continue;
        const ka = a.kart;
        const kb = b.kart;
        const dx = ka.x - kb.x;
        const dz = ka.z - kb.z;
        const d2 = dx * dx + dz * dz;
        const minD = 1.75;
        if (d2 > minD * minD || Math.abs(ka.y - kb.y) > 1.4) continue;
        const d = Math.sqrt(d2) || 0.01;
        const nx = dx / d;
        const nz = dz / d;
        const ma = ka.stats.mass;
        const mb = kb.stats.mass;
        const overlap = minD - d;
        const sa = mb / (ma + mb);
        const sb = ma / (ma + mb);
        ka.x += nx * overlap * sa; ka.z += nz * overlap * sa;
        kb.x -= nx * overlap * sb; kb.z -= nz * overlap * sb;
        const vrel = (ka.vx - kb.vx) * nx + (ka.vz - kb.vz) * nz;
        if (vrel < 0) {
          const e = 0.55;
          const J = (-(1 + e) * vrel) / (1 / ma + 1 / mb);
          ka.vx += (J / ma) * nx; ka.vz += (J / ma) * nz;
          kb.vx -= (J / mb) * nx; kb.vz -= (J / mb) * nz;
          // star-power-like: a boosting heavy kart bumps lighter ones off-line
          const hard = -vrel;
          if (hard > 4) {
            const mx = (ka.x + kb.x) / 2;
            const mz = (ka.z + kb.z) / 2;
            audio.play('bump', this.volumeAt(mx, mz) * clamp(hard / 12, 0.3, 1));
            this.particles.burst(mx, ka.y + 0.5, mz, '#ffe0a0', 8, 5, 0.3, 0.3);
            for (const r of [a, b]) if (r.human >= 0) this.cams[r.human]?.addShake(clamp(hard / 30, 0.05, 0.35));
          }
          if (ka.drifting && hard > 8) ka.drifting = false;
          if (kb.drifting && hard > 8) kb.drifting = false;
        }
        this.physics.setKartPosition(ka.collider as never, ka.x, ka.y + ka.radius + 0.05, ka.z);
        this.physics.setKartPosition(kb.collider as never, kb.x, kb.y + kb.radius + 0.05, kb.z);
      }
    }
  }

  private updateStandings(): void {
    const cps = this.layout.checkpoints;
    const path = this.layout.path;
    for (const r of this.racers) {
      const t = r.tracker;
      const prev = cps[t.lastIndex]!;
      const next = cps[t.next]!;
      const span = mod(next.s - prev.s, path.length) || 1;
      const done = mod(r.s - prev.s, path.length);
      const prog = t.lap === 0 ? clamp(1 - Math.abs(path.delta(r.s, cps[0]!.s)) / 60, 0, 0.99) : done / span;
      r.score = raceScore(t, done > span + 40 ? 0 : prog);
    }
    const sorted = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.score - a.score;
    });
    sorted.forEach((r, i) => {
      const before = this.lastPositions.get(r.id);
      r.position = i + 1;
      if (before !== undefined && before !== r.position && r.human >= 0 && !r.finished && this.time > 3) {
        if (r.position < before) audio.play('select', 0.35);
      }
      this.lastPositions.set(r.id, r.position);
    });
  }

  private handleItemEvents(): void {
    const evs = this.items.events;
    for (const e of evs) this.onItemEvent(e);
    evs.length = 0;
  }

  private onItemEvent(e: ItemEvent): void {
    const vol = this.volumeAt(e.x, e.z);
    const owner = this.racers[e.racer];
    const sfx: Partial<Record<ItemEvent['type'], Sfx>> = {
      pickup: 'item', capsule: 'capsule', explosion: 'explosion', zap: 'zap', shockwave: 'shockwave', slime: 'slime',
      oil: 'oil', rocket: 'rocket', throw: 'throw', shield: 'shield', ghost: 'ghost', magnet: 'magnet', turbo: 'boost', blocked: 'shield',
    };
    const s = sfx[e.type];
    if (s) audio.play(s, e.type === 'capsule' || e.type === 'pickup' ? (owner?.human ?? -1) >= 0 ? 0.9 : vol * 0.4 : vol);
    if (e.type === 'explosion') for (const c of this.cams) c.addShake(clamp(vol, 0, 1) * 0.7);
    if (e.type === 'hit') {
      const target = this.racers[e.target];
      if (target) {
        audio.play('hit', vol);
        target.visual?.rig?.triggerHit();
        this.voice(target, 'hurt');
        if (owner && owner !== target) this.voice(owner, 'happy');
        if (target.human >= 0) {
          this.view.message(target.human, `HIT BY ${owner?.character.name.toUpperCase() ?? '???'}`, 'warn');
          this.cams[target.human]?.addShake(0.5);
        }
        if (owner && owner.human >= 0 && owner !== target) this.view.message(owner.human, `HIT ${target.character.name.toUpperCase()}!`, 'good');
      }
    }
    if (e.type === 'got' && owner && owner.human >= 0) audio.play('select', 0.6);
  }

  private handleHazardEvents(): void {
    for (const e of this.hazards.events) {
      const vol = this.volumeAt(e.x, e.z);
      if (e.type === 'stomp') {
        audio.play('bump', vol * 0.8, 0, 0.5);
        for (let i = 0; i < this.humans.length; i++) {
          const k = this.humans[i]!.kart;
          const d = Math.hypot(k.x - e.x, k.z - e.z);
          if (d < 40) this.cams[i]!.addShake((1 - d / 40) * 0.25);
        }
      } else if (e.type === 'erupt') audio.play('explosion', vol * 0.7, 0, 0.7);
      else if (e.type === 'impact') audio.play('explosion', vol * e.strength);
      else if (e.type === 'bounce') audio.play('bump', vol, 0, 1.6);
      else if (e.type === 'crumble') audio.play('land', vol * 0.6, 0, 0.6);
      else if (e.type === 'hit') {
        audio.play('hit', vol);
        const r = this.racers.find((x) => Math.hypot(x.kart.x - e.x, x.kart.z - e.z) < 0.01);
        if (r) {
          r.visual?.rig?.triggerHit();
          this.voice(r, 'hurt');
          if (r.human >= 0) this.cams[r.human]?.addShake(0.45);
        }
      }
    }
    this.hazards.events.length = 0;
  }

  private voice(r: Racer, mood: 'happy' | 'angry' | 'hurt'): void {
    const last = this.voiceCooldown.get(r.id) ?? -10;
    if (this.clock - last < 2) return;
    this.voiceCooldown.set(r.id, this.clock);
    const vol = this.volumeAt(r.kart.x, r.kart.z);
    if (vol < 0.15) return;
    const v = r.character.voice;
    audio.voice(v.pitch, v.formant, v.speed, mood, vol);
  }

  /** Distance attenuation to the nearest human camera. */
  private volumeAt(x: number, z: number): number {
    let best = Infinity;
    for (const c of this.cams) {
      const p = c.camera.position;
      best = Math.min(best, Math.hypot(p.x - x, p.z - z));
    }
    if (!Number.isFinite(best)) return 1;
    return clamp(1.15 - best / 90, 0, 1);
  }

  private finishRace(): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    // unfinished racers get an estimated time from their remaining distance
    const path = this.layout.path;
    const rows: RaceResultRow[] = this.racers.map((r) => {
      let time = r.finishTime;
      let estimated = false;
      if (!r.finished) {
        const lapsLeft = r.tracker.totalLaps - Math.max(1, r.tracker.lap);
        const remaining = mod(-r.s, path.length) + lapsLeft * path.length;
        const avg = Math.max(12, r.kart.stats.topSpeed * 0.8 * r.kart.speedScale);
        time = this.time + remaining / avg;
        estimated = true;
      }
      return {
        racerId: r.id, characterId: r.character.id, name: r.character.name, human: r.human, position: 0,
        time, bestLap: Number.isFinite(r.bestLap) ? r.bestLap : 0, estimated, hits: r.hitsTaken,
      };
    });
    rows.sort((a, b) => a.time - b.time);
    rows.forEach((row, i) => (row.position = i + 1));
    let ghost: GhostData | null = null;
    if (this.ghostRec && this.humans[0]?.finished) ghost = this.ghostRec.finish(this.humans[0].finishTime);
    this.result = { config: this.config, rows, ghost };
    audio.silenceEngines();
    this.onFinish?.(this.result);
    void this.finishOrder;
  }

  enableAutopilot(): void {
    this.autopilot = true;
    for (const h of this.humans) if (!h.ai) h.ai = new AIDriver(h, this.layout, 'hard', createRng(h.id + 99));
  }

  /** Abort early (quit from pause). */
  get finishedResult(): RaceResult | null {
    return this.result;
  }

  // ───────────────────────── render ─────────────────────────

  private render(dt: number, alpha: number): void {
    const time = this.clock;
    this.track.update(time);
    for (const r of this.racers) {
      r.visual?.update(r.kart, dt, alpha, time);
      if (dt > 0) this.effects(r, dt);
    }
    if (this.ghostVisual && this.ghostKart) this.ghostVisual.update(this.ghostKart, dt, alpha, time);
    this.particles.update(dt);
    this.ambient(dt);

    // cameras
    const humans = this.humans;
    for (let i = 0; i < humans.length; i++) {
      const h = humans[i]!;
      const cam = this.cams[i]!;
      if (this.phase === 'intro') this.introCamera(cam, i);
      else if (this.phase === 'outro' || this.phase === 'done' || h.finished) this.outroCamera(cam, h, dt);
      else cam.update(h.kart, dt, h.input.lookBack, h.visual?.root.position);
    }
    // sun shadow follows the first player
    const focus = humans[0]?.visual?.root.position ?? tmpV.set(0, 0, 0);
    const sd = this.theme.sunDir;
    this.sun.position.set(focus.x + sd[0] * 120, focus.y + sd[1] * 120, focus.z + sd[2] * 120);
    this.sun.target.position.copy(focus);
    this.sky.follow(this.cams[0]!.camera.position);

    this.audioFrame();
    this.hudFrame();

    // draw
    if (this.cams.length === 1) {
      const h = humans[0]!;
      const k = h.kart;
      const boosting = k.boostTime > 0 || k.nitroActive;
      const sp = clamp((Math.abs(k.speed) - 18) / 30, 0, 1);
      this.gfx.setSpeedEffect(this.phase === 'race' ? (boosting ? 0.55 : 0) + sp * 0.35 : 0, k.nitroActive ? 1 : 0);
      this.gfx.render(this.scene, this.cams[0]!.camera);
    } else {
      const vps: Viewport[] = [
        { x: 0, y: 0.5, w: 1, h: 0.5 },
        { x: 0, y: 0, w: 1, h: 0.5 },
      ];
      this.gfx.renderViewports(this.scene, this.cams.map((c, i) => ({ camera: c.camera, vp: vps[i]! })));
    }
  }

  private introCamera(cam: ChaseCamera, i: number): void {
    const t = this.phaseTime;
    const g = this.layout.gridSlot(3);
    const k = clamp(t / 4.2, 0, 1);
    const e = k * k * (3 - 2 * k);
    const ang = g.heading + Math.PI * 0.85 - e * Math.PI * 0.95 + i * 0.4;
    const rad = lerp(34, 12, e);
    const h = lerp(16, 4, e);
    cam.set(g.x + Math.sin(ang) * rad, g.y + h, g.z + Math.cos(ang) * rad, g.x, g.y + 1, g.z, 55);
  }

  private outroCamera(cam: ChaseCamera, h: Racer, _dt: number): void {
    const p = h.visual?.root.position ?? tmpV2.set(h.kart.x, h.kart.y, h.kart.z);
    const ang = this.clock * 0.35 + h.id;
    cam.set(p.x + Math.sin(ang) * 7.5, p.y + 2.6, p.z + Math.cos(ang) * 7.5, p.x, p.y + 0.9, p.z, 52);
    cam.handOver();
  }

  /** Particles, skid marks per kart (visual only). */
  private effects(r: Racer, dt: number): void {
    const k = r.kart;
    const v = r.visual;
    if (!v || r.respawn > 0.5) return;
    // skip detailed FX for karts far from every camera
    let near = false;
    for (const c of this.cams) {
      const p = c.camera.position;
      if ((p.x - k.x) ** 2 + (p.z - k.z) ** 2 < 130 * 130) near = true;
    }
    const sliding = k.grounded && (k.drifting || k.slipTime > 0 || (k.surface === 'ice' && Math.abs(k.lastSteer) > 0.5 && k.speed > 12));
    for (let w = 0; w < v.rearWheels.length && w < 2; w++) {
      const id = r.id * 2 + w;
      if (sliding && near) {
        v.toWorld(v.rearWheels[w]!, tmpV);
        this.skids.add(id, tmpV.x, tmpV.y, tmpV.z, Math.sin(k.heading), Math.cos(k.heading));
      } else this.skids.lift(id);
    }
    if (!near) return;
    const rate = dt * 60;
    if (k.drifting && k.grounded) {
      const col = DRIFT_COLORS[k.driftLevel]!;
      for (const wheel of v.rearWheels.slice(0, 2)) {
        v.toWorld(wheel, tmpV);
        if (k.driftLevel > 0) this.particles.glow.emit({ x: tmpV.x, y: tmpV.y + 0.15, z: tmpV.z, vy: 2.5, spread: 3, color: col, size: 0.28 + k.driftLevel * 0.06, life: 0.3, gravity: 9, count: Math.ceil(rate * (0.5 + k.driftLevel * 0.4)) });
        else if (Math.random() < 0.4 * rate) this.particles.smoke(tmpV.x, tmpV.y + 0.1, tmpV.z, '#d8d8d8', 0.6, 0.5);
      }
    }
    const boosting = k.boostTime > 0 || k.nitroActive;
    if (boosting) {
      const col = k.nitroActive ? '#45e6ff' : k.boostStarted === 'pad' ? '#ffb000' : '#ff7a2a';
      const bx = -Math.sin(k.heading) * 8;
      const bz = -Math.cos(k.heading) * 8;
      for (const ex of v.exhaust) {
        v.toWorld(ex, tmpV);
        this.particles.glow.emit({ x: tmpV.x, y: tmpV.y, z: tmpV.z, vx: bx + k.vx * 0.8, vy: 0.5, vz: bz + k.vz * 0.8, spread: 1.2, color: col, size: 0.55, life: 0.22, count: Math.ceil(rate) });
      }
    }
    if (k.grounded && k.surface === 'offroad' && Math.abs(k.speed) > 8 && Math.random() < 0.5 * rate) {
      const w = v.rearWheels[Math.random() < 0.5 ? 0 : 1] ?? v.rearWheels[0]!;
      v.toWorld(w, tmpV);
      this.particles.smoke(tmpV.x, tmpV.y + 0.2, tmpV.z, this.theme.terrain.near, 0.9, 0.7);
    }
    if (k.isSpinning && Math.random() < 0.5 * rate) this.particles.smoke(k.x, k.y + 0.6, k.z, '#777777', 1.1, 0.8);
    if (k.shockTime > 0 && Math.random() < 0.5 * rate) this.particles.glow.emit({ x: k.x, y: k.y + 0.8, z: k.z, spread: 3, color: '#ffe94a', size: 0.4, life: 0.15 });
    if (r.magnetTime > 0 && Math.random() < 0.5 * rate) this.particles.glow.emit({ x: k.x, y: k.y + 1.2, z: k.z, spread: 6, color: '#ff4fd8', size: 0.35, life: 0.4 });
  }

  /** Theme ambience particles around the camera (snow, ash, embers, leaves…). */
  private ambient(dt: number): void {
    const kind = this.theme.ambientParticles;
    if (kind === 'none' || dt <= 0) return;
    const c = this.cams[0]!.camera.position;
    const n = Math.random() < dt * 25 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      const x = c.x + (Math.random() - 0.5) * 60;
      const z = c.z + (Math.random() - 0.5) * 60;
      const y = c.y + Math.random() * 18 - 2;
      switch (kind) {
        case 'snow': this.particles.soft.emit({ x, y, z, vy: -2, vx: 0.6, spread: 0.8, color: '#ffffff', size: 0.25, life: 4 }); break;
        case 'ash': this.particles.soft.emit({ x, y, z, vy: -0.8, spread: 0.6, color: '#5a5050', size: 0.2, life: 4 }); break;
        case 'embers': this.particles.glow.emit({ x, y: y - 6, z, vy: 2.5, spread: 1, color: '#ff8a2a', size: 0.18, life: 2.5 }); break;
        case 'leaves': this.particles.soft.emit({ x, y, z, vy: -1.2, vx: 1.2, spread: 1, color: '#6fae3a', size: 0.25, life: 4 }); break;
        case 'sparkle': this.particles.glow.emit({ x, y, z, vy: 0.2, spread: 0.4, color: '#ffd1f4', size: 0.2, life: 1.6 }); break;
      }
    }
  }

  private audioFrame(): void {
    const racing = this.phase === 'race' || this.phase === 'countdown' || this.phase === 'outro';
    this.humans.forEach((h, i) => {
      const k = h.kart;
      const top = k.stats.topSpeed;
      const revving = this.phase === 'countdown' ? h.input.throttle : 0;
      audio.setEngine(i, racing ? clamp(Math.abs(k.speed) / top, 0, 1.2) + revving * 0.5 : 0.05, racing ? h.input.throttle : 0, k.drifting && k.grounded ? 1 : k.slipTime > 0 ? 0.6 : 0, k.driftLevel, k.boostTime > 0 || k.nitroActive, this.phase === 'intro' ? 0.3 : 1);
    });
    // nearest AI engine
    let nearest: Racer | null = null;
    let best = Infinity;
    const cp = this.cams[0]!.camera.position;
    for (const r of this.racers) {
      if (r.human >= 0) continue;
      const d = Math.hypot(r.kart.x - cp.x, r.kart.z - cp.z);
      if (d < best) { best = d; nearest = r; }
    }
    if (nearest) {
      const k = nearest.kart;
      audio.setEngine(this.humans.length, clamp(Math.abs(k.speed) / k.stats.topSpeed, 0, 1.2), nearest.input.throttle, k.drifting ? 1 : 0, k.driftLevel, k.boostTime > 0, racing ? clamp(1 - best / 45, 0, 0.7) : 0);
    }
  }

  private hudFrame(): void {
    for (const h of this.humans) {
      const k = h.kart;
      const t = h.tracker;
      const ww = h.wrongWay > 1.1;
      if (ww !== this.wrongWayShown[h.human]) {
        this.wrongWayShown[h.human] = ww;
        if (ww) audio.play('wrongway');
      }
      this.view.frame(h.human, {
        position: h.position,
        racers: this.racers.length,
        lap: Math.max(1, Math.min(t.totalLaps, t.lap)),
        laps: t.totalLaps,
        raceTime: h.finished ? h.finishTime : this.phase === 'race' || this.phase === 'outro' ? this.time : 0,
        lapTime: h.finished || t.lap === 0 ? 0 : this.time - t.lapStartTime,
        lastLap: t.lapTimes.length ? t.lapTimes[t.lapTimes.length - 1]! : null,
        bestLap: Number.isFinite(h.bestLap) ? h.bestLap : null,
        speedKmh: Math.abs(k.speed) * 3.6,
        nitro: k.nitro,
        nitroActive: k.nitroActive,
        item: h.rolling > 0 ? null : h.item,
        rolling: h.rolling > 0,
        itemCount: this.config.mode === 'timetrial' ? this.ttTurbos : h.item ? 1 : 0,
        driftLevel: k.driftLevel,
        drifting: k.drifting,
        driftCharge: k.driftCharge,
        wrongWay: ww,
        boosting: k.boostTime > 0 || k.nitroActive,
        finished: h.finished,
        shield: k.shieldTime > 0,
        ghost: k.ghostTime > 0,
        respawning: h.respawn > 0,
      });
    }
    const dots: MinimapDot[] = this.racers.map((r) => ({ x: r.kart.x, z: r.kart.z, color: r.character.colors.primary, human: r.human, position: r.position }));
    if (this.ghostKart) dots.push({ x: this.ghostKart.x, z: this.ghostKart.z, color: '#c9b8ff', human: -2, position: 0 });
    this.view.minimap(dots);
    const order = [...this.racers].sort((a, b) => a.position - b.position);
    this.view.standings(order.map((r) => ({ name: r.character.name, color: r.character.colors.primary, human: r.human, finished: r.finished })));
  }

  // ───────────────────────── lifecycle ─────────────────────────

  pause(on: boolean): void {
    this.paused = on;
    if (on) audio.silenceEngines();
  }

  dispose(): void {
    audio.stopEngines();
    audio.stopAmbience();
    for (const r of this.racers) r.visual?.dispose();
    this.ghostVisual?.dispose();
    this.track.dispose();
    this.hazards.dispose();
    this.items.dispose();
    this.particles.dispose();
    this.skids.dispose();
    this.sky.dispose();
    this.env?.dispose();
    this.physics.dispose();
    this.scene.clear();
  }

  /** For debugging / tests from the console. */
  get debug(): { racers: Racer[]; time: number; phase: Phase } {
    return { racers: this.racers, time: this.time, phase: this.phase };
  }
}

function ordinalShort(n: number): string {
  const s = ['TH', 'ST', 'ND', 'RD'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!);
}

export type { CharacterDef };
