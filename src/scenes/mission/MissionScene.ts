import { Mesh, PerspectiveCamera, PMREMGenerator, Scene, type Material, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { clamp, forwardX, forwardZ } from '../../game/mission/geometry';
import type { LevelDefinition } from '../../game/mission/level';
import { MissionSimulation, type MissionEvent, type PlayerControl } from '../../game/mission/MissionSimulation';
import { TAKEDOWNS, type TakedownKind } from '../../game/mission/takedowns';
import type { QualityPreset } from '../../rendering/QualityManager';
import type { GameScene } from '../GameScene';
import { FigureKit, NpcFigure } from './NpcFigure';
import { ImpactEffects } from './ImpactEffects';
import { MissionWorld } from './MissionWorld';
import { Viewmodel } from './Viewmodel';
import { VisionCone } from './VisionCone';

export interface MissionVisualSettings {
  bloodEffects: boolean;
  visionCones: boolean;
  reduceMotion: boolean;
  /** Multiplier on look speed. */
  lookSensitivity: number;
}

export interface MissionSceneOptions {
  textureSize: number;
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
  takedown: readonly TakedownKind[];
  candidateIsTarget: boolean;
  targetDown: boolean;
  inExtraction: boolean;
  time: number;
  crouched: boolean;
}

const EYE_STAND = 1.62;
const EYE_CROUCH = 1.02;
const PITCH_LIMIT = 1.35;
const NO_KINDS: readonly TakedownKind[] = [];

/**
 * First-person stealth mission scene (Phase M1). Owns a MissionSimulation and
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
  private readonly viewmodel = new Viewmodel();
  private readonly effects = new ImpactEffects();
  private envTarget: WebGLRenderTarget | null = null;
  private shadowsEnabled: boolean | null = null;
  private eye = EYE_STAND;
  private bobPhase = 0;
  private bob = 0;
  private shake = 0;
  private settleFrames = 2;
  private readonly hud: MissionHudState = { status: 'playing', detection: 0, takedown: NO_KINDS, candidateIsTarget: false, targetDown: false, inExtraction: false, time: 0, crouched: false };

  constructor(
    private readonly renderer: WebGLRenderer,
    readonly level: LevelDefinition,
    private readonly options: MissionSceneOptions,
  ) {
    this.scene.name = `Mission:${level.id}`;
    this.sim = new MissionSimulation(level);
    this.look = { yaw: level.playerSpawn.yaw, pitch: -0.04 };
    this.control = { moveX: 0, moveY: 0, run: false, crouch: false, yaw: this.look.yaw };
    this.camera.rotation.order = 'YXZ';

    this.world = new MissionWorld(this.scene, level, options.textureSize);
    this.figures = this.sim.npcs.map((n) => {
      const f = new NpcFigure(this.kit, n);
      this.scene.add(f.root);
      return f;
    });
    this.cones = this.sim.npcs.map((n) => {
      const c = new VisionCone(n, level.obstacles);
      this.scene.add(c.mesh);
      return c;
    });
    this.scene.add(this.effects.points);
    this.buildEnvironment();
    this.syncCamera(0);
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

  takedown(kind: TakedownKind): boolean {
    if (this.paused) return false;
    return this.sim.beginTakedown(kind);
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
      if (sim.status === 'takedown') {
        this.look.yaw = sim.player.yaw;
        this.look.pitch += (-0.16 - this.look.pitch) * Math.min(1, delta * 6);
      } else if (sim.status === 'playing') this.look.yaw = sim.player.yaw;
    }
    for (const e of sim.drainEvents()) this.handleEvent(e, visual);

    const dt = running ? delta : 0;
    for (const f of this.figures) f.update(dt, sim.stats.time, visual.bloodEffects, visual.reduceMotion);
    for (const c of this.cones) {
      c.mesh.visible = visual.visionCones;
      if (visual.visionCones) c.update();
    }
    this.effects.update(dt);
    this.world.extractionMaterial.opacity = sim.targetDown ? 0.75 + Math.sin(sim.stats.time * 3) * 0.2 : 0.3;
    this.syncCamera(dt, visual.reduceMotion);
    const td = sim.takedown;
    this.viewmodel.update(this.camera, dt, sim.player.speed, sim.player.stance === 'crouch', td ? TAKEDOWNS[td.kind].keys : null, td?.t ?? 0, visual.reduceMotion);
    this.updateHud();
    this.options.afterUpdate?.(this.hud);

    if (this.settleFrames > 0) this.settleFrames--;
    return running || this.effects.active || this.settleFrames > 0;
  }

  renderFrame(renderer: WebGLRenderer): void {
    const info = renderer.info;
    info.autoReset = false;
    info.reset();
    renderer.render(this.scene, this.camera);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.viewmodel.scene, this.camera);
    renderer.autoClear = autoClear;
    info.autoReset = true;
  }

  resize(width: number, height: number): void {
    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    // ~90° horizontal in landscape; capped vertical FOV in portrait.
    const vfov = (2 * Math.atan(Math.tan(Math.PI / 4) / aspect) * 180) / Math.PI;
    this.camera.fov = clamp(vfov, 55, 78);
    this.camera.updateProjectionMatrix();
  }

  applyQuality(preset: QualityPreset): void {
    const moon = this.world.lights.moon;
    moon.castShadow = preset.shadows;
    const size = Math.min(2048, preset.shadowMapSize * 2);
    if (moon.shadow.mapSize.x !== size) {
      moon.shadow.mapSize.set(size, size);
      moon.shadow.map?.dispose();
      moon.shadow.map = null;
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
    this.envTarget?.dispose();
    this.envTarget = null;
    this.buildEnvironment();
    this.renderer.shadowMap.needsUpdate = true;
  }

  dispose(): void {
    for (const f of this.figures) f.dispose();
    for (const c of this.cones) c.dispose();
    this.kit.dispose();
    this.effects.dispose();
    this.viewmodel.dispose();
    this.world.dispose();
    this.envTarget?.dispose();
    this.envTarget = null;
    this.scene.environment = null;
  }

  private buildEnvironment(): void {
    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.22;
    this.viewmodel.setEnvironment(this.envTarget.texture, 0.6);
  }

  private handleEvent(e: MissionEvent, visual: MissionVisualSettings): void {
    if (e.type === 'takedown-impact') {
      const npc = this.sim.npc(e.npcId);
      const choreo = TAKEDOWNS[e.kind];
      if (npc && visual.bloodEffects && choreo.bloodEffects) {
        this.effects.burst(npc.x, 1.45, npc.z, forwardX(npc.yaw) * 0.8, forwardZ(npc.yaw) * 0.8);
      }
      if (!visual.reduceMotion) this.shake = 0.22;
    }
    this.options.onEvent(e);
  }

  private syncCamera(dt: number, reduceMotion = false): void {
    const p = this.sim.player;
    const targetEye = p.stance === 'crouch' ? EYE_CROUCH : EYE_STAND;
    this.eye += (targetEye - this.eye) * Math.min(1, dt * 9);
    const moving = p.speed > 0.1 && !reduceMotion;
    this.bob += ((moving ? Math.min(1, p.speed / 3) : 0) - this.bob) * Math.min(1, dt * 6);
    this.bobPhase += dt * (2 + p.speed * 2.6);
    let y = this.eye + Math.sin(this.bobPhase * 2) * 0.022 * this.bob;
    let shakeX = 0;
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const s = this.shake * 0.05;
      shakeX = Math.sin(this.shake * 90) * s;
      y += Math.cos(this.shake * 70) * s;
    }
    this.camera.position.set(p.x, y, p.z);
    this.camera.rotation.set(this.look.pitch + shakeX * 0.4, this.look.yaw, 0);
    this.camera.updateMatrixWorld();
  }

  private updateHud(): void {
    const sim = this.sim;
    const h = this.hud;
    const c = sim.takedownCandidate();
    h.status = sim.status;
    h.detection = sim.maxDetection();
    h.takedown = c ? c.kinds : NO_KINDS;
    h.candidateIsTarget = c?.npc.role === 'target';
    h.targetDown = sim.targetDown;
    h.inExtraction = sim.inExtraction();
    h.time = sim.stats.time;
    h.crouched = sim.player.stance === 'crouch';
  }
}
