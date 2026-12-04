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
import { IDLE_POSE, sampleViewmodel, type KnifeDefinition, type ViewmodelKey } from '../../game/mission/knives';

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
    const rings: Ring[] = [{ x: 0, y: -0.158, z: 0, rx: 0.041, rz: 0.037, w: W }];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const r = 0.047 + (0.036 - 0.047) * t;
      const fold = 1 + 0.04 * Math.sin(i * 2.3 + 0.7) * (1 - t * 0.7);
      rings.push({ x: 0, y: -0.17 + 0.34 * t, z: 0, rx: r * 1.06 * fold, rz: r * 0.95 * (2 - fold), w: W });
    }
    fb.loft(rings, { color: sleeveColor, mat: MAT.cloth, segments: 20 });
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
      { color: '#1a1b1a', mat: MAT.leather, segments: 18, capStart: true },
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

    // Gloved hand wrapped around the handle (knife space, so it follows both
    // grips): four fingers with three phalanges each curl from the knuckles
    // on the outside (+X), under the handle (edge side, −Y), to the inside;
    // the back of the hand covers the outside and the thumb lies on top.
    const gb = new BodyBuilder();
    const gripLength = Math.min(shape.handleLength - 0.01, 0.092);
    const fingerGap = gripLength / 4;
    const reverse = shape.grip === 'reverse';
    const around = (a: number, rad: number, z: number) => new Vector3(Math.cos(a) * rad, Math.sin(a) * rad, z);
    for (let i = 0; i < 4; i++) {
      const ft = 0.0098 - i * 0.0006;
      const z = -half + 0.008 + fingerGap * (i + 0.5);
      const rf = r + ft * 0.95;
      // Index finger reaches furthest; the little finger is shorter.
      const tipA = -2.9 + i * 0.08;
      const zt = z - 0.003 + i * 0.001;
      gb.sweep(
        [around(0.3, r + 0.028, z + 0.002), around(-0.42, r + 0.021, z), around(-1.6, rf + 0.0015, z), around(-2.55, rf + 0.0005, zt), around(tipA, rf - 0.0008, zt)],
        [ft * 1.12, ft * 1.16, ft * 1.04, ft * 0.97, ft * 0.86],
        { color: gloveColor, mat: MAT.leather, segments: 10, samples: 16, w: W, roundEnd: true, capStart: true },
      );
    }
    // Back of the hand: a flattened shell over the metacarpals, to the wrist.
    const backScale = reverse ? new Vector3(0.7, 0.82, 0.9) : new Vector3(1, 1, 1);
    gb.ellipsoid(
      new Vector3(r + (reverse ? 0.012 : 0.017), 0.004, -half + 0.012 + gripLength / 2),
      new Vector3(0.012 * backScale.x, (r + 0.013) * backScale.y, (gripLength / 2 + 0.014) * backScale.z),
      10,
      16,
      W,
      () => ({ color: gloveColor, mat: MAT.leather }),
      (_u, d) => {
        // Flatter on the outside, rounder toward the knuckle ridge.
        if (d.x > 0) d.x *= 0.8;
      },
    );
    if (!reverse) {
      // Heel of the palm against the pommel side of the handle.
      gb.ellipsoid(new Vector3(r * 0.4 + 0.012, 0.002, half - 0.012), new Vector3(0.0135, r + 0.009, 0.021), 8, 14, W, () => ({ color: gloveColor, mat: MAT.leather }));
    }
    // Base of the thumb (thenar) and the web between thumb and index finger:
    // the mass that covers the top of the grip from the pommel side forward.
    gb.ellipsoid(
      new Vector3(r * 0.45, r + 0.003, -half + 0.012 + gripLength * 0.58),
      new Vector3(0.0175, 0.0115, gripLength * 0.4),
      10,
      16,
      W,
      () => ({ color: gloveColor, mat: MAT.leather }),
      (_u, d) => {
        // Flat underside against the handle.
        if (d.y < 0) d.y *= 0.5;
      },
    );
    // Thumb: from that mass across the top of the handle, closing over the
    // index finger (mostly across the handle, hugging it).
    gb.sweep(
      [
        new Vector3(r * 0.75, r + 0.006, -half + 0.045),
        new Vector3(r * 0.35, r + 0.007, -half + 0.03),
        new Vector3(-r * 0.25, r + 0.006, -half + 0.02),
        new Vector3(-r * 0.85, r * 0.55, -half + 0.016),
      ],
      [0.0114, 0.0106, 0.0097, 0.0088],
      { color: gloveColor, mat: MAT.leather, segments: 10, samples: 12, w: W, roundEnd: true, capStart: true },
    );
    knifeGroup.add(new Mesh(this.geo(gb.build()), skin));
    if (shape.ring) {
      // Finger ring at the pommel, in the plane of the blade.
      const ringGeo = this.geo(new TorusGeometry(0.014, 0.0038, 10, 24));
      ringGeo.rotateY(Math.PI / 2);
      const ring = new Mesh(ringGeo, accent);
      ring.position.z = half + 0.013;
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

  /**
   * @param keys takedown keys, or null for the idle/walk pose
   * @param t    time into the takedown
   * @param ready focus mode: the hand comes up, ready to act
   */
  /** Start the inspection: the hand brings the knife up and turns it over. */
  /** Start the inspect animation; false when it can't start now. */
  inspect(): boolean {
    if (this.inspectT >= 0 || this.equipT <= 0.8) return false;
    this.inspectT = 0;
    return true;
  }

  update(camera: PerspectiveCamera, dt: number, speed: number, crouched: boolean, keys: readonly ViewmodelKey[] | null, t: number, reduceMotion: boolean, ready = false, running = false): void {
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
