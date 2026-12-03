import { Bone, Object3D, Quaternion, SkinnedMesh, Vector3, type Mesh } from 'three';

// Drives a Meshy-rigged character procedurally: a seated driving pose built by
// aiming limb bones, plus additive layers (steering lean, bounce, cheer, hit).
// Works on any humanoid with Mixamo-style bone names (Meshy's auto-rig output).

const NAMES = {
  hips: ['hips'],
  spine: ['spine'],
  spine1: ['spine01', 'spine1'],
  spine2: ['spine02', 'spine2'],
  neck: ['neck'],
  head: ['head'],
  lUpLeg: ['leftupleg'],
  lLeg: ['leftleg'],
  lFoot: ['leftfoot'],
  rUpLeg: ['rightupleg'],
  rLeg: ['rightleg'],
  rFoot: ['rightfoot'],
  lArm: ['leftarm'],
  lFore: ['leftforearm'],
  lHand: ['lefthand'],
  rArm: ['rightarm'],
  rFore: ['rightforearm'],
  rHand: ['righthand'],
} as const;

type BoneKey = keyof typeof NAMES;

const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpQ = new Quaternion();
const tmpQ2 = new Quaternion();
const AX_X = new Vector3(1, 0, 0);
const AX_Y = new Vector3(0, 1, 0);
const AX_Z = new Vector3(0, 0, 1);

export class CharacterRig {
  readonly bones: Partial<Record<BoneKey, Bone>> = {};
  private readonly base = new Map<Bone, Quaternion>();
  readonly valid: boolean;
  /** Hips height above the root once seated (for placing on the seat). */
  hipsHeight = 0.5;
  private cheer = 0;
  private hit = 0;
  private time = Math.random() * 10;

  constructor(readonly root: Object3D) {
    root.traverse((o) => {
      if ((o as Bone).isBone) {
        const n = o.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        for (const [key, alts] of Object.entries(NAMES) as [BoneKey, readonly string[]][]) {
          if (!this.bones[key] && alts.some((a) => n === a || n.endsWith(a))) this.bones[key] = o as Bone;
        }
      }
      const sm = o as SkinnedMesh;
      if (sm.isSkinnedMesh) sm.frustumCulled = false;
      const m = o as Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    this.valid = !!(this.bones.hips && this.bones.lUpLeg && this.bones.rUpLeg && this.bones.lArm && this.bones.rArm);
  }

  /** Put the character in a seated driving pose (call once, root at identity). */
  seat(): void {
    if (!this.valid) return;
    const b = this.bones;
    this.root.updateMatrixWorld(true);
    // legs forward and slightly apart, shins down/forward
    this.aim(b.lUpLeg, b.lLeg, tmpA.set(0.18, -0.12, 1));
    this.aim(b.rUpLeg, b.rLeg, tmpA.set(-0.18, -0.12, 1));
    this.aim(b.lLeg, b.lFoot, tmpA.set(0.05, -0.75, 0.65));
    this.aim(b.rLeg, b.rFoot, tmpA.set(-0.05, -0.75, 0.65));
    // arms reaching for the steering wheel
    this.aim(b.lArm, b.lFore, tmpA.set(0.3, -0.45, 0.85));
    this.aim(b.rArm, b.rFore, tmpA.set(-0.3, -0.45, 0.85));
    this.aim(b.lFore, b.lHand, tmpA.set(-0.2, 0.05, 1));
    this.aim(b.rFore, b.rHand, tmpA.set(0.2, 0.05, 1));
    this.root.updateMatrixWorld(true);
    const hips = b.hips!.getWorldPosition(tmpA);
    const rootPos = this.root.getWorldPosition(tmpB);
    this.hipsHeight = hips.y - rootPos.y;
    this.captureBase();
  }

  /** Standing pose for menus (A-pose relaxed: arms down a bit). */
  stand(): void {
    if (!this.valid) return;
    const b = this.bones;
    this.root.updateMatrixWorld(true);
    this.aim(b.lArm, b.lFore, tmpA.set(0.35, -1, 0.05));
    this.aim(b.rArm, b.rFore, tmpA.set(-0.35, -1, 0.05));
    this.captureBase();
  }

  private captureBase(): void {
    for (const bone of Object.values(this.bones)) if (bone) this.base.set(bone, bone.quaternion.clone());
  }

  private aim(bone: Bone | undefined, child: Bone | undefined, dirRootSpace: Vector3): void {
    if (!bone || !child || !bone.parent) return;
    bone.updateWorldMatrix(true, false);
    child.updateWorldMatrix(false, false);
    const bp = bone.getWorldPosition(new Vector3());
    const cp = child.getWorldPosition(new Vector3());
    const cur = cp.sub(bp).normalize();
    // root-space direction → world
    const rootQ = this.root.getWorldQuaternion(new Quaternion());
    const target = dirRootSpace.clone().normalize().applyQuaternion(rootQ);
    const delta = new Quaternion().setFromUnitVectors(cur, target);
    const boneWorld = bone.getWorldQuaternion(new Quaternion());
    const parentWorld = bone.parent.getWorldQuaternion(new Quaternion());
    bone.quaternion.copy(parentWorld.invert().multiply(delta.multiply(boneWorld)));
    bone.updateWorldMatrix(false, true);
  }

  triggerCheer(): void {
    this.cheer = 2.2;
  }

  triggerHit(): void {
    this.hit = 0.8;
  }

  /**
   * Per-frame additive animation.
   * steer: -1..1, speed01: 0..1, airborne: bool
   */
  update(dt: number, steer: number, speed01: number, airborne: boolean): void {
    if (!this.valid) return;
    this.time += dt;
    this.cheer = Math.max(0, this.cheer - dt);
    this.hit = Math.max(0, this.hit - dt);
    const b = this.bones;
    for (const [bone, q] of this.base) bone.quaternion.copy(q);
    const t = this.time;
    // lean into the corner (rotate spine about the forward axis), small bounce
    const lean = -steer * 0.22;
    const bob = Math.sin(t * (6 + speed01 * 10)) * 0.02 * speed01;
    this.rotLocal(b.spine, AX_Z, lean * 0.5 + bob);
    this.rotLocal(b.spine2, AX_Z, lean * 0.5);
    this.rotLocal(b.head, AX_Y, steer * 0.35);
    this.rotLocal(b.head, AX_X, airborne ? -0.25 : Math.sin(t * 2.1) * 0.03);
    if (this.cheer > 0) {
      const k = Math.min(1, this.cheer * 2) * Math.min(1, (2.2 - this.cheer) * 4);
      const wave = Math.sin(t * 14) * 0.25;
      this.rotLocal(b.lArm, AX_Z, (1.6 + wave) * k);
      this.rotLocal(b.rArm, AX_Z, -(1.6 - wave) * k);
      this.rotLocal(b.head, AX_X, -0.3 * k);
    }
    if (this.hit > 0) {
      const k = this.hit / 0.8;
      this.rotLocal(b.spine, AX_X, -0.35 * k);
      this.rotLocal(b.head, AX_Z, Math.sin(t * 30) * 0.3 * k);
    }
  }

  /** Rotate a bone about an axis given in root space (keeps it rig-agnostic). */
  private rotLocal(bone: Bone | undefined, axisRoot: Vector3, angle: number): void {
    if (!bone || !bone.parent || angle === 0) return;
    const parentWorld = bone.parent.getWorldQuaternion(tmpQ);
    const rootQ = this.root.getWorldQuaternion(tmpQ2);
    const axisWorld = tmpA.copy(axisRoot).applyQuaternion(rootQ);
    const axisLocal = axisWorld.applyQuaternion(parentWorld.invert()).normalize();
    bone.quaternion.premultiply(tmpQ2.setFromAxisAngle(axisLocal, angle));
  }
}
