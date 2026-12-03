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
  type BufferGeometry,
  type Material,
  type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { sampleViewmodel, VIEWMODEL_IDLE, type ViewmodelKey } from '../../game/mission/takedowns';

/**
 * First-person hand and the placeholder "training blade" (a generic,
 * non-branded shape, labelled as a placeholder in the UI). Rendered in its
 * own pass over the world so it never clips into walls.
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

  constructor() {
    this.scene.name = 'Viewmodel';
    const glove = this.mat(new MeshStandardMaterial({ name: 'vm_glove', color: '#262725', roughness: 0.85 }));
    const sleeve = this.mat(new MeshStandardMaterial({ name: 'vm_sleeve', color: '#3c4037', roughness: 0.9 }));
    const handle = this.mat(new MeshStandardMaterial({ name: 'vm_handle', color: '#1c1d1e', roughness: 0.65 }));
    const band = this.mat(new MeshStandardMaterial({ name: 'vm_band', color: '#d4983c', roughness: 0.5 }));
    const steel = this.mat(new MeshStandardMaterial({ name: 'vm_blade', color: '#a5a9ac', metalness: 0.95, roughness: 0.32 }));

    const fist = new Mesh(this.geo(new RoundedBoxGeometry(0.085, 0.1, 0.1, 3, 0.025)), glove);
    const forearmGeo = this.geo(new CapsuleGeometry(0.042, 0.3, 4, 10));
    forearmGeo.rotateX(Math.PI / 2 - 0.35);
    const forearm = new Mesh(forearmGeo, sleeve);
    forearm.position.set(0.012, -0.06, 0.2);

    const handleGeo = this.geo(new CylinderGeometry(0.015, 0.017, 0.13, 12));
    handleGeo.rotateX(Math.PI / 2);
    const handleMesh = new Mesh(handleGeo, handle);
    const bandGeo = this.geo(new CylinderGeometry(0.0175, 0.0175, 0.012, 12));
    bandGeo.rotateX(Math.PI / 2);
    const bandMesh = new Mesh(bandGeo, band);
    bandMesh.position.z = 0.058;
    const guardGeo = this.geo(new RoundedBoxGeometry(0.012, 0.05, 0.008, 2, 0.003));
    const guardMesh = new Mesh(guardGeo, handle);
    guardMesh.position.z = -0.068;

    // Generic drop-point profile; length along +X, edge down.
    const s = new Shape();
    s.moveTo(0, 0.015);
    s.lineTo(0.115, 0.015);
    s.quadraticCurveTo(0.15, 0.012, 0.175, 0);
    s.quadraticCurveTo(0.14, -0.016, 0.1, -0.017);
    s.lineTo(0, -0.016);
    s.closePath();
    const bladeGeo = this.geo(new ExtrudeGeometry(s, { depth: 0.003, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 1, curveSegments: 8 }));
    bladeGeo.translate(0, 0, -0.0015);
    bladeGeo.rotateY(Math.PI / 2);
    const blade = new Mesh(bladeGeo, steel);
    blade.position.z = -0.072;

    const knife = new Group();
    knife.add(handleMesh, bandMesh, guardMesh, blade);
    knife.rotation.x = 0.18;
    this.hand.add(fist, forearm, knife);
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
   */
  update(camera: PerspectiveCamera, dt: number, speed: number, crouched: boolean, keys: readonly ViewmodelKey[] | null, t: number, reduceMotion: boolean): void {
    this.rig.position.copy(camera.position);
    this.rig.quaternion.copy(camera.quaternion);
    this.crouch += ((crouched ? 1 : 0) - this.crouch) * Math.min(1, dt * 8);
    const moving = speed > 0.1;
    this.bobAmount += ((moving && !reduceMotion ? Math.min(1, speed / 3) : 0) - this.bobAmount) * Math.min(1, dt * 6);
    this.bobPhase += dt * (2 + speed * 2.6);
    if (keys) sampleViewmodel(keys, t, this.pose);
    else {
      for (let k = 0; k < 3; k++) {
        this.pose.pos[k] = VIEWMODEL_IDLE.pos[k];
        this.pose.rot[k] = VIEWMODEL_IDLE.rot[k];
      }
      this.pose.pos[0] += Math.sin(this.bobPhase) * 0.012 * this.bobAmount;
      this.pose.pos[1] += -Math.abs(Math.cos(this.bobPhase)) * 0.014 * this.bobAmount - this.crouch * 0.025;
      this.pose.rot[2] += Math.sin(this.bobPhase) * 0.03 * this.bobAmount;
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
