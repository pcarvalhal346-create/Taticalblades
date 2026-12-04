import { EquirectangularReflectionMapping, Mesh, PerspectiveCamera, PMREMGenerator, Scene, Vector2, type DataTexture, type Material, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { hdriById } from '../../data/hdris';
import { clamp } from '../../game/mission/geometry';
import type { LevelDefinition } from '../../game/mission/level';
import { MissionSimulation, type MissionEvent, type PlayerControl } from '../../game/mission/MissionSimulation';
import type { KnifeDefinition, MoveContext, ResolvedMove } from '../../game/mission/knives';
import type { AlertPhase } from '../../game/mission/Npc';
import type { QualityPreset } from '../../rendering/QualityManager';
import type { GameScene } from '../GameScene';
import type { SoundSources } from '../../audio/MissionAudio';
import { FigureKit, NpcFigure } from './NpcFigure';
import { ImpactEffects } from './ImpactEffects';
import { MissionProps } from './MissionProps';
import { ThrowEffects } from './ThrowEffects';
import { MissionPost, type MissionPostOptions } from './MissionPost';
import { MissionWorld } from './MissionWorld';
import { CameraRig } from './CameraRig';
import { Viewmodel, type ViewmodelFinish } from './Viewmodel';
import { VisionCone } from './VisionCone';

export interface MissionVisualSettings {
  bloodEffects: boolean;
  visionCones: boolean;
  reduceMotion: boolean;
  /** Multiplier on look speed. */
  lookSensitivity: number;
  /** 0…1 head bob, breathing and sway (forced off by reduceMotion). */
  cameraMotion: number;
}

export interface MissionSceneOptions {
  textureSize: number;
  /** Equipped knife (moveset and viewmodel). */
  knife: KnifeDefinition;
  /** Phase M5: finish applied to the viewmodel knife. */
  finish?: ViewmodelFinish | null;
  visual: () => MissionVisualSettings;
  onEvent: (event: MissionEvent) => void;
  /** Called before each simulation step (input sampling). */
  beforeUpdate?: () => void;
  /** Called after each frame's update with the HUD state. */
  afterUpdate?: (hud: Readonly<MissionHudState>) => void;
}

/** What the HUD shows; produced every frame, cheap to compare. */
export interface MissionHudState {
  status: MissionSimulation['status'];
  detection: number;
  /** How the current candidate is approached, or null when there is none. */
  context: MoveContext | null;
  /** Usable moves on the current candidate. */
  moves: readonly ResolvedMove[];
  candidateIsTarget: boolean;
  candidateStunned: boolean;
  /** Focus time left (0…1 of the window); 0 when not in focus. */
  focus: number;
  /** The open focus is a counter window (the NPC has just detected the player). */
  counter: boolean;
  phase: AlertPhase;
  /** Seconds left in caution/alert. */
  phaseLeft: number;
  /** Seconds to the next radio check-in when a downed guard will be missed; −1 otherwise. */
  radio: number;
  /** Light level at the player (0…1). */
  light: number;
  throwables: number;
  /** Contextual body action, or null. */
  carry: 'carry' | 'drop' | 'hide' | null;
  targetDown: boolean;
  inExtraction: boolean;
  /** Intel collected / in the level (Phase M4). */
  intel: number;
  intelTotal: number;
  /** The target's current routine activity once intel revealed it ('' otherwise). */
  activity: string;
  /** Under a low obstacle: crouch forced. */
  lowClearance: boolean;
  time: number;
  crouched: boolean;
}

const EYE_STAND = 1.62;
const EYE_CROUCH = 1.02;
const PITCH_LIMIT = 1.35;
const NO_MOVES: readonly ResolvedMove[] = [];
/** FOV multiplier while in focus. */
const FOCUS_ZOOM = 0.86;
/** Night-sky environment strength (the sky itself is dark; this mostly drives reflections). */
const ENV_INTENSITY = 1.0;
const VIEWMODEL_ENV_INTENSITY = 8;
/** The HDRI is a real exposure (street lamps are bright); scaled to sit with the night world. */
const VIEWMODEL_HDRI_INTENSITY = 0.35;

/**
 * First-person stealth mission scene (Phases M1–M4). Owns a MissionSimulation and
 * presents it: grey-box world, NPC figures and view cones, the first-person
 * viewmodel, effects and camera. Gameplay rules live in the simulation.
 */
export class MissionScene implements GameScene {
  readonly id = 'mission';
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(70, 1, 0.05, 260);
  readonly sim: MissionSimulation;
  /** Mutated by the input layer each frame. */
  readonly control: PlayerControl;
  readonly look: { yaw: number; pitch: number };
  paused = true;

  private readonly world: MissionWorld;
  private readonly kit = new FigureKit();
  private readonly figures: NpcFigure[];
  private readonly cones: VisionCone[];
  private readonly viewmodel: Viewmodel;
  private readonly effects = new ImpactEffects();
  private readonly throwFx: ThrowEffects;
  private readonly props: MissionProps;
  private envTarget: WebGLRenderTarget | null = null;
  /** Licensed night HDRI for the knife's reflections; the CPU copy survives a context loss. */
  private hdriSource: DataTexture | null = null;
  private hdriTarget: WebGLRenderTarget | null = null;
  private disposed = false;
  /** MEDIUM/HIGH post-processing; built lazily, null on LOW. */
  private post: MissionPost | null = null;
  private postOptions: MissionPostOptions | null = null;
  private frameCount = 0;
  private readonly bufferSize = new Vector2();
  private shadowsEnabled: boolean | null = null;
  private readonly rig = new CameraRig();
  private shake = 0;
  private settleFrames = 2;
  private baseFov = 70;
  private focusZoom = 0;
  private readonly hud: MissionHudState = {
    status: 'playing',
    detection: 0,
    context: null,
    moves: NO_MOVES,
    candidateIsTarget: false,
    candidateStunned: false,
    focus: 0,
    counter: false,
    phase: 'normal',
    phaseLeft: 0,
    radio: -1,
    light: 1,
    throwables: 0,
    carry: null,
    targetDown: false,
    inExtraction: false,
    intel: 0,
    intelTotal: 0,
    activity: '',
    lowClearance: false,
    time: 0,
    crouched: false,
  };

  constructor(
    private readonly renderer: WebGLRenderer,
    readonly level: LevelDefinition,
    private readonly options: MissionSceneOptions,
  ) {
    this.scene.name = `Mission:${level.id}`;
    this.sim = new MissionSimulation(level, options.knife);
    this.viewmodel = new Viewmodel(options.knife, options.finish ?? null);
    this.throwFx = new ThrowEffects(this.sim.solids);
    this.look = { yaw: level.playerSpawn.yaw, pitch: -0.04 };
    this.control = { moveX: 0, moveY: 0, run: false, crouch: false, yaw: this.look.yaw };
    this.camera.rotation.order = 'YXZ';

    this.world = new MissionWorld(this.scene, level, options.textureSize);
    this.figures = this.sim.npcs.map((n) => {
      // Live solids too: falls keep clear of walls and closed doors.
      const f = new NpcFigure(this.kit, n, this.sim.solids);
      this.scene.add(f.root);
      return f;
    });
    this.cones = this.sim.npcs.map((n) => {
      // The simulation's live solids: a door that unlocks stops clipping the cones.
      const c = new VisionCone(n, this.sim.solids);
      this.scene.add(c.mesh);
      return c;
    });
    this.scene.add(this.effects.points, this.throwFx.root);
    // Licensed set dressing streams in after the level is up (decor only).
    this.props = new MissionProps(level.props ?? [], import.meta.env.BASE_URL, () => {
      this.settleFrames = Math.max(this.settleFrames, 2);
    });
    this.scene.add(this.props.root);
    void this.props.load();
    this.buildEnvironment();
    void this.loadReflectionHdri(level.reflectionHdri);
    this.syncCamera(0, 0);
  }

  /** Sound emitters of the level (lamps, steam, fans, sparks, water…). */
  soundSources(): SoundSources {
    return this.world.soundSources();
  }

  get hudState(): Readonly<MissionHudState> {
    return this.hud;
  }

  /** Apply a look delta in radians (already scaled by sensitivity). */
  addLook(dYaw: number, dPitch: number): void {
    if (this.paused || this.sim.status !== 'playing') return;
    this.look.yaw += dYaw;
    this.look.pitch = clamp(this.look.pitch + dPitch, -PITCH_LIMIT, PITCH_LIMIT);
  }

  /** Open focus on the current candidate, or close it when open. */
  toggleFocus(): boolean {
    if (this.paused) return false;
    if (this.sim.status === 'focus') {
      this.sim.closeFocus();
      return true;
    }
    return this.sim.openFocus();
  }

  /** Perform the candidate's move at this index (1–4 keys, focus cards). */
  chooseMove(index: number): boolean {
    if (this.paused) return false;
    const c = this.sim.takedownCandidate();
    const move = c?.moves[index];
    return move ? this.sim.chooseMove(move.id) : false;
  }

  /** Pick up / drop / hide a body. */
  toggleCarry(): boolean {
    return !this.paused && this.sim.toggleCarry();
  }

  /** Throw a distraction along the view. */
  throwDistraction(): boolean {
    return !this.paused && this.sim.throwDistraction();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.settleFrames = 2;
  }

  activate(): void {
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.needsUpdate = true;
    this.settleFrames = 2;
  }

  update(delta: number): boolean {
    const visual = this.options.visual();
    const sim = this.sim;
    const running = !this.paused && !sim.finished;
    if (running) {
      this.options.beforeUpdate?.();
      this.control.yaw = this.look.yaw;
      sim.step(delta, this.control);
      if (sim.takedown) {
        this.look.yaw = sim.player.yaw;
        this.look.pitch += (sim.takedown.move.pitch - this.look.pitch) * Math.min(1, delta * 6);
      } else this.look.yaw = sim.player.yaw;
    }
    for (const e of sim.drainEvents()) this.handleEvent(e, visual);

    // The world (figures, effects) runs slower during focus.
    const dt = running ? delta * sim.timeScale : 0;
    const zoomTarget = sim.status === 'focus' && !visual.reduceMotion ? 1 : 0;
    if (zoomTarget !== this.focusZoom) {
      this.focusZoom = running ? this.focusZoom + (zoomTarget - this.focusZoom) * Math.min(1, delta * 10) : zoomTarget;
      if (Math.abs(this.focusZoom - zoomTarget) < 0.01) this.focusZoom = zoomTarget;
    }
    const p = sim.player;
    for (const f of this.figures) {
      // A status icon right above the camera fills the view: hide it up close.
      f.near = Math.hypot(f.npc.x - p.x, f.npc.z - p.z) < 2.6;
      f.update(dt, sim.stats.time, visual.bloodEffects, visual.reduceMotion);
    }
    for (const c of this.cones) {
      c.mesh.visible = visual.visionCones;
      if (visual.visionCones) c.update(sim.phase);
    }
    this.effects.update(dt);
    this.throwFx.update(dt, sim.projectiles, visual.reduceMotion);
    this.props.update(sim.stats.time, this.camera, visual.reduceMotion);
    const doorMoving = this.world.update(running ? delta : 0, sim.stats.time, sim, visual.reduceMotion);
    this.world.extractionMaterial.opacity = sim.targetDown ? 0.75 + Math.sin(sim.stats.time * 3) * 0.2 : 0.3;
    const realDt = running ? delta : 0;
    this.syncCamera(realDt, visual.reduceMotion ? 0 : visual.cameraMotion);
    const td = sim.takedown;
    this.viewmodel.update(this.camera, realDt, sim.player.speed, sim.player.stance === 'crouch', td ? td.move : null, td?.t ?? 0, visual.reduceMotion, sim.status === 'focus', sim.player.gait === 'run');
    this.updateHud();
    this.options.afterUpdate?.(this.hud);

    if (this.settleFrames > 0) this.settleFrames--;
    return running || doorMoving || this.effects.active || this.throwFx.active || this.settleFrames > 0 || this.focusZoom !== zoomTarget;
  }

  renderFrame(renderer: WebGLRenderer): void {
    const info = renderer.info;
    info.autoReset = false;
    info.reset();
    renderer.getDrawingBufferSize(this.bufferSize);
    this.world.setViewport(this.bufferSize.y, this.camera.projectionMatrix.elements[5]);
    if (this.postOptions) {
      this.post ??= new MissionPost(renderer, this.scene, this.viewmodel.scene, this.camera, this.postOptions);
      if (!this.options.visual().reduceMotion) this.post.grainTime = ++this.frameCount * 0.016;
      this.post.render(renderer);
    } else {
      renderer.render(this.scene, this.camera);
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(this.viewmodel.scene, this.camera);
      renderer.autoClear = autoClear;
    }
    info.autoReset = true;
  }

  resize(width: number, height: number): void {
    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    // ~90° horizontal in landscape; capped vertical FOV in portrait.
    const vfov = (2 * Math.atan(Math.tan(Math.PI / 4) / aspect) * 180) / Math.PI;
    this.baseFov = clamp(vfov, 55, 78);
    this.camera.fov = this.baseFov * (1 + (FOCUS_ZOOM - 1) * this.focusZoom);
    this.camera.updateProjectionMatrix();
  }

  applyQuality(preset: QualityPreset): void {
    const moon = this.world.lights.moon;
    moon.castShadow = preset.shadows;
    const size = Math.min(preset.level === 'ultra' ? 4096 : 2048, preset.shadowMapSize * 2);
    if (moon.shadow.mapSize.x !== size) {
      moon.shadow.mapSize.set(size, size);
      moon.shadow.map?.dispose();
      moon.shadow.map = null;
    }
    this.world.setBakedMoonShadows(!preset.shadows);
    // Post chain only above LOW (fill rate is the limit on phones).
    const post: MissionPostOptions | null =
      preset.level === 'low' ? null : { samples: preset.antialias ? 4 : 0, bloomStrength: preset.level === 'medium' ? 0.26 : 0.32, ambientOcclusion: preset.level === 'ultra' };
    if (JSON.stringify(post) !== JSON.stringify(this.postOptions)) {
      this.post?.dispose();
      this.post = null;
      this.postOptions = post;
    }
    this.world.setLampLightCount(preset.level === 'low' ? 0 : preset.level === 'medium' ? 3 : this.level.lamps.length);
    if (this.shadowsEnabled !== null && this.shadowsEnabled !== preset.shadows) {
      this.scene.traverse((o) => {
        const m = o as Mesh;
        if (m.isMesh) for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as Material[]) mat.needsUpdate = true;
      });
    }
    this.shadowsEnabled = preset.shadows;
    this.renderer.shadowMap.needsUpdate = true;
    this.settleFrames = 2;
  }

  onContextRestored(): void {
    this.post?.dispose();
    this.post = null;
    this.envTarget?.dispose();
    this.envTarget = null;
    this.hdriTarget?.dispose();
    this.hdriTarget = null;
    this.buildEnvironment();
    this.renderer.shadowMap.needsUpdate = true;
  }

  dispose(): void {
    for (const f of this.figures) f.dispose();
    for (const c of this.cones) c.dispose();
    this.kit.dispose();
    this.effects.dispose();
    this.throwFx.dispose();
    this.props.dispose();
    this.viewmodel.dispose();
    this.world.dispose();
    this.envTarget?.dispose();
    this.envTarget = null;
    this.hdriTarget?.dispose();
    this.hdriTarget = null;
    this.hdriSource?.dispose();
    this.hdriSource = null;
    this.disposed = true;
    this.post?.dispose();
    this.post = null;
    this.scene.environment = null;
  }

  private buildEnvironment(): void {
    // Image-based light and reflections from the mission's own night sky.
    const pmrem = new PMREMGenerator(this.renderer);
    const env = this.world.environmentScene();
    this.envTarget = pmrem.fromScene(env.scene, 0, 0.1, 300);
    env.dispose();
    pmrem.dispose();
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = ENV_INTENSITY;
    this.applyViewmodelEnvironment();
  }

  /** The knife reflects the licensed HDRI when it is ready, else the procedural night sky. */
  private applyViewmodelEnvironment(): void {
    if (this.hdriSource && !this.hdriTarget) {
      const pmrem = new PMREMGenerator(this.renderer);
      this.hdriTarget = pmrem.fromEquirectangular(this.hdriSource);
      pmrem.dispose();
      this.hdriSource.dispose(); // GPU copy only; the pixels stay for a context restore
    }
    if (this.hdriTarget) this.viewmodel.setEnvironment(this.hdriTarget.texture, VIEWMODEL_HDRI_INTENSITY);
    else if (this.envTarget) this.viewmodel.setEnvironment(this.envTarget.texture, VIEWMODEL_ENV_INTENSITY);
  }

  private async loadReflectionHdri(id: string | undefined): Promise<void> {
    const hdri = hdriById(id);
    if (!hdri) return;
    try {
      const texture = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}${hdri.path}`);
      if (this.disposed) {
        texture.dispose();
        return;
      }
      texture.mapping = EquirectangularReflectionMapping;
      this.hdriSource = texture;
      this.applyViewmodelEnvironment();
      this.settleFrames = Math.max(this.settleFrames, 2);
    } catch (error) {
      console.warn(`[Mission] reflection HDRI "${hdri.path}" unavailable, keeping the procedural sky`, error);
    }
  }

  private handleEvent(e: MissionEvent, visual: MissionVisualSettings): void {
    if (e.type === 'takedown-impact') {
      const npc = this.sim.npc(e.npcId);
      if (npc && visual.bloodEffects && e.outcome === 'eliminate') {
        // Spray away from the player.
        const p = this.sim.player;
        const len = Math.hypot(npc.x - p.x, npc.z - p.z) || 1;
        const height = this.sim.takedown?.move.zone === 'low' ? 0.6 : 1.45;
        this.effects.burst(npc.x, height, npc.z, ((npc.x - p.x) / len) * 0.8, ((npc.z - p.z) / len) * 0.8);
      }
      if (!visual.reduceMotion) this.shake = 0.22;
    }
    if (e.type === 'distraction') this.throwFx.ring(e.x, e.z, e.radius);
    this.options.onEvent(e);
  }

  /** Turn the knife over in the hand (visual only; ignored while acting). */
  inspectKnife(): boolean {
    if (this.sim.status !== 'playing' || this.sim.takedown) return false;
    return this.viewmodel.inspect();
  }

  private syncCamera(dt: number, motion: number): void {
    const p = this.sim.player;
    const o = this.rig.update({
      dt,
      x: p.x,
      z: p.z,
      yaw: this.look.yaw,
      speed: p.speed,
      running: p.gait === 'run',
      eyeTarget: p.stance === 'crouch' ? EYE_CROUCH : EYE_STAND,
      motion,
    });
    let y = o.eyeY;
    let shakeX = 0;
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const s = this.shake * 0.05;
      shakeX = Math.sin(this.shake * 90) * s;
      y += Math.cos(this.shake * 70) * s;
    }
    // Sideways sway along the view's right vector.
    const rx = Math.cos(this.look.yaw);
    const rz = -Math.sin(this.look.yaw);
    this.camera.position.set(p.x + rx * o.side, y, p.z + rz * o.side);
    this.camera.rotation.set(this.look.pitch + o.pitch + shakeX * 0.4, this.look.yaw, o.roll);
    const fov = this.baseFov * (1 + (FOCUS_ZOOM - 1) * this.focusZoom) * o.fovScale;
    if (Math.abs(fov - this.camera.fov) > 1e-3) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }

  private updateHud(): void {
    const sim = this.sim;
    const h = this.hud;
    const c = sim.takedownCandidate();
    h.status = sim.status;
    h.detection = sim.maxDetection();
    h.context = c ? c.context : null;
    h.moves = c ? c.moves : NO_MOVES;
    h.candidateIsTarget = c?.npc.role === 'target';
    h.candidateStunned = c?.npc.stunned ?? false;
    h.focus = sim.focus ? Math.max(0, sim.focus.left / sim.focus.total) : 0;
    h.counter = sim.focus?.counter ?? false;
    h.phase = sim.phase;
    h.phaseLeft = sim.phaseLeft;
    h.radio = sim.radioPending ? sim.radioLeft : -1;
    h.light = sim.player.light;
    h.throwables = sim.throwables;
    h.carry = sim.status !== 'playing' ? null : sim.carrying ? (sim.hideSpotHere() ? 'hide' : 'drop') : sim.carryCandidate() ? 'carry' : null;
    h.targetDown = sim.targetDown;
    h.intel = sim.stats.intel;
    h.intelTotal = this.level.intel?.length ?? 0;
    h.activity = '';
    for (const t of sim.targets) {
      if (!sim.revealedRoutines.has(t.id) || !t.active) continue;
      const stop = t.routineStop;
      if (stop?.label) h.activity = `${stop.arrived ? 'Now' : 'Next'}: ${stop.label}`;
    }
    h.lowClearance = sim.player.lowClearance;
    h.inExtraction = sim.inExtraction();
    h.time = sim.stats.time;
    h.crouched = sim.player.stance === 'crouch';
  }
}
