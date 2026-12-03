import {
  CapsuleGeometry,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  type PerspectiveCamera,
  MeshStandardMaterial,
  Scene,
  Shape,
  TorusGeometry,
  type BufferGeometry,
  type Material,
  type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { IDLE_POSE, sampleViewmodel, type KnifeDefinition, type ViewmodelKey } from '../../game/mission/knives';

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
  private readonly pose = { pos: [0, 0, 0], rot: [0, 0, 0] };
  private bobPhase = 0;
  private bobAmount = 0;
  private crouch = 0;
  private ready = 0;
  private readonly idle: ViewmodelKey;

  /** @param finish Phase M5: visual finish carried from the armoury/workshop (blade and accents). */
  constructor(knife: KnifeDefinition, finish: ViewmodelFinish | null = null) {
    this.scene.name = 'Viewmodel';
    const shape = knife.shape;
    this.idle = IDLE_POSE[shape.grip];
    const glove = this.mat(new MeshStandardMaterial({ name: 'vm_glove', color: '#2d2c29', roughness: 0.78 }));
    const sleeve = this.mat(new MeshStandardMaterial({ name: 'vm_sleeve', color: '#3c4037', roughness: 0.9 }));
    const handle = this.mat(new MeshStandardMaterial({ name: 'vm_handle', color: shape.handleColor, roughness: 0.65 }));
    const accent = this.mat(new MeshStandardMaterial({ name: 'vm_accent', color: shape.accentColor, metalness: 0.3, roughness: 0.5 }));
    const steel = this.mat(new MeshStandardMaterial({ name: 'vm_blade', color: shape.bladeColor, metalness: 0.95, roughness: 0.32 }));
    if (finish) {
      for (const m of [steel, accent]) {
        if (finish.color) m.color.set(finish.color);
        if (finish.metalness !== null) m.metalness = finish.metalness;
        if (finish.roughness !== null) m.roughness = finish.roughness;
      }
    }

    const cuffMat = this.mat(new MeshStandardMaterial({ name: 'vm_cuff', color: '#1a1b1a', roughness: 0.7 }));
    // Forearm: tapered sleeve from the wrist back toward the camera, with a glove cuff.
    const forearmGeo = this.geo(new CylinderGeometry(0.036, 0.047, 0.34, 14, 1, true));
    forearmGeo.rotateX(Math.PI / 2 - 0.35);
    const forearm = new Mesh(forearmGeo, sleeve);
    forearm.position.set(0.022, -0.068, 0.205);
    const cuffGeo = this.geo(new CylinderGeometry(0.037, 0.035, 0.05, 14));
    cuffGeo.rotateX(Math.PI / 2 - 0.35);
    const cuff = new Mesh(cuffGeo, cuffMat);
    cuff.position.set(0.016, -0.032, 0.06);
    const wristGeo = this.geo(new CapsuleGeometry(0.03, 0.04, 4, 12));
    wristGeo.scale(1.15, 1, 0.9);
    wristGeo.rotateX(Math.PI / 2 - 0.35);
    const wrist = new Mesh(wristGeo, glove);
    wrist.position.set(0.016, -0.022, 0.03);

    // Knife space: handle along Z (pommel +Z), blade forward along −Z, edge down.
    const half = shape.handleLength / 2;
    const handleGeo = this.geo(new CylinderGeometry(shape.handleRadius, shape.handleRadius * 1.12, shape.handleLength, 12));
    handleGeo.rotateX(Math.PI / 2);
    const handleMesh = new Mesh(handleGeo, handle);
    const bandGeo = this.geo(new CylinderGeometry(shape.handleRadius * 1.16, shape.handleRadius * 1.16, 0.012, 12));
    bandGeo.rotateX(Math.PI / 2);
    const bandMesh = new Mesh(bandGeo, accent);
    bandMesh.position.z = half - 0.01;
    const guardGeo = this.geo(new RoundedBoxGeometry(0.012, shape.handleRadius * 3.2, 0.008, 2, 0.003));
    const guardMesh = new Mesh(guardGeo, handle);
    guardMesh.position.z = -half - 0.002;

    const outline = new Shape();
    shape.profile.forEach(([x, y], i) => (i === 0 ? outline.moveTo(x, y) : outline.lineTo(x, y)));
    outline.closePath();
    const bladeGeo = this.geo(new ExtrudeGeometry(outline, { depth: 0.003, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 1, curveSegments: 8 }));
    bladeGeo.translate(0, 0, -0.0015);
    bladeGeo.rotateY(Math.PI / 2);
    const blade = new Mesh(bladeGeo, steel);
    blade.position.z = -half - 0.006;

    const knifeGroup = new Group();
    knifeGroup.name = `vm_knife:${knife.id}`;
    knifeGroup.add(handleMesh, bandMesh, guardMesh, blade);

    // Gloved hand wrapped around the handle (knife space, so it follows both grips):
    // four curled fingers under the handle, the back of the hand on the outside, the thumb on top.
    const r = shape.handleRadius;
    const gripLength = Math.min(shape.handleLength - 0.01, 0.092);
    const fingerGap = gripLength / 4;
    for (let i = 0; i < 4; i++) {
      const tube = 0.0108 - i * 0.0007;
      const fingerGeo = this.geo(new TorusGeometry(r + tube * 0.95, tube, 7, 14, 3.7));
      // Arc from the outside (+X), under the handle (edge side, −Y), to the inside.
      fingerGeo.rotateZ(-3.55);
      const finger = new Mesh(fingerGeo, glove);
      finger.position.z = -half + 0.008 + fingerGap * (i + 0.5);
      finger.scale.z = 0.92;
      knifeGroup.add(finger);
    }
    const backGeo = this.geo(new RoundedBoxGeometry(0.024, r * 2 + 0.026, gripLength + 0.004, 3, 0.0105));
    const back = new Mesh(backGeo, glove);
    back.position.set(r + 0.01, 0.006, -half + 0.008 + gripLength / 2);
    back.rotation.z = 0.08;
    const knuckleGeo = this.geo(new CapsuleGeometry(0.0075, gripLength - 0.01, 3, 8));
    knuckleGeo.rotateX(Math.PI / 2);
    const knuckles = new Mesh(knuckleGeo, glove);
    knuckles.position.set(r + 0.022, -r - 0.004, -half + 0.008 + gripLength / 2);
    const palmGeo = this.geo(new RoundedBoxGeometry(0.026, r * 2 + 0.018, 0.04, 3, 0.011));
    const palm = new Mesh(palmGeo, glove);
    palm.position.set(r * 0.4 + 0.012, 0.002, half - 0.012);
    const thumbGeo = this.geo(new CapsuleGeometry(0.0105, 0.042, 4, 10));
    thumbGeo.rotateX(Math.PI / 2);
    const thumb = new Mesh(thumbGeo, glove);
    thumb.position.set(-r * 0.35, r + 0.009, -half + 0.03);
    thumb.rotation.y = -0.22;
    // In the reverse grip the camera sees the back of the fist face-on: a slimmer back keeps the fingers readable.
    if (shape.grip === 'reverse') {
      back.scale.set(0.7, 0.82, 0.9);
      back.position.x = r + 0.006;
      palm.visible = false;
    }
    knifeGroup.add(back, knuckles, palm, thumb);
    if (shape.ring) {
      // Finger ring at the pommel, in the plane of the blade.
      const ringGeo = this.geo(new TorusGeometry(0.014, 0.0038, 8, 20));
      ringGeo.rotateY(Math.PI / 2);
      const ring = new Mesh(ringGeo, accent);
      ring.position.z = half + 0.013;
      knifeGroup.add(ring);
    }
    if (shape.knuckleGuard) {
      // Half-loop from the guard to the pommel around the outside of the fist.
      const arcGeo = this.geo(new TorusGeometry(half + 0.012, 0.0045, 6, 18, Math.PI));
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
  update(camera: PerspectiveCamera, dt: number, speed: number, crouched: boolean, keys: readonly ViewmodelKey[] | null, t: number, reduceMotion: boolean, ready = false): void {
    this.rig.position.copy(camera.position);
    this.rig.quaternion.copy(camera.quaternion);
    this.crouch += ((crouched ? 1 : 0) - this.crouch) * Math.min(1, dt * 8);
    this.ready += ((ready ? 1 : 0) - this.ready) * Math.min(1, dt * 12);
    const moving = speed > 0.1;
    this.bobAmount += ((moving && !reduceMotion ? Math.min(1, speed / 3) : 0) - this.bobAmount) * Math.min(1, dt * 6);
    this.bobPhase += dt * (2 + speed * 2.6);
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
    }
    // Narrow (portrait) views pull the hand toward the centre so it stays on screen.
    const xScale = Math.min(1, Math.max(0.45, camera.aspect / 1.6));
    this.hand.position.set(this.pose.pos[0] * xScale, this.pose.pos[1], this.pose.pos[2]);
    this.hand.rotation.set(this.pose.rot[0], this.pose.rot[1], this.pose.rot[2]);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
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
