import type { AudioEngine } from '../audio/AudioEngine';
import { MissionAudio } from '../audio/MissionAudio';
import type { Engine } from '../core/Engine';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { LevelDefinition } from '../game/mission/level';
import type { MissionEvent } from '../game/mission/MissionSimulation';
import { rateMission } from '../game/mission/rating';
import type { KnifeDefinition } from '../game/mission/knives';
import type { GameSession } from '../game/GameSession';
import { MissionInput } from '../input/MissionInput';
import type { QualityManager } from '../rendering/QualityManager';
import type { GameScene } from '../scenes/GameScene';
import { MissionScene } from '../scenes/mission/MissionScene';
import type { SettingsStore } from '../state/SettingsStore';
import { MissionHud } from '../ui/MissionHud';
import type { FullscreenService } from './FullscreenService';

export interface MissionRunnerDeps {
  engine: Engine;
  /** The app's single audio context (synthesised sound). */
  audio: AudioEngine;
  bus: EventBus<GameEvents>;
  settings: SettingsStore;
  /** Phase M5: loadout, mission records and rewards. */
  session: GameSession;
  quality: QualityManager;
  fullscreen: FullscreenService;
  /** Element the HUD is mounted in (the app root). */
  host: HTMLElement;
  /** Scene hosted again when the mission ends (kept alive meanwhile). */
  restoreScene: () => GameScene;
  /** Leave the mission screen (back to the missions list). */
  onExit: () => void;
}

/** Radians of look per pixel at sensitivity 1. */
const LOOK_RAD_PER_PX = 0.0032;

/**
 * Runs one mission at a time: creates the MissionScene, HUD and input, wires
 * pause/restart/exit and turns simulation events into feedback and bus events.
 */
export class MissionRunner {
  private scene: MissionScene | null = null;
  private hud: MissionHud | null = null;
  private input: MissionInput | null = null;
  private sound: MissionAudio | null = null;
  private level: LevelDefinition | null = null;
  private knife: KnifeDefinition | null = null;
  private started = false;
  private ended = false;
  /** Unique per deployment: the per-run reward key. */
  private runId = '';
  private enteredFullscreen = false;
  private resultTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: MissionRunnerDeps) {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
    });
  }

  get active(): boolean {
    return this.scene !== null;
  }

  /** The running scene (debugging / tests in the browser). */
  get current(): MissionScene | null {
    return this.scene;
  }

  start(level: LevelDefinition): void {
    if (this.scene) this.teardown(false);
    this.level = level;
    this.launch(level, false);
  }

  /** Leave the mission and host the restore scene again. */
  stop(): void {
    if (!this.scene) return;
    if (this.started && !this.ended) this.deps.bus.emit('MISSION_ENDED', { missionId: this.level!.id, outcome: 'abandoned', rank: null, time: this.scene.sim.stats.time });
    this.teardown(true);
    if (this.enteredFullscreen && this.deps.fullscreen.isActive) void this.deps.fullscreen.toggle();
    this.enteredFullscreen = false;
  }

  pause(): void {
    const s = this.scene;
    if (!s || !this.started || this.ended || s.paused) return;
    s.setPaused(true);
    this.input?.setEnabled(false);
    this.deps.audio.suspend();
    const st = this.deps.settings.get();
    const intel = (this.level?.intel ?? []).map((item) => ({ item, found: s.sim.intelFound.has(item.id) }));
    this.hud?.showPause({ bloodEffects: st.bloodEffects, visionCones: st.visionCones, radar: st.radar, lookSensitivity: st.lookSensitivity, cameraMotion: st.cameraMotion, soundVolume: st.soundVolume, ambienceVolume: st.ambienceVolume }, intel);
    this.deps.engine.invalidate(2);
  }

  private launch(level: LevelDefinition, replacingMission: boolean): void {
    const { engine, settings, quality } = this.deps;
    this.started = false;
    this.ended = false;
    // The loadout is read at each launch (the Operations armoury changes it).
    const loadout = this.deps.session.loadout();
    const knife = loadout.knife;
    this.knife = knife;
    this.runId = `${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffff).toString(36)}`;
    const scene: MissionScene = new MissionScene(engine.renderer.three, level, {
      textureSize: quality.preset.proceduralTextureSize,
      knife,
      finish: loadout.finish,
      visual: () => settings.get(),
      onEvent: (e) => this.onEvent(e),
      beforeUpdate: () => this.input?.read(scene.control),
      afterUpdate: (state) => {
        this.hud?.update(state);
        this.hud?.updateRadar(scene.sim, performance.now(), settings.get().radar);
        this.updateSound(scene, state.detection);
      },
    });
    this.scene = scene;
    this.sound = new MissionAudio(this.deps.audio, scene.soundSources());
    engine.setScene(scene, { disposePrevious: replacingMission });

    const gear = { finish: loadout.finish?.name ?? null, item: loadout.itemName, record: this.deps.session.missionRecord(level.id) ?? null };
    const hud = new MissionHud(this.deps.host, level, knife, gear, {
      onStart: () => this.begin(),
      onResume: () => this.resume(),
      onRestart: () => this.restart(),
      onExit: () => this.deps.onExit(),
      onPause: () => this.pause(),
      onFocus: () => this.toggleFocus(),
      onMove: (index) => this.chooseMove(index),
      onCarry: () => this.act(() => scene.toggleCarry()),
      onThrow: () => this.act(() => scene.throwDistraction()),
      onCrouch: () => {
        if (this.input) this.input.crouch = !this.input.crouch;
      },
      onSettings: (patch) => {
        settings.update(patch);
        engine.invalidate(2);
      },
    });
    this.hud = hud;
    this.input = new MissionInput(hud.surface, hud.joystickKnob, hud.joystickBase, {
      onLook: (dx, dy) => {
        const k = LOOK_RAD_PER_PX * settings.get().lookSensitivity;
        scene.addLook(-dx * k, -dy * k);
      },
      onAction: (action) => {
        if (action === 'pause') this.pause();
        else if (action === 'crouch') this.input!.crouch = !this.input!.crouch;
        else if (action === 'focus') this.toggleFocus();
        else if (action === 'carry') this.act(() => scene.toggleCarry());
        else if (action === 'throw') this.act(() => scene.throwDistraction());
        else if (action === 'inspect') {
          if (scene.inspectKnife()) this.sound?.inspect();
        }
        else if (scene.sim.status === 'focus') this.toggleFocus();
        else this.pause();
      },
      onMove: (index) => this.chooseMove(index),
      onPointerLockLost: () => this.pause(),
    });
    hud.update(scene.hudState);
    hud.showBriefing();
    engine.invalidate(3);
  }

  private begin(): void {
    if (!this.scene || !this.level) return;
    const coarse = matchMedia('(pointer: coarse)').matches;
    if (coarse && this.deps.fullscreen.isSupported && !this.deps.fullscreen.isActive) {
      void this.deps.fullscreen.toggle().then((ok) => {
        this.enteredFullscreen = ok;
        const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        orientation?.lock?.('landscape').catch(() => undefined);
      });
    }
    this.started = true;
    // The Deploy tap is the gesture that lets the browser start audio.
    this.sound?.start();
    this.sound?.draw();
    this.deps.session.recordMissionStart(this.level.id);
    this.deps.bus.emit('MISSION_STARTED', { missionId: this.level.id, knifeId: this.knife?.id ?? '' });
    this.resume();
  }

  private resume(): void {
    const s = this.scene;
    if (!s || this.ended) return;
    this.hud?.hidePanel();
    this.deps.audio.unlock();
    this.sound?.start();
    s.setPaused(false);
    this.input?.setEnabled(true);
    this.input?.requestPointerLock();
    this.deps.engine.invalidate(2);
  }

  private restart(): void {
    if (!this.level) return;
    const level = this.level;
    if (this.started && !this.ended && this.scene) this.deps.bus.emit('MISSION_ENDED', { missionId: level.id, outcome: 'abandoned', rank: null, time: this.scene.sim.stats.time });
    this.disposeUi();
    this.launch(level, true);
  }

  private act(fn: () => boolean): void {
    if (fn()) this.deps.engine.invalidate();
  }

  private toggleFocus(): void {
    if (!this.scene?.toggleFocus()) return;
    this.deps.engine.invalidate();
  }

  private chooseMove(index: number): void {
    if (!this.scene?.chooseMove(index)) return;
    this.deps.engine.invalidate();
  }

  /** Feed the frame to the mission's sound (presentation only). */
  private updateSound(scene: MissionScene, detection: number): void {
    const sound = this.sound;
    if (!sound) return;
    const sim = scene.sim;
    const visual = this.deps.settings.get();
    sound.update({
      time: sim.stats.time,
      player: sim.player,
      yaw: scene.look.yaw,
      npcs: sim.npcs,
      focus: sim.status === 'focus',
      detection: sim.status === 'playing' || sim.status === 'focus' ? detection : 0,
      reduceMotion: visual.reduceMotion,
    });
  }

  private onEvent(e: MissionEvent): void {
    this.sound?.onEvent(e);
    const hud = this.hud;
    const level = this.level;
    const scene = this.scene;
    if (!hud || !level || !scene) return;
    switch (e.type) {
      case 'spotted':
        hud.notify(scene.sim.npc(e.npcId)?.role === 'target' ? 'The target noticed something' : 'A guard noticed you', 'warn');
        break;
      case 'heard':
        hud.notify('A guard heard you', 'warn');
        break;
      case 'body-found':
        hud.notify('A body was discovered', 'warn');
        break;
      case 'focus-open':
        if (e.counter) hud.flash('neutral');
        break;
      case 'alarm':
        hud.notify('Alarm! Break line of sight and hide', 'warn');
        break;
      case 'phase':
        if (e.phase === 'caution') hud.notify('Caution: guards are on edge', 'warn');
        else if (e.phase === 'normal') hud.notify('Back to normal', 'ok');
        this.deps.bus.emit('MISSION_PHASE_CHANGED', { missionId: level.id, phase: e.phase });
        break;
      case 'radio-missed':
        hud.notify('A guard missed a radio check-in', 'warn');
        break;
      case 'body-hidden':
        hud.notify('Body hidden', 'ok');
        break;
      case 'intel': {
        const item = level.intel?.find((i) => i.id === e.id);
        hud.notify(item?.revealsRoutine ? `Intel: ${e.title} — routine marked` : `Intel: ${e.title}`, 'ok');
        this.deps.bus.emit('MISSION_INTEL_FOUND', { missionId: level.id, intelId: e.id });
        break;
      }
      case 'door':
        hud.notify(`${e.name} unlocked`, 'ok');
        break;
      case 'takedown-impact': {
        const blood = e.outcome === 'eliminate' && this.deps.settings.get().bloodEffects;
        hud.flash(blood ? 'blood' : 'neutral');
        if (e.outcome === 'disarm') hud.notify('Weapon taken — act before the guard recovers', 'warn');
        this.deps.bus.emit('TAKEDOWN_PERFORMED', { missionId: level.id, npcId: e.npcId, kind: e.outcome, knifeId: this.knife?.id ?? '', moveId: e.moveId, target: e.target });
        break;
      }
      case 'objective':
        if (e.id === 'target') hud.notify('Target eliminated — reach the extraction zone', 'ok');
        break;
      case 'complete':
      case 'failed': {
        this.ended = true;
        this.input?.setEnabled(false);
        const completed = e.type === 'complete';
        const rating = rateMission(scene.sim.stats, completed, scene.sim.targets.length, level.intel?.length ?? 0);
        const stats = { ...scene.sim.stats };
        this.deps.bus.emit('MISSION_ENDED', { missionId: level.id, outcome: completed ? 'complete' : 'failed', rank: rating.rank, time: stats.time });
        // Saved results and rewards (idempotent ledger keys; failed runs pay nothing).
        const summary = this.deps.session.recordMissionResult({
          missionId: level.id,
          completed,
          rank: rating.rank,
          score: rating.score,
          time: stats.time,
          intelIds: [...scene.sim.intelFound],
          knifeId: this.knife?.id ?? '',
          runId: this.runId,
          completion: level.reward,
        });
        clearTimeout(this.resultTimer);
        this.resultTimer = setTimeout(() => this.hud?.showResults({ completed, reason: e.type === 'failed' ? e.reason : '', rating, stats, summary }), completed ? 400 : 900);
        break;
      }
      default:
        break;
    }
  }

  private disposeUi(): void {
    clearTimeout(this.resultTimer);
    this.sound?.dispose();
    this.sound = null;
    this.input?.dispose();
    this.hud?.dispose();
    this.input = null;
    this.hud = null;
  }

  private teardown(restore: boolean): void {
    this.disposeUi();
    this.deps.audio.suspend();
    if (restore) this.deps.engine.setScene(this.deps.restoreScene());
    else this.scene?.dispose();
    this.scene = null;
    this.started = false;
    this.ended = false;
  }
}
