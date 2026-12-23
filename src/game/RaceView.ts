import { Group, Vector3 } from 'three';
import type { Quality } from '../config/quality';
import type { CameraController } from '../camera/CameraController';
import { clamp01, damp } from '../core/math';
import { ParticleSystem } from '../fx/ParticleSystem';
import { SpeedLines } from '../fx/SpeedLines';
import { TrailSystem } from '../fx/TrailSystem';
import type { Look, Simulation } from '../race/Simulation';
import { BikeView } from '../vehicle/BikeView';
import { RaceMarkers } from '../world/RaceMarkers';
import { TrafficView } from '../world/TrafficView';
import type { World3D } from '../world/World3D';

/** Camada visual de uma corrida: lê a simulação e traduz eventos em efeitos. */
export class RaceView {
  readonly group = new Group();
  readonly bikes: BikeView[];
  private readonly traffic: TrafficView;
  private readonly markers: RaceMarkers;
  private readonly particles: ParticleSystem;
  private readonly trails: TrailSystem;
  private readonly lines: SpeedLines;
  private readonly focus = new Vector3(); private readonly ahead = new Vector3();
  private lineK = 0;
  private emitAcc = 0;

  constructor(readonly sim: Simulation, private readonly world: World3D, look: Look, q: Quality) {
    const looks: Look[] = [look, ...sim.rivals.map((r) => ({ variant: r.variant, paint: r.paint }))];
    this.bikes = looks.map((l) => new BikeView(l.variant, l.paint, world.surface, q.lod));
    // Preparado antes da partida para não haver soluços quando os rivais se afastam.
    for (const r of sim.racers) { const b = this.bikes[r.id]!; b.update(r, 0, null); b.bakeFar(); }
    this.traffic = new TrafficView(sim.track, sim.traffic, world.surface);
    this.markers = new RaceMarkers(sim, world.surface);
    this.particles = new ParticleSystem(q.particles);
    this.trails = new TrailSystem(looks.length, looks.map((l) => l.paint.trail));
    this.lines = new SpeedLines(q.speedLines);
    this.group.add(...this.bikes.map((b) => b.root), this.traffic.group, this.markers.group, this.particles.group, this.trails.mesh, this.lines.mesh);
    world.scene.add(this.group);
    this.bind();
  }

  private bind(): void {
    const { events } = this.sim;
    const P = this.particles;
    events.on('hit', ({ attacker: a, target: t, blocked, kind }) => {
      P.impact((a.x + t.x) / 2, t.y + (kind === 'kick' ? 0.75 : 1.15), (a.z + t.z) / 2, t.vx, t.vz, blocked ? 0x7fdcff : 0xffd27a);
    });
    events.on('takedown', ({ target: t }) => {
      P.impact(t.x, t.y + 1, t.z, t.vx, t.vz, 0xff6a3a);
      P.sparks(t.x, t.y + 0.4, t.z, t.vx, t.vz, 40);
    });
    events.on('crash', ({ racer: r }) => { P.burst(r.x, r.y + 0.2, r.z, r.vx, r.vz, 22, 0xcdbfa8); P.sparks(r.x, r.y + 0.3, r.z, r.vx, r.vz, 34); });
    events.on('respawn', ({ racer: r }) => this.bikes[r.id]!.resetPose());
    events.on('barrier', ({ racer: r, impact, side }) => {
      const cos = Math.cos(r.yaw), sin = Math.sin(r.yaw);
      P.sparks(r.x - cos * side * 0.55, r.y + 0.45, r.z + sin * side * 0.55, r.vx, r.vz, 3 + impact);
    });
    events.on('bump', ({ racer: r, impact }) => P.sparks(r.x, r.y + 0.6, r.z, r.vx, r.vz, 4 + impact * 0.5));
    events.on('land', ({ racer: r, impact }) => P.burst(r.x, r.y + 0.05, r.z, r.vx, r.vz, Math.min(16, 3 + impact), 0xcbb594));
    events.on('nitro', ({ racer: r, level }) => {
      const b = this.bikes[r.id]!;
      P.impact(b.exhaustWorld.x, b.exhaustWorld.y, b.exhaustWorld.z, r.vx, r.vz, b.paint.trail);
      if (level === 2) P.sparks(b.exhaustWorld.x, b.exhaustWorld.y, b.exhaustWorld.z, r.vx, r.vz, 26, b.paint.trail);
    });
    events.on('pickup', ({ racer: r, def }) => P.sparks(r.x, r.y + 1, r.z, r.vx * 1.6, r.vz * 1.6, 16, def.kind === 'nitro' ? 0x35e0ff : 0xffc21a));
  }

  /** `lead` = tempo não simulado desde o último passo fixo, para movimento perfeitamente contínuo. */
  update(cam: CameraController, lead: number, dt: number, simDt: number, height: number, bars: boolean): void {
    const { sim, world } = this;
    const { player } = sim;
    cam.update(player, lead, dt, cam.camera.aspect);
    const eye = cam.camera.position;
    const hood = cam.mode === 'hood' && !cam.inCinematic;
    for (const r of sim.racers) {
      const blink = r.invulnerable > 0 && !r.crashed && Math.sin(r.invulnerable * 34) > 0.35;
      // Em primeira pessoa fica só a mota: o corpo do piloto taparia a estrada.
      this.bikes[r.id]!.rider.root.visible = !(r.isPlayer && hood);
      this.bikes[r.id]!.update(r, simDt, eye, !blink, lead);
    }
    this.traffic.update(lead);
    this.markers.update(cam.camera, world.time, bars);
    this.emit(simDt);
    this.particles.setViewport(height, (cam.camera.fov * Math.PI) / 180);
    this.particles.update(simDt);
    sim.racers.forEach((r, i) => {
      const b = this.bikes[i]!;
      this.trails.push(i, b.tailWorld, r.nitroOn ? 0.45 + r.nitroLevel * 0.28 : r.drifting ? 0.12 : 0, simDt);
    });
    this.trails.update(eye);
    const want = (clamp01((player.speed - 48) / 32) * 0.5 + (player.nitroOn ? 0.3 + player.nitroLevel * 0.15 : 0)) * (cam.inCinematic ? 0 : cam.reducedMotion ? 0.25 : 1);
    this.lineK = damp(this.lineK, want, 5, dt);
    this.lines.update(cam.camera, player.speed, this.lineK, simDt);
    this.focus.set(player.x, player.y, player.z);
    this.ahead.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
    world.update(eye, this.focus, this.ahead, player.loc.path, player.loc.s, dt);
  }

  private emit(dt: number): void {
    this.emitAcc += dt;
    if (this.emitAcc < 1 / 60) return;
    this.emitAcc = 0;
    const P = this.particles;
    const { player } = this.sim;
    for (const r of this.sim.racers) {
      if (Math.abs(r.x - player.x) + Math.abs(r.z - player.z) > 120) continue;
      const b = this.bikes[r.id]!;
      const s = Math.sin(r.yaw), c = Math.cos(r.yaw);
      const rx = r.x - s * 0.72, rz = r.z - c * 0.72;
      if (r.nitroOn) for (let k = 0; k <= r.nitroLevel; k++) P.flame(b.exhaustWorld.x, b.exhaustWorld.y, b.exhaustWorld.z, r.vx * 0.72 - s * 4, r.vz * 0.72 - c * 4, k ? 0xffffff : b.paint.trail, r.nitroLevel);
      if (r.crashed) {
        if (!r.airborne && r.speed > 3) {
          P.sparks(r.x, r.y + 0.1, r.z, r.vx, r.vz, 2);
          P.puff(r.x, r.y + 0.2, r.z, r.vx * 0.3, r.vz * 0.3, 0.6, 0xcdbfa8, 0.35);
        }
        continue;
      }
      if (r.airborne) continue;
      if (r.drifting && Math.abs(r.slip) > 1.5) P.puff(rx, r.y + 0.12, rz, r.vx * 0.25, r.vz * 0.25, 0.42, 0xe9e2d6, 0.32, 0.9);
      else if (r.controls.brake > 0.6 && r.speed > 25 && Math.random() < 0.5) P.puff(rx, r.y + 0.08, rz, r.vx * 0.3, r.vz * 0.3, 0.25, 0xd8d2c8, 0.2, 0.5);
      const dirt = this.sim.track.surfaceAt(r.loc.path, r.loc.d) === 'dirt';
      if (dirt && r.speed > 8) P.puff(rx, r.y + 0.1, rz, r.vx * 0.35, r.vz * 0.35, 0.5, 0xcc9f68, 0.42, 1);
    }
  }

  dispose(): void {
    this.bikes.forEach((b) => b.dispose());
    this.traffic.dispose(); this.markers.dispose();
    this.sim.events.clear();
    this.group.removeFromParent();
  }
}
