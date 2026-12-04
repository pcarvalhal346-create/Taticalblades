import {
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  type PerspectiveCamera,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  Scene,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createBladeGeometry } from './bladeGeometry';
import { damp } from './CameraRig';
import { BodyBuilder, MAT, type Ring, type Weights } from './characters/BodyBuilder';
import { createCharacterMaterial } from './characters/characterMaterial';
import { buildHand, poseHand, RING_RADIUS, RING_TUBE, type HandRig } from './viewmodelHand';
import { IDLE_POSE, sampleViewmodel, type KnifeDefinition, type ResolvedMove, type ViewmodelKey } from '../../game/mission/knives';
import { sampleFingers } from './handChoreography';

/** Seconds for the knife inspection. */
const INSPECT_TIME = 2.6;
const smooth01 = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/** Visual-only finish (from a workshop cosmetic variant). */
export interface ViewmodelFinish {
  color: string | null;
  metalness: number | null;
  roughness: number | null;
}

/**
 * First-person hand and the equipped knife, built from the knife's shape data
 * (a generic, non-branded placeholder silhouette, labelled as such in the UI).
 * Rendered in its own pass over the world so it never clips into walls.
 */
export class Viewmodel {
  readonly scene = new Scene();
  private readonly rig = new Group();
  private readonly hand = new Group();
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: Material[] = [];
  private readonly textures: Texture[] = [];
  private readonly pose = { pos: [0, 0, 0], rot: [0, 0, 0] };
  private bobPhase = 0;
  private bobAmount = 0;
  private crouch = 0;
  private ready = 0;
  private time = 0;
  /** Smoothed look velocity (rad/s) for the hand's lag behind the view. */
  private swayYaw = 0;
  private swayPitch = 0;
  private lastYaw: number | null = null;
  private lastPitch = 0;
  /** Running pose blend, time since the knife was drawn, inspection clock (−1 = idle). */
  private run = 0;
  private equipT = 0;
  private inspectT = -1;
  private readonly idle: ViewmodelKey;
  private readonly handRig: HandRig;
  /** Per-finger opening (0 = gripping … 1 = open) and thumb lift, smoothed. */
  private readonly fingerOpen = [1, 1, 1, 1];
  private thumbLift = 1;
  /** Scratch for the takedown finger sample (no per-frame allocation). */
  private readonly choreo = [0, 0, 0, 0];

  /** @param finish Phase M5: visual finish carried from the armoury/workshop (blade and accents). */
  constructor(knife: KnifeDefinition, finish: ViewmodelFinish | null = null) {
    this.scene.name = 'Viewmodel';
    const shape = knife.shape;
    this.idle = IDLE_POSE[shape.grip];
            const handle = this.mat(new MeshStandardMaterial({ name: 'vm_handle', color: shape.handleColor, roughness: 0.65 }));
    const accent = this.mat(new MeshStandardMaterial({ name: 'vm_accent', color: shape.accentColor, metalness: 0.3, roughness: 0.5 }));
    const steel = this.mat(
      new MeshPhysicalMaterial({ name: 'vm_blade', color: shape.bladeColor, metalness: 0.95, roughness: 0.3, vertexColors: true, anisotropy: 0.55, roughnessMap: this.brushed() }),
    );
    if (finish) {
      for (const m of [steel, accent]) {
        if (finish.color) m.color.set(finish.color);
        if (finish.metalness !== null) m.metalness = finish.metalness;
        if (finish.roughness !== null) m.roughness = finish.roughness;
      }
    }

    // Sleeve, glove and hand share the procedural character material (fabric
    // weave and wrinkles, leather grain), without the ground-height dust.
    const skin = this.mat(createCharacterMaterial({ groundDetail: false }));
    const W: Weights = [[0, 1]];
    const sleeveColor = '#3c4037';
    const gloveColor = '#2d2c29';
    const tilt = Math.PI / 2 - 0.35;

    // Forearm: a sleeve that bunches a little and ends in an open, turned hem.
    const fb = new BodyBuilder();
    // The elbow end runs well out of frame and is closed, so raising the hand
    // (inspect, takedowns) never shows the inside of the sleeve.
    const rings: Ring[] = [{ x: 0, y: -0.158, z: 0, rx: 0.041, rz: 0.037, w: W }];
    for (let i = 0; i <= 18; i++) {
      const y = -0.17 + 0.6 * (i / 18);
      const t = Math.min(1, (y + 0.17) / 0.34);
      const r = 0.047 + (0.036 - 0.047) * t + Math.max(0, y - 0.17) * 0.04;
      const fold = 1 + 0.04 * Math.sin(i * 1.55 + 0.7) * (1 - t * 0.7);
      rings.push({ x: 0, y, z: 0, rx: r * 1.06 * fold, rz: r * 0.95 * (2 - fold), w: W });
    }
    fb.loft(rings, { color: sleeveColor, mat: MAT.cloth, segments: 20, capEnd: true });
    // The forearm inside the sleeve (a dark base layer): fills the gap between
    // the glove and the hem when the wrist turns toward the view.
    fb.loft(
      [
        { x: 0, y: -0.215, z: 0, rx: 0.02, rz: 0.019, w: W },
        { x: 0, y: -0.2, z: 0, rx: 0.034, rz: 0.032, w: W },
        { x: 0, y: -0.12, z: 0, rx: 0.038, rz: 0.035, w: W },
        { x: 0, y: -0.04, z: 0, rx: 0.04, rz: 0.036, w: W },
      ],
      { color: '#1d1e1b', mat: MAT.cloth, segments: 16, capStart: true },
    );
    const forearmGeo = this.geo(fb.build());
    forearmGeo.rotateX(tilt);
    const forearm = new Mesh(forearmGeo, skin);
    forearm.position.set(0.022, -0.068, 0.205);
    // Glove gauntlet with a strap.
    const cb = new BodyBuilder();
    cb.loft(
      [
        { x: 0, y: -0.04, z: 0, rx: 0.017, rz: 0.016, w: W },
        { x: 0, y: -0.036, z: 0, rx: 0.027, rz: 0.025, w: W },
        { x: 0, y: -0.028, z: 0, rx: 0.033, rz: 0.031, w: W },
        { x: 0, y: -0.016, z: 0, rx: 0.035, rz: 0.033, w: W },
        { x: 0, y: 0.0, z: 0, rx: 0.036, rz: 0.034, w: W },
        { x: 0, y: 0.026, z: 0, rx: 0.038, rz: 0.036, w: W },
      ],
      // Rounded and closed toward the hand, so the end never reads as a hoop or a disc.
      { color: '#1a1b1a', mat: MAT.leather, segments: 18, capStart: true, capEnd: true },
    );
    cb.loft(
      [
        { x: 0, y: -0.006, z: 0, rx: 0.0375, rz: 0.0355, w: W },
        { x: 0, y: 0.008, z: 0, rx: 0.0375, rz: 0.0355, w: W },
      ],
      { color: '#232421', mat: MAT.leather, segments: 18 },
    );
    const cuffGeo = this.geo(cb.build());
    cuffGeo.rotateX(tilt);
    const cuff = new Mesh(cuffGeo, skin);
    cuff.position.set(0.016, -0.032, 0.06);
    const wb = new BodyBuilder();
    wb.ellipsoid(new Vector3(0, 0, 0), new Vector3(0.0345, 0.05, 0.027), 10, 18, W, () => ({ color: gloveColor, mat: MAT.leather }));
    const wristGeo = this.geo(wb.build());
    wristGeo.rotateX(tilt);
    const wrist = new Mesh(wristGeo, skin);
    wrist.position.set(0.016, -0.022, 0.03);

    // Knife space: handle along Z (pommel +Z), blade forward along −Z, edge down.
    const half = shape.handleLength / 2;
    const r = shape.handleRadius;
    // Handle: slightly oval, with shallow finger grooves and a flared pommel.
    const hb = new BodyBuilder();
    const handleRings: Ring[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const groove = t < 0.75 ? 1 - 0.05 * Math.max(0, Math.sin(t * Math.PI * 5.3)) : 1;
      const flare = 1 + 0.12 * Math.max(0, (t - 0.82) / 0.18) ** 2;
      const k = (1 + 0.12 * t) * groove * flare;
      handleRings.push({ x: 0, y: 0, z: -half + shape.handleLength * t, rx: r * 0.88 * k, rz: r * 1.04 * k, w: W, power: 2.3 });
    }
    hb.loft(handleRings, { color: shape.handleColor, mat: MAT.hard, segments: 16, axis: 'z', capStart: true, capEnd: true });
    const handleMesh = new Mesh(this.geo(hb.build()), handle);
    const bandGeo = this.geo(new CylinderGeometry(r * 1.16, r * 1.16, 0.012, 16));
    bandGeo.rotateX(Math.PI / 2);
    const bandMesh = new Mesh(bandGeo, accent);
    bandMesh.position.z = half - 0.01;
    const guardGeo = this.geo(new RoundedBoxGeometry(0.012, r * 3.2, 0.008, 2, 0.003));
    const guardMesh = new Mesh(guardGeo, handle);
    guardMesh.position.z = -half - 0.002;

    // Blade with a ground cross-section (spine → grind → edge) and distal taper.
    const bladeGeo = this.geo(createBladeGeometry(shape.profile));
    bladeGeo.rotateY(Math.PI / 2);
    const blade = new Mesh(bladeGeo, steel);
    blade.position.z = -half - 0.006;

    const knifeGroup = new Group();
    knifeGroup.name = `vm_knife:${knife.id}`;
    knifeGroup.add(handleMesh, bandMesh, guardMesh, blade);

    // Gloved, skinned hand wrapped around the handle (knife space, so it
    // follows both grips); its fingers are posed every frame.
    this.handRig = buildHand(shape, skin, gloveColor, (g) => this.geo(g));
    knifeGroup.add(this.handRig.root);
    if (shape.ring) {
      // Finger ring at the pommel, in the plane of the blade.
      const ringGeo = this.geo(new TorusGeometry(RING_RADIUS, RING_TUBE, 10, 28));
      ringGeo.rotateY(Math.PI / 2);
      const ring = new Mesh(ringGeo, accent);
      ring.position.z = half + RING_RADIUS - 0.001;
      knifeGroup.add(ring);
    }
    if (shape.knuckleGuard) {
      // Half-loop from the guard to the pommel around the outside of the fist.
      const arcGeo = this.geo(new TorusGeometry(half + 0.012, 0.0045, 8, 24, Math.PI));
      arcGeo.rotateY(Math.PI / 2);
      arcGeo.rotateZ(-Math.PI / 2);
      arcGeo.scale(0.9, 1, 1);
      knifeGroup.add(new Mesh(arcGeo, accent));
    }
    // Reverse grip: blade out of the bottom of the fist, edge facing forward.
    if (shape.grip === 'reverse') knifeGroup.rotation.set(-1.15, 0.6, Math.PI);
    else knifeGroup.rotation.x = 0.18;
    this.hand.add(forearm, cuff, wrist, knifeGroup);
    this.rig.add(this.hand);
    this.scene.add(this.rig);

    const hemi = new HemisphereLight('#a3b0c4', '#2a2622', 1.1);
    const key = new DirectionalLight('#d6deea', 1.6);
    key.position.set(-1, 2, 1);
    this.scene.add(hemi, key);
  }

  setEnvironment(env: Texture | null, intensity: number): void {
    this.scene.environment = env;
    this.scene.environmentIntensity = intensity;
  }

  /** Start the inspection (the hand brings the knife up and turns it over); false when it can't start now. */
  inspect(): boolean {
    if (this.inspectT >= 0 || this.equipT <= 0.8) return false;
    this.inspectT = 0;
    return true;
  }

  /**
   * @param move  the takedown being played, or null for the idle/walk pose
   * @param t     time into the takedown
   * @param ready focus mode: the hand comes up, ready to act
   */
  update(camera: PerspectiveCamera, dt: number, speed: number, crouched: boolean, move: ResolvedMove | null, t: number, reduceMotion: boolean, ready = false, running = false): void {
    const keys = move ? move.keys : null;
    this.rig.position.copy(camera.position);
    this.rig.quaternion.copy(camera.quaternion);
    this.crouch += ((crouched ? 1 : 0) - this.crouch) * Math.min(1, dt * 8);
    this.ready += ((ready ? 1 : 0) - this.ready) * Math.min(1, dt * 12);
    const moving = speed > 0.1;
    this.bobAmount += ((moving && !reduceMotion ? Math.min(1, speed / 3) : 0) - this.bobAmount) * Math.min(1, dt * 6);
    this.bobPhase += dt * (2 + speed * 2.6);
    // Inertia: the hand lags behind fast turns and settles back (spring-free
    // smoothing of the look velocity, clamped so flicks never throw it off-screen).
    this.time += dt;
    const yaw = camera.rotation.y;
    const pitch = camera.rotation.x;
    if (this.lastYaw === null || dt <= 0) this.lastYaw = yaw;
    let dYaw = yaw - this.lastYaw;
    dYaw -= Math.PI * 2 * Math.round(dYaw / (Math.PI * 2));
    const vYaw = dt > 0 ? Math.max(-6, Math.min(6, dYaw / dt)) : 0;
    const vPitch = dt > 0 ? Math.max(-6, Math.min(6, (pitch - this.lastPitch) / dt)) : 0;
    this.lastYaw = yaw;
    this.lastPitch = pitch;
    const k = Math.min(1, dt * 9);
    this.swayYaw += ((reduceMotion ? 0 : vYaw) - this.swayYaw) * k;
    this.swayPitch += ((reduceMotion ? 0 : vPitch) - this.swayPitch) * k;
    this.run = damp(this.run, running && speed > 3 && !keys ? 1 : 0, 7, dt);
    this.equipT = reduceMotion ? 9 : this.equipT + dt;
    // Acting, focusing or running cancels an inspection.
    if (this.inspectT >= 0) this.inspectT = keys || ready || speed > 2.6 ? -1 : this.inspectT + dt;
    if (this.inspectT > INSPECT_TIME) this.inspectT = -1;
    if (keys) sampleViewmodel(keys, t, this.pose);
    else {
      for (let k = 0; k < 3; k++) {
        this.pose.pos[k] = this.idle.pos[k];
        this.pose.rot[k] = this.idle.rot[k];
      }
      this.pose.pos[0] += Math.sin(this.bobPhase) * 0.012 * this.bobAmount;
      this.pose.pos[1] += -Math.abs(Math.cos(this.bobPhase)) * 0.014 * this.bobAmount - this.crouch * 0.025;
      this.pose.rot[2] += Math.sin(this.bobPhase) * 0.03 * this.bobAmount;
      this.pose.pos[0] -= this.ready * 0.05;
      this.pose.pos[1] += this.ready * 0.05;
      this.pose.rot[0] += this.ready * 0.15;
      if (!reduceMotion) {
        // Breathing: a slow rise and tilt, fading out while walking.
        const calm = 1 - this.bobAmount;
        const b = Math.sin(this.time * 1.35);
        this.pose.pos[1] += b * 0.0022 * calm;
        this.pose.rot[0] += b * 0.008 * calm;
        this.pose.pos[0] += Math.sin(this.time * 0.6) * 0.0012 * calm;
      }
    }
    if (!keys) {
      // Running: the knife drops and tilts in, the arm pumps with the stride.
      const r = this.run;
      this.pose.pos[0] += 0.018 * r;
      this.pose.pos[1] -= 0.04 * r - Math.sin(this.bobPhase) * 0.008 * r;
      this.pose.rot[0] -= 0.32 * r;
      this.pose.rot[2] += 0.32 * r;
      // Drawn at the start: rises from below the frame.
      const e = smooth01(this.equipT / 0.7);
      this.pose.pos[1] -= (1 - e) * 0.24;
      this.pose.pos[2] += (1 - e) * 0.05;
      this.pose.rot[0] -= (1 - e) * 1.0;
      if (this.inspectT >= 0) {
        // Inspection: up toward the centre, blade turned to the light, flipped, returned.
        const u = this.inspectT / INSPECT_TIME;
        const env = smooth01(u / 0.18) * (1 - smooth01((u - 0.82) / 0.18));
        const flip = smooth01((u - 0.38) / 0.24);
        this.pose.pos[0] -= 0.07 * env;
        this.pose.pos[1] += 0.045 * env;
        this.pose.pos[2] -= 0.03 * env;
        this.pose.rot[0] += 0.3 * env;
        this.pose.rot[1] += env * (0.85 - 1.7 * flip);
        this.pose.rot[2] -= 0.55 * env;
      }
    }
    this.poseFingers(dt, move, t, reduceMotion);
    // Lag (weaker during a takedown so the choreography reads as authored).
    const lag = keys ? 0.35 : 1;
    this.pose.pos[0] += this.swayYaw * 0.006 * lag;
    this.pose.pos[1] -= this.swayPitch * 0.004 * lag;
    this.pose.rot[1] += this.swayYaw * 0.025 * lag;
    this.pose.rot[2] += this.swayYaw * 0.02 * lag;
    this.pose.rot[0] -= this.swayPitch * 0.02 * lag;
    // Narrow (portrait) views pull the hand toward the centre so it stays on screen.
    const xScale = Math.min(1, Math.max(0.45, camera.aspect / 1.6));
    this.hand.position.set(this.pose.pos[0] * xScale, this.pose.pos[1], this.pose.pos[2]);
    this.hand.rotation.set(this.pose.rot[0], this.pose.rot[1], this.pose.rot[2]);
  }

  /**
   * Fingers: open while the knife is drawn and close around it, a loose,
   * slowly shifting grip at rest, tight while running or in focus, a
   * loosening wave (index first) while the knife is turned over, and during
   * a takedown the move's own choreography (handChoreography.ts).
   */
  private poseFingers(dt: number, move: ResolvedMove | null, t: number, reduceMotion: boolean): void {
    if (move) {
      const lift = sampleFingers(move.motion, move.duration > 0 ? t / move.duration : 1, this.choreo);
      // Faster than the idle smoothing so the beats land, still free of single-frame pops.
      for (let i = 0; i < 4; i++) this.fingerOpen[i] = reduceMotion ? this.choreo[i] : damp(this.fingerOpen[i], this.choreo[i], 30, dt);
      this.thumbLift = reduceMotion ? lift : damp(this.thumbLift, lift, 28, dt);
      poseHand(this.handRig, this.fingerOpen, this.thumbLift);
      return;
    }
    const tight = Math.max(this.ready, this.run);
    const draw = 1 - smooth01((this.equipT - 0.05) / 0.5);
    const u = this.inspectT >= 0 ? this.inspectT / INSPECT_TIME : -1;
    const bump = (x: number, a: number, b: number) => smooth01((x - a) / 0.08) * (1 - smooth01((x - b) / 0.08));
    for (let i = 0; i < 4; i++) {
      const rest = 0.1 + (reduceMotion ? 0 : 0.035 * Math.sin(this.time * 0.8 + i * 1.3));
      let target = rest * (1 - tight);
      if (u >= 0) target = Math.max(target, 0.45 * bump(u, 0.3 + i * 0.04, 0.6 + i * 0.04));
      target = Math.max(target, draw * 0.9);
      this.fingerOpen[i] = reduceMotion ? target : damp(this.fingerOpen[i], target, 16, dt);
    }
    let lift = 0.08 * (1 - tight);
    if (u >= 0) lift = Math.max(lift, 0.7 * bump(u, 0.26, 0.66));
    lift = Math.max(lift, draw);
    this.thumbLift = reduceMotion ? lift : damp(this.thumbLift, lift, 14, dt);
    poseHand(this.handRig, this.fingerOpen, this.thumbLift);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
  }

  /**
   * Brushed-steel roughness: fine streaks along the blade (UV u = length),
   * generated in code. Multiplies the base roughness (green channel).
   */
  private brushed(): DataTexture {
    const w = 8;
    const h = 256;
    const data = new Uint8Array(w * h * 4);
    let seed = 1337;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let run = 0.85;
    for (let y = 0; y < h; y++) {
      run = run * 0.6 + (0.7 + rnd() * 0.3) * 0.4;
      const v = Math.round(255 * Math.min(1, run + (rnd() < 0.04 ? 0.15 : 0)));
      for (let x = 0; x < w; x++) data.set([v, v, v, 255], (y * w + x) * 4);
    }
    const t = new DataTexture(data, w, h);
    t.wrapS = t.wrapT = RepeatWrapping;
    // UV is in metres: one tile per 0.2 m along, ~4 streak tiles across the blade height.
    t.repeat.set(5, 18);
    t.needsUpdate = true;
    this.textures.push(t);
    return t;
  }

  private geo<T extends BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private mat<T extends Material>(m: T): T {
    this.materials.push(m);
    return m;
  }
}
