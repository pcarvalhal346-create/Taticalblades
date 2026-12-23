import { PerspectiveCamera, Vector3 } from 'three';
import { TUNING } from '../config/tuning';
import { clamp, clamp01, damp, lerp, smoothstep, wrapAngle } from '../core/math';
import type { Track } from '../track/TrackGenerator';
import type { Racer } from '../vehicle/Racer';

const C = TUNING.camera;
export type CameraMode = 'near' | 'far' | 'hood';
const MODES: CameraMode[] = ['near', 'far', 'hood'];
type Cine = { kind: 'takedown' | 'jump'; t: number; duration: number; target: Racer; side: number };

export class CameraController {
  readonly camera = new PerspectiveCamera(C.fov, 1, 0.1, 5200);
  mode: CameraMode = 'near';
  cinematics = true;
  reducedMotion = false;
  private yaw = 0; private height = 0; private back = 0; private fov: number = C.fov; private roll = 0;
  private shake = 0; private dip = 0; private dipV = 0; private time = 0;
  private cine: Cine | null = null;
  private blend = 1;
  private cineCooldown = 0;
  private readonly pos = new Vector3(); private readonly look = new Vector3(); private readonly up = new Vector3();
  private readonly cPos = new Vector3(); private readonly cLook = new Vector3();

  constructor(private readonly track: Track) {}

  cycle(): CameraMode { return (this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]!); }

  snap(r: Racer): void {
    this.yaw = r.yaw; this.height = r.y; this.back = C[this.mode === 'far' ? 'far' : 'near'].back;
    this.cine = null; this.blend = 1; this.shake = 0; this.roll = 0; this.fov = C.fov;
  }

  impact(amount: number): void { if (!this.reducedMotion) this.shake = Math.min(1, this.shake + amount); }
  landing(impact: number): void { this.dipV -= clamp(impact * 0.11, 0, 2.2) * (this.reducedMotion ? 0.4 : 1); }

  /** Pede uma câmara cinematográfica. Devolve `false` se estiverem desligadas ou em espera. */
  cinematic(kind: Cine['kind'], target: Racer, side: number): boolean {
    if (!this.cinematics || this.cine || this.cineCooldown > 0) return false;
    this.cine = { kind, t: 0, duration: kind === 'takedown' ? 1.05 : 1.25, target, side };
    this.cineCooldown = 9;
    return true;
  }

  /** Escala de tempo da simulação (câmara lenta durante os cinematográficos). */
  get timeScale(): number {
    if (!this.cine) return 1;
    return this.cine.kind === 'takedown' ? 0.34 : 0.5;
  }
  get inCinematic(): boolean { return this.cine !== null; }

  update(r: Racer, lead: number, dt: number, aspect: number): void {
    this.time += dt;
    this.cineCooldown -= dt;
    const cam = this.camera;
    const v = Math.max(0, r.speed);
    const x = r.x + r.vx * lead, z = r.z + r.vz * lead;
    const f = this.track.paths[r.loc.path]!;
    const curve = r.loc.path === 0 ? f.curvAt(r.loc.s + v * 0.55) : f.curvAt(Math.min(f.length, r.loc.s + v * 0.4));

    // A câmara segue a direção do movimento, com antecipação da curva seguinte.
    const heading = v > 6 ? Math.atan2(r.vx, r.vz) : r.yaw;
    const mix = heading + wrapAngle(r.yaw - heading) * 0.45 - clamp(curve * v * C.lookAhead, -0.3, 0.3) * 0.55;
    this.yaw = wrapAngle(this.yaw + wrapAngle(mix - this.yaw) * (1 - Math.exp(-C.yawFollow * dt)));
    this.height = damp(this.height, r.y, r.airborne ? 5.5 : 14, dt);

    this.dipV += (-this.dip * 130 - this.dipV * 15) * dt;
    this.dip += this.dipV * dt;
    this.shake = Math.max(0, this.shake - dt * 2.6);
    const speedK = clamp01(v / TUNING.physics.vmax);
    const nitro = r.nitroOn ? TUNING.nitro.levels[r.nitroLevel]! : null;
    const calm = this.reducedMotion ? 0.35 : 1;
    const wantFov = C.fov + (C.speedFov * speedK ** 1.7 + (nitro ? nitro.fov : 0)) * calm + (aspect < 1 ? 14 : 0);
    this.fov = damp(this.fov, wantFov, nitro ? 4.5 : 3, dt);

    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    if (this.mode === 'hood') {
      // Os olhos do piloto acompanham a inclinação da mota, com a cabeça a compensar parte do ângulo.
      const k = -0.3, h = 1.5, side = Math.sin(r.lean) * h * 0.8;
      const ys = Math.sin(r.yaw), yc = Math.cos(r.yaw);
      this.pos.set(x + ys * k - yc * side, r.y + h * Math.cos(r.lean * 0.8) + this.dip * 0.3, z + yc * k + ys * side);
      this.look.set(x + ys * 14 - yc * side * 0.6, r.y + 0.75 + r.pitch * 6 + this.dip, z + yc * 14 + ys * side * 0.6);
      this.roll = damp(this.roll, r.lean * 0.45 * calm, 9, dt);
    } else {
      const m = C[this.mode];
      // Puxão para trás proporcional à aceleração.
      this.back = damp(this.back, m.back + clamp(r.accelG * 0.045, -0.5, 1.1) * calm + (nitro ? 0.35 : 0), 5, dt);
      this.pos.set(x - sin * this.back, this.height + m.up + this.dip - speedK * 0.25, z - cos * this.back);
      this.look.set(x + sin * (3 + v * 0.05), this.height + m.look + this.dip * 0.5, z + cos * (3 + v * 0.05));
      this.roll = damp(this.roll, r.lean * C.roll * calm, 5, dt);
    }
    const buzz = calm * (speedK ** 3 * 0.012 + (nitro ? 0.014 * (r.nitroLevel + 1) : 0) + this.shake * this.shake * 0.24);
    this.pos.x += Math.sin(this.time * 71) * buzz; this.pos.y += Math.sin(this.time * 83 + 1) * buzz; this.pos.z += Math.sin(this.time * 64 + 2) * buzz;

    if (this.cine) this.cinePose(this.cine, r, lead, dt);
    else this.blend = Math.min(1, this.blend + dt * 3.4);
    const k = this.cine ? 0 : smoothstep(0, 1, this.blend);
    if (k < 1) { this.pos.lerpVectors(this.cPos, this.pos, k); this.look.lerpVectors(this.cLook, this.look, k); }

    // Nunca atravessa a estrada nem rampas.
    const ground = this.track.groundY(r.loc.path, r.loc.s, r.loc.d);
    if (!r.airborne && this.pos.y < ground + 0.5) this.pos.y = ground + 0.5;
    cam.position.copy(this.pos);
    this.up.set(-cos * Math.sin(this.roll * k), Math.cos(this.roll * k), sin * Math.sin(this.roll * k));
    cam.up.copy(this.up);
    cam.lookAt(this.look);
    const fov = lerp(48, this.fov, k);
    if (Math.abs(cam.fov - fov) > 0.01 || cam.aspect !== aspect) { 
      cam.fov = fov; cam.aspect = aspect; cam.updateProjectionMatrix();
      if (aspect < 1) {
        // Em retrato sobe o enquadramento: os polegares e o painel ocupam o terço inferior.
        cam.projectionMatrix.elements[9] = -0.2;
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      }
    }
    cam.updateMatrixWorld();
  }

  private cinePose(c: Cine, r: Racer, lead: number, dt: number): void {
    c.t += dt;
    const u = c.t / c.duration;
    const t = c.kind === 'takedown' ? c.target : r;
    const x = t.x + t.vx * lead, z = t.z + t.vz * lead;
    const s = Math.sin(r.yaw), co = Math.cos(r.yaw);
    // `side` positivo = direita.
    const place = (fw: number, sd: number, h: number): void => {
      this.cPos.set(x + s * fw - co * sd, t.y + h, z + co * fw + s * sd);
    };
    if (c.kind === 'takedown') { place(lerp(5.2, 2.2, u), -c.side * lerp(3.4, 4.2, u), 1.25 + u * 0.5); this.cLook.set(x, t.y + 0.75, z); }
    else { place(lerp(7.5, -1.5, u), c.side * lerp(3.4, 4.6, u), lerp(-0.4, 0.8, u)); this.cLook.set(x, t.y + 0.9, z); }
    const floor = this.track.groundY(t.loc.path, t.loc.s, t.loc.d) + 0.45;
    if (this.cPos.y < floor) this.cPos.y = floor;
    if (u >= 1) { this.cine = null; this.blend = 0; this.snapYaw(r); }
  }

  private snapYaw(r: Racer): void { this.yaw = r.yaw; this.height = r.y; }
}
