import { Matrix4, Quaternion, Vector3, type Bone, type Object3D } from 'three';
import { BONE } from './characters/CharacterGenerator';
import { PARTICLES, RP } from './ragdoll';

/**
 * Between the figure's skeleton and the ragdoll's particles:
 *  - `jointsFromBones` reads the joint positions of the current pose (world)
 *    to start a ragdoll from it;
 *  - `bonesFromJoints` turns particles back into bone rotations, each bone
 *    aimed along its limb with its hinge axis taken from the torso, so the
 *    skinned mesh follows the simulation.
 */

/** Bone-local points: ankle below the shin, wrist below the forearm, head centre. */
const ANKLE = new Vector3(0, -0.43, 0);
const WRIST = new Vector3(0, -0.25, 0);
const HEAD = new Vector3(0, 0.14, 0);
const ZERO = new Vector3();

const v = new Vector3();

export function jointsFromBones(bones: readonly Bone[], out: Float64Array | number[]): void {
  const put = (i: number, b: Bone, local: Vector3) => {
    b.localToWorld(v.copy(local));
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  };
  put(RP.hipL, bones[BONE.legL], ZERO);
  put(RP.hipR, bones[BONE.legR], ZERO);
  put(RP.shL, bones[BONE.armL], ZERO);
  put(RP.shR, bones[BONE.armR], ZERO);
  put(RP.head, bones[BONE.head], HEAD);
  put(RP.kneeL, bones[BONE.shinL], ZERO);
  put(RP.ankleL, bones[BONE.shinL], ANKLE);
  put(RP.kneeR, bones[BONE.shinR], ZERO);
  put(RP.ankleR, bones[BONE.shinR], ANKLE);
  put(RP.elbowL, bones[BONE.foreL], ZERO);
  put(RP.wristL, bones[BONE.foreL], WRIST);
  put(RP.elbowR, bones[BONE.foreR], ZERO);
  put(RP.wristR, bones[BONE.foreR], WRIST);
}

// Scratch.
const P = Array.from({ length: PARTICLES }, () => new Vector3());
const X = new Vector3();
const Y = new Vector3();
const Z = new Vector3();
const M = new Matrix4();
const Q = new Quaternion();
const Qh = new Quaternion();
const Qc = new Quaternion();
const Qp = new Quaternion();
const Qi = new Quaternion();
const hipsPos = new Vector3();
const joint = new Vector3();
const tmp = new Vector3();
const spineV = new Vector3();
const sideV = new Vector3();

/** Rotation whose +y runs along `up` and whose x is as close to `side` as allowed. */
function basis(up: Vector3, side: Vector3, out: Quaternion): Quaternion {
  Y.copy(up).normalize();
  X.copy(side).addScaledVector(Y, -side.dot(Y));
  if (X.lengthSq() < 1e-10) X.set(1, 0, 0).addScaledVector(Y, -Y.x);
  X.normalize();
  Z.crossVectors(X, Y);
  M.makeBasis(X, Y, Z);
  return out.setFromRotationMatrix(M);
}

/**
 * Pose the bones from the particles.
 * @param joints  particle world positions
 * @param space   the skinned mesh (bones live in its space, scale included)
 * @param bones   the figure's bones (bind layout of `SKELETON`)
 */
export function bonesFromJoints(joints: ArrayLike<number>, space: Object3D, bones: readonly Bone[]): void {
  M.copy(space.matrixWorld).invert();
  for (let i = 0; i < PARTICLES; i++) P[i].set(joints[i * 3], joints[i * 3 + 1], joints[i * 3 + 2]).applyMatrix4(M);
  const side = tmp;
  // Torso: hips and chest share the spine; each takes its own side axis.
  const midHip = joint.copy(P[RP.hipL]).add(P[RP.hipR]).multiplyScalar(0.5);
  const spine = spineV.copy(P[RP.shL]).add(P[RP.shR]).multiplyScalar(0.5).sub(midHip);
  basis(spine, side.copy(P[RP.hipR]).sub(P[RP.hipL]), Qh);
  basis(spine, side.copy(P[RP.shR]).sub(P[RP.shL]), Qc);
  const body = bones[BONE.body];
  body.position.set(0, 0, 0);
  body.quaternion.identity();
  const hips = bones[BONE.hips];
  // The hip joints sit 0.02 below the hips bone.
  hipsPos.copy(midHip).add(tmp.set(0, 0.02, 0).applyQuaternion(Qh));
  hips.position.copy(hipsPos);
  hips.quaternion.copy(Qh);
  const chest = bones[BONE.chest];
  chest.quaternion.copy(Qi.copy(Qh).invert().multiply(Qc));

  // Head: from the neck (on the chest) toward the head particle.
  const head = bones[BONE.head];
  const neck = joint.copy(head.position).applyQuaternion(Qc).add(hipsPos);
  basis(tmp.copy(P[RP.head]).sub(neck), X.set(1, 0, 0).applyQuaternion(Qc), Q);
  head.quaternion.copy(Qi.copy(Qc).invert().multiply(Q));

  // Limbs: each upper bone from its joint on the torso to the middle particle, then the lower bone.
  const limb = (upper: Bone, lower: Bone, mid: number, end: number, parentQ: Quaternion) => {
    const start = joint.copy(upper.position).applyQuaternion(parentQ).add(hipsPos);
    const sideAxis = sideV.set(1, 0, 0).applyQuaternion(parentQ);
    basis(tmp.copy(start).sub(P[mid]), sideAxis, Q);
    upper.quaternion.copy(Qi.copy(parentQ).invert().multiply(Q));
    Qp.copy(Q);
    basis(tmp.copy(P[mid]).sub(P[end]), sideAxis.set(1, 0, 0).applyQuaternion(Qp), Q);
    lower.quaternion.copy(Qi.copy(Qp).invert().multiply(Q));
  };
  limb(bones[BONE.legL], bones[BONE.shinL], RP.kneeL, RP.ankleL, Qh);
  limb(bones[BONE.legR], bones[BONE.shinR], RP.kneeR, RP.ankleR, Qh);
  limb(bones[BONE.armL], bones[BONE.foreL], RP.elbowL, RP.wristL, Qc);
  limb(bones[BONE.armR], bones[BONE.foreR], RP.elbowR, RP.wristR, Qc);
}

const rodAxis = new Vector3();
const rodRoll = new Quaternion();

/**
 * Place a rod-shaped object on a `StickBody`: centred between the two ends,
 * its local `axis` (unit) along end A → B, turned by `roll` about that axis.
 * The object's parent must have an identity world transform (the scene).
 */
export function poseRod(object: Object3D, ends: ArrayLike<number>, axis: Vector3, roll: number): void {
  object.position.set((ends[0] + ends[3]) / 2, (ends[1] + ends[4]) / 2, (ends[2] + ends[5]) / 2);
  rodAxis.set(ends[3] - ends[0], ends[4] - ends[1], ends[5] - ends[2]).normalize();
  object.quaternion.setFromUnitVectors(axis, rodAxis).multiply(rodRoll.setFromAxisAngle(axis, roll));
}
