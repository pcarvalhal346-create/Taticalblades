import {
  Bone,
  Quaternion,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Sprite,
  SpriteMaterial,
  Vector3,
  type BufferGeometry,
  type CanvasTexture,
  type Material,
} from 'three';
import type { Solid } from '../../game/mission/geometry';
import type { Npc, NpcState } from '../../game/mission/Npc';
import { planFall } from './fallPlan';
import { FootPlanter, solveLeg, type LegSolution } from './legIk';
import { createGaitPose, cycleRate, FOOT, gaitParams, gaitPose, SHIN_TO_ANKLE, THIGH, type GaitPose } from './gait';
import { missionGround, Ragdoll, RP, solidsNear, WATER_SURFACE } from './ragdoll';
import { StickBody } from './stickBody';
import { bonesFromJoints, jointsFromBones, poseRod } from './ragdollPose';
import { buildCharacter, CHARACTER_VARIANTS, SKELETON } from './characters/CharacterGenerator';
import { blinkAt, EYE_PITCH_MAX, EYE_YAW_MAX, lidAngle, saccadeAt } from './characters/faceMotion';
import { createCharacterMaterial } from './characters/characterMaterial';
import { glyphTexture, radialTexture } from './missionTextures';

type Role = 'guard' | 'target';

/** Stable small hash of an NPC id (variant and proportions). */
function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Shared geometry, materials and textures for the procedural NPC figures:
 * one skinned body mesh per character variant (built once per mission),
 * one character material, blob shadows, icons.
 */
export class FigureKit {
  readonly geo: Record<'blob' | 'pool' | 'baton', BufferGeometry>;
  readonly bodies: Record<Role, BufferGeometry[]>;
  readonly mat: Record<'body' | 'blob' | 'pool' | 'baton', Material>;
  readonly icons: Record<'suspicious' | 'alerted' | 'target', SpriteMaterial>;
  private readonly textures: CanvasTexture[];

  constructor() {
    this.bodies = { guard: CHARACTER_VARIANTS.guard.map(buildCharacter), target: CHARACTER_VARIANTS.target.map(buildCharacter) };
    const blob = new CircleGeometry(0.42, 20);
    blob.rotateX(-Math.PI / 2);
    const pool = new CircleGeometry(0.5, 20);
    pool.rotateX(-Math.PI / 2);
    // Baton carried by guards (what a disarm takes away).
    const baton = new CylinderGeometry(0.017, 0.019, 0.52, 10);
    this.geo = { blob, pool, baton };

    const blobTex = radialTexture(64, 0.1, 1);
    const q = glyphTexture('?', '#e8ad52');
    const a = glyphTexture('!', '#d0644f');
    const t = glyphTexture('target', '#e8ad52');
    this.textures = [blobTex, q, a, t];
    this.mat = {
      body: createCharacterMaterial({ cavity: true }),
      blob: new MeshBasicMaterial({ name: 'npc_blob', map: blobTex, color: '#000000', transparent: true, opacity: 0.5, depthWrite: false }),
      baton: new MeshStandardMaterial({ name: 'npc_baton', color: '#161718', roughness: 0.45, metalness: 0.3 }),
      pool: new MeshBasicMaterial({ name: 'npc_pool', color: '#2a0707', transparent: true, opacity: 0.85, depthWrite: false }),
    };
    const icon = (map: CanvasTexture) => new SpriteMaterial({ map, depthTest: false, transparent: true, fog: false });
    this.icons = { suspicious: icon(q), alerted: icon(a), target: icon(t) };
  }

  dispose(): void {
    for (const g of Object.values(this.geo)) g.dispose();
    for (const set of Object.values(this.bodies)) for (const g of set) g.dispose();
    for (const m of Object.values(this.mat)) m.dispose();
    for (const m of Object.values(this.icons)) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}

const ease = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** Hip joints sit this far to either side of the body's centre. */
const HIP_X = 0.095;
/** Feet to the top of the head, for planning falls. */
const BODY_LENGTH = 1.72;
// Scratch (no per-frame allocation).
const V = new Vector3();
const W = new Vector3();
const Y_AXIS = new Vector3(0, 1, 0);
const X_AXIS = new Vector3(1, 0, 0);
const Q1 = new Quaternion();
const Q2 = new Quaternion();
/** The baton cylinder (kit geometry): length along y, radius at the grip. */
const BATON_LENGTH = 0.52;
const BATON_RADIUS = 0.019;
const INV = new Matrix4();
const LEG_SOLUTION: LegSolution = { thighX: 0, thighZ: 0, knee: 0, reach: 0 };
const TAU = Math.PI * 2;
const wrapAngle = (a: number) => a - TAU * Math.floor((a + Math.PI) / TAU);

/**
 * One NPC: a skinned procedural character on an 18-bone skeleton, animated
 * procedurally (a heel-to-toe walk driven by where the feet must be, with
 * pelvis rise and fall, sway, list and counter-rotation; a ready stance
 * and a startle when something is noticed;
 * weight-shifting idle with breathing and feet planted by leg IK, head and
 * eye tracking toward a stimulus, blinks, takedown reactions whose falls keep
 * clear of walls). Reads simulation state; never changes it.
 */
export class NpcFigure {
  readonly root = new Group();
  private readonly bones: Bone[];
  private readonly body: Bone; // pivot at the feet (falls)
  private readonly hips: Bone;
  private readonly chest: Bone;
  private readonly head: Bone;
  private readonly legL: Bone;
  private readonly legR: Bone;
  private readonly armL: Bone;
  private readonly armR: Bone;
  private readonly shinL: Bone;
  private readonly shinR: Bone;
  private readonly foreL: Bone;
  private readonly foreR: Bone;
  private readonly eyes: [Bone, Bone];
  private readonly lids: [Bone, Bone];
  private readonly feet: [Bone, Bone];
  private readonly gaitP = gaitParams(1.3);
  private readonly gaitPose: GaitPose = createGaitPose();
  private readonly targets: [Vector3, Vector3] = [new Vector3(), new Vector3()];
  private readonly pitches = [0, 0];
  /** 0 relaxed … 1 ready stance (checking something, alerted), eased. */
  private ready = 0;
  /** 0 … 1: the off hand up at the radio while calling it in. */
  private radio = 0;
  private lastState: NpcState;
  /** Sim time a startle started (−∞: none). */
  private startleAt = -Infinity;
  private readonly gaze = { yaw: 0, pitch: 0 };
  private readonly planter = new FootPlanter();
  private readonly scale: number;
  /** The fall being simulated (from the moment the figure goes down), and where the body was. */
  private ragdoll: Ragdoll | null = null;
  private fallX = 0;
  private fallZ = 0;
  private readonly joints = new Float64Array(13 * 3);
  private readonly mesh: SkinnedMesh;
  private readonly icon: Sprite;
  private readonly marker: Sprite | null;
  private readonly pool: Mesh;
  private readonly baton: Mesh | null;
  private batonBody: StickBody | null = null;
  /** Set by the scene: hides the status icon when the NPC is right next to the camera. */
  near = false;
  private phase = 0;
  /** 0 idle … 1 walking, eased so gait changes blend instead of snapping. */
  private gait = 0;
  /** Displayed yaw, turning smoothly toward the simulation's yaw. */
  private yaw: number;
  private headYaw = 0;
  private readonly idleSeed: number;
  /** Blinks and saccades (other hash bits than idleSeed, so figures do not blink in step). */
  private readonly faceSeed: number;

  constructor(
    private readonly kit: FigureKit,
    readonly npc: Npc,
    private readonly solids: readonly Solid[] = [],
  ) {
    const isTarget = npc.role === 'target';
    const h = hashId(npc.id);
    const variants = kit.bodies[isTarget ? 'target' : 'guard'];
    this.idleSeed = (h % 1000) / 1000;
    this.faceSeed = ((h >>> 10) % 10007) / 10.007;
    this.root.name = `npc:${npc.id}`;
    this.yaw = npc.yaw;

    this.bones = SKELETON.map(([name, , x, y, z]) => {
      const b = new Bone();
      b.name = name;
      b.position.set(x, y, z);
      return b;
    });
    SKELETON.forEach(([, parent], i) => {
      if (parent >= 0) this.bones[parent].add(this.bones[i]);
    });
    [this.body, this.hips, this.chest, this.head, this.legL, this.shinL, this.legR, this.shinR, this.armL, this.foreL, this.armR, this.foreR] = this.bones;
    this.eyes = [this.bones[12], this.bones[13]];
    this.lids = [this.bones[14], this.bones[15]];
    this.feet = [this.bones[16], this.bones[17]];
    this.lastState = npc.state;
    // Yaw first so a fall can turn toward open ground; thighs swing, then splay.
    this.body.rotation.order = 'YXZ';
    this.legL.rotation.order = this.legR.rotation.order = 'ZXY';

    this.mesh = new SkinnedMesh(variants[h % variants.length], kit.mat.body);
    this.mesh.name = 'npcBody';
    this.mesh.add(this.body);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new Skeleton(this.bones));
    // Generous fixed bounds: covers falls and outstretched arms around the feet.
    this.mesh.boundingSphere = new Sphere(new Vector3(0, 0.9, 0), 2.1);
    // Slight height variation between people (proportions stay human).
    const scale = 0.96 + ((h >>> 8) % 100) / 1000;
    this.scale = scale;
    this.mesh.scale.setScalar(scale);
    this.root.add(this.mesh);

    this.baton = npc.armed ? new Mesh(kit.geo.baton, kit.mat.baton) : null;
    if (this.baton) {
      // Held in the right fist, pointing forward and down.
      this.baton.position.set(0.0, -0.33, -0.1);
      this.baton.rotation.x = 0.6;
      this.foreR.add(this.baton);
    }
    // Figures move, while the shadow map is static (rendered once per
    // level): they use blob shadows instead of casting into the map.

    const blob = new Mesh(kit.geo.blob, kit.mat.blob);
    blob.position.y = 0.015;
    blob.renderOrder = 1;
    this.root.add(blob);

    this.pool = new Mesh(kit.geo.pool, kit.mat.pool);
    this.pool.position.set(0, 0.018, -0.9);
    this.pool.visible = false;
    this.pool.renderOrder = 1;
    this.root.add(this.pool);

    this.icon = new Sprite(kit.icons.suspicious);
    this.icon.scale.setScalar(0.34);
    this.icon.position.y = 2.15;
    this.icon.visible = false;
    this.icon.renderOrder = 10;
    this.root.add(this.icon);

    this.marker = isTarget ? new Sprite(kit.icons.target) : null;
    if (this.marker) {
      this.marker.scale.setScalar(0.3);
      this.marker.position.y = 2.2;
      this.marker.renderOrder = 10;
      this.root.add(this.marker);
    }
  }

  /** @param simTime simulation clock (for reaction timing) */
  update(dt: number, simTime: number, bloodEffects: boolean, reduceMotion: boolean): void {
    const n = this.npc;
    // A hidden body is in a bin.
    this.root.visible = !n.hidden;
    if (n.hidden) return;
    this.root.position.set(n.x, 0, n.z);
    // Turn smoothly (visual only: perception uses the simulation's yaw).
    const dy = wrapAngle(n.yaw - this.yaw);
    this.yaw = reduceMotion || n.isDown || Math.abs(dy) > 2.6 ? n.yaw : this.yaw + dy * Math.min(1, dt * 9);
    this.root.rotation.y = this.yaw;

    // Status icon.
    const suspicious = n.state === 'suspicious' || n.state === 'investigate' || n.state === 'search';
    const alerted = n.state === 'alerted' || n.state === 'stunned' || n.state === 'spotting';
    this.icon.visible = (suspicious || alerted) && !this.near;
    if (this.icon.visible) this.icon.material = alerted ? this.kit.icons.alerted : this.kit.icons.suspicious;
    if (this.marker) {
      this.marker.visible = !n.isDown && n.state !== 'subdued';
      if (!reduceMotion) this.marker.position.y = 2.2 + Math.sin(simTime * 2.4) * 0.05;
    }

    if (this.baton && !n.armed) this.dropBaton(dt);
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.hips.position.set(0, 0.94, 0);
    this.hips.rotation.set(0, 0, 0);
    this.chest.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    for (const b of [this.legL, this.legR, this.armL, this.armR]) b.rotation.set(0, 0, 0);
    this.armL.rotation.z = -0.06;
    this.armR.rotation.z = 0.06;
    this.shinL.rotation.x = this.shinR.rotation.x = 0;
    this.feet[0].rotation.set(0, 0, 0);
    this.feet[1].rotation.set(0, 0, 0);
    this.foreL.rotation.x = this.foreR.rotation.x = 0.15;
    // A guard who was going about their round and notices something flinches.
    const calm = this.lastState === 'patrol' || this.lastState === 'return';
    if (calm && n.state === 'suspicious') this.startleAt = simTime;
    this.lastState = n.state;
    if (n.isDown || n.state === 'subdued' || n.stunned) this.planter.release();
    if (!n.isDown) this.ragdoll = null;
    if (n.isDown) {
      // Eyes close as the figure goes down.
      this.poseFace(simTime, true, Math.min(1, (simTime - n.downAt) / 0.5), 0, 0, 0);
      return this.poseDown(dt, simTime - n.downAt, bloodEffects);
    }
    if (n.state === 'subdued') {
      this.poseFace(simTime, true, 0, 1, 0, -0.1);
      // Brief stiffening while the sequence closes in.
      this.body.rotation.set(0.12, 0, 0);
      this.armL.rotation.x = this.armR.rotation.x = 0.3;
      this.head.rotation.x = 0.2;
      return;
    }
    if (n.stunned) {
      this.poseFace(simTime, reduceMotion, 0, 1, 0, 0);
      return this.poseStunned(simTime - n.disarmedAt, reduceMotion);
    }

    // Walk: the feet follow a heel-to-toe cycle (gait.ts) whose rate
    // matches the speed, so a foot on the ground never slides; leg IK turns
    // the ankle targets into hip and knee angles (placeLegs).
    const moving = n.speed > 0.05;
    this.gait += ((moving ? 1 : 0) - this.gait) * Math.min(1, dt * 5);
    const g = this.gait;
    const v = Math.max(n.speed, 0.4) / this.scale;
    const gp = gaitParams(v, this.gaitP);
    if (moving) this.phase += dt * cycleRate(v, gp);
    const pose = gaitPose(this.phase, gp, g, this.gaitPose);
    const L = pose.left;
    const R = pose.right;
    const armed = this.npc.armed;
    // Ready stance while something is being checked or the guard is alerted.
    this.ready += ((suspicious || alerted ? 1 : 0) - this.ready) * Math.min(1, dt * 3);
    const ready = this.ready;
    // Pelvis: rises over the standing leg (from the legs' reach), shifts over
    // it, drops on the swing side, turns forward with the swinging leg.
    const cyc = TAU * (this.phase - 0.3);
    this.hips.position.y = pose.hipY + 0.02 - 0.035 * ready;
    this.hips.position.x = -0.018 * g * Math.cos(cyc);
    this.hips.rotation.y = 0.12 * g * (L.z - R.z);
    this.hips.rotation.z = -0.035 * g * Math.cos(cyc);
    this.hips.rotation.x = 0.04 * ready;
    // Chest turns against the pelvis; a lean when walking or ready.
    this.chest.rotation.y = -this.hips.rotation.y * 1.8;
    this.chest.rotation.x = 0.04 * g + 0.08 * ready;
    this.chest.rotation.z = -this.hips.rotation.z * 0.6;
    // Arms swing against the legs (the left arm forward as the left foot is behind).
    this.armL.rotation.x = L.z * 0.9 * g;
    this.armR.rotation.x = R.z * 0.9 * g * (armed ? 0.45 : 1);
    this.foreL.rotation.x = 0.22 + Math.max(0, this.armL.rotation.x) * 0.9 + 0.1 * g;
    this.foreR.rotation.x = (armed ? 0.55 : 0.22) + Math.max(0, this.armR.rotation.x) * 0.9 + 0.1 * g;
    // Ready: the baton comes up in front, the off hand up a little.
    this.armR.rotation.x += (armed ? 0.5 : 0.2) * ready;
    this.foreR.rotation.x += (armed ? 0.55 : 0.4) * ready;
    this.armL.rotation.x += 0.15 * ready;
    this.foreL.rotation.x += 0.35 * ready;
    // Calling it in: the off hand goes up to the radio on the vest.
    this.radio += ((n.state === 'spotting' ? 1 : 0) - this.radio) * Math.min(1, dt * 6);
    if (this.radio > 0.01) {
      const k = this.radio;
      this.armL.rotation.x += (0.5 - this.armL.rotation.x) * k;
      this.armL.rotation.z += (0.38 - this.armL.rotation.z) * k;
      this.foreL.rotation.x += (2.05 - this.foreL.rotation.x) * k;
      this.head.rotation.z = -0.12 * k;
    }
    // Startle: a fast flinch (shoulders and arms come up, a dip, the chest
    // pulls back) that fades within a second.
    const st = simTime - this.startleAt;
    const startle = reduceMotion || st > 0.9 ? 0 : st < 0.08 ? st / 0.08 : Math.exp(-(st - 0.08) * 5);
    if (startle > 0) {
      this.chest.rotation.x -= 0.14 * startle;
      this.armL.rotation.z -= 0.18 * startle;
      this.armR.rotation.z += 0.18 * startle;
      this.foreL.rotation.x += 0.3 * startle;
      this.foreR.rotation.x += 0.3 * startle;
      this.hips.position.y -= 0.025 * startle;
    }

    // Idle: slow weight shift and breathing (not with reduce motion).
    if (!reduceMotion) {
      const t = simTime + this.idleSeed * 40;
      const idle = 1 - g;
      this.hips.position.x += Math.sin(t * 0.45) * 0.014 * idle;
      this.hips.rotation.z += Math.sin(t * 0.45) * 0.02 * idle;
      this.chest.rotation.x += Math.sin(t * 1.7) * 0.012 * idle;
      this.armL.rotation.z -= Math.sin(t * 1.7) * 0.01 * idle;
      this.armR.rotation.z += Math.sin(t * 1.7) * 0.01 * idle;
      // The weight shift lowers the pelvis a touch; leg IK bends the unloaded knee.
      this.hips.position.y -= Math.abs(Math.sin(t * 0.45)) * 0.008 * idle;
    }

    // Head: looks toward the stimulus when one is being checked, around while searching.
    let lookYaw = 0;
    if (n.stimulus && (suspicious || alerted)) {
      const want = Math.atan2(-(n.stimulus.x - n.x), -(n.stimulus.z - n.z));
      lookYaw = Math.max(-1.1, Math.min(1.1, wrapAngle(want - this.yaw)));
    } else if (n.state === 'search' && !reduceMotion) lookYaw = Math.sin(simTime * 1.4) * 0.7;
    else if (!reduceMotion) lookYaw = Math.sin(simTime * 0.23 + this.idleSeed * 9) * 0.25 * (1 - g);
    // The head snaps round in a startle, turns at an easy pace otherwise.
    this.headYaw += (lookYaw - this.headYaw) * Math.min(1, dt * (startle > 0 ? 14 : 4));
    // Split the turn between chest and head like a person does.
    this.chest.rotation.y += this.headYaw * 0.3;
    this.head.rotation.y = this.headYaw * 0.7 - this.chest.rotation.y * 0.5;
    // Keep the gaze level over the lean.
    this.head.rotation.x = -0.04 * g - 0.06 * ready + 0.08 * startle;
    this.placeLegs(dt, g, pose);
    // Eyes lead the head toward the stimulus (the head is still turning), and wander at rest.
    const lead = n.stimulus && (suspicious || alerted) ? lookYaw - this.headYaw : null;
    this.poseFace(simTime, reduceMotion, 0, alerted ? 1 : suspicious ? 0.4 : 0, lead, 0);
  }

  /**
   * Legs to their ankle targets. Walking, the targets come from the gait
   * cycle. Standing still or turning on the spot, the feet stay where they
   * were put down (the hips sway and turn above them) and step when they fall
   * too far behind; the two blend as the figure starts or stops. The feet
   * then take their pitch to the ground (flat when standing, heel or toe
   * when walking) whatever the shin's angle.
   */
  private placeLegs(dt: number, gait: number, pose: GaitPose): void {
    const n = this.npc;
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    const sc = this.scale;
    for (let i = 0; i < 2; i++) {
      const f = i === 0 ? pose.left : pose.right;
      // Figure frame → world: turn by the yaw, scale, move to the NPC.
      this.targets[i].set(n.x + (f.x * c + f.z * s) * sc, f.y * sc, n.z + (-f.x * s + f.z * c) * sc);
      this.pitches[i] = f.pitch;
    }
    if (gait > 0.3) this.planter.release();
    else {
      const w = (1 - gait / 0.3) ** 2;
      const hx = HIP_X * sc;
      // Feet under the hips: local (∓HIP_X, 0) turned by the figure's yaw.
      const planted = this.planter.update(dt, n.x - hx * c, n.z + hx * s, n.x + hx * c, n.z - hx * s);
      for (let i = 0; i < 2; i++) {
        const t = this.targets[i];
        t.x += (planted[i].x - t.x) * w;
        t.y += (FOOT.ankleY * sc + planted[i].lift - t.y) * w;
        t.z += (planted[i].z - t.z) * w;
        this.pitches[i] *= 1 - w;
      }
    }
    this.root.updateMatrixWorld(true);
    INV.copy(this.hips.matrixWorld).invert();
    for (let i = 0; i < 2; i++) {
      const leg = i === 0 ? this.legL : this.legR;
      const shin = i === 0 ? this.shinL : this.shinR;
      V.copy(this.targets[i]).applyMatrix4(INV).sub(leg.position);
      const sol = solveLeg(V.x, V.y, V.z, THIGH, SHIN_TO_ANKLE, LEG_SOLUTION);
      leg.rotation.x = sol.thighX;
      leg.rotation.z = sol.thighZ;
      shin.rotation.x = sol.knee;
    }
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) {
      // Foot orientation in the world: the figure's heading, pitched to the ground.
      (i === 0 ? this.shinL : this.shinR).getWorldQuaternion(Q1).invert();
      Q2.setFromAxisAngle(X_AXIS, this.pitches[i]).premultiply(this.root.quaternion);
      this.feet[i].quaternion.copy(Q1.multiply(Q2));
    }
  }

  /**
   * Eyes and lids. `closed` forces the lids shut (0…1, blinks add to it),
   * `wide` opens them in alarm, `lead` turns the eyes toward a look target
   * (null: idle saccades), `pitch` tilts the gaze.
   */
  private poseFace(simTime: number, still: boolean, closed: number, wide: number, lead: number | null, pitch: number): void {
    const seed = this.faceSeed;
    if (lead !== null || still) {
      this.gaze.yaw = lead ?? 0;
      this.gaze.pitch = 0;
    } else saccadeAt(simTime, seed, this.gaze);
    const yaw = Math.max(-EYE_YAW_MAX, Math.min(EYE_YAW_MAX, this.gaze.yaw));
    const p = Math.max(-EYE_PITCH_MAX, Math.min(EYE_PITCH_MAX, this.gaze.pitch + pitch));
    // Blinks are not motion the player needs to be spared, so they stay with Reduce motion.
    const shut = Math.max(closed, blinkAt(simTime, seed) * (1 - wide * 0.5));
    const lid = lidAngle(shut, wide, p);
    for (let i = 0; i < 2; i++) {
      this.eyes[i].rotation.set(p, yaw, 0, 'YXZ');
      this.lids[i].rotation.set(lid, 0, 0);
    }
  }

  /**
   * Down: a ragdoll takes over from the standing pose. The reaction sets the
   * first push (knees giving, legs taken away, a slump to the side) and the
   * fall plan turns it toward open ground; from there the body falls under
   * gravity, against the ground and the solids around it, and comes to rest.
   */
  private poseDown(dt: number, t: number, bloodEffects: boolean): void {
    const n = this.npc;
    if (!this.ragdoll) this.startRagdoll();
    const r = this.ragdoll!;
    // A carried or dropped body: the ragdoll moves with it and settles again.
    if (n.x !== this.fallX || n.z !== this.fallZ) {
      r.translate(n.x - this.fallX, n.z - this.fallZ);
      this.fallX = n.x;
      this.fallZ = n.z;
    }
    r.update(dt);
    bonesFromJoints(r.pos, this.mesh, this.bones);
    // The pool spreads under the chest once the body is down.
    const p = r.pos;
    V.set((p[RP.shL * 3] + p[RP.shR * 3]) / 2, 0, (p[RP.shL * 3 + 2] + p[RP.shR * 3 + 2]) / 2);
    this.root.worldToLocal(V);
    this.pool.position.set(V.x, 0.018, V.z);
    this.pool.visible = bloodEffects && n.downKind === 'eliminate' && t > 0.9;
    if (this.pool.visible) this.pool.scale.setScalar(Math.min(1, (t - 0.9) / 2.5) * 0.9 + 0.1);
    this.icon.visible = false;
  }

  private startRagdoll(): void {
    const n = this.npc;
    this.root.updateMatrixWorld(true);
    jointsFromBones(this.bones, this.joints);
    const r = new Ragdoll(this.joints, this.scale, {
      solids: solidsNear(this.solids, n.x, n.z, 3),
      // Water is lower ground: a body at the edge ends up at the surface.
      ground: missionGround(this.solids),
    });
    // Falls away from the player: forward when hit from behind, backward otherwise; slumps go to the side.
    const reaction = n.downReaction;
    const dir = n.hitFromBehind ? -1 : 1;
    const side = reaction !== 'collapse' && reaction !== 'sweep';
    const lx = side ? -1 : 0;
    const lz = side ? 0 : dir;
    const plan = planFall(n.x, n.z, this.yaw, lx, lz, BODY_LENGTH * this.scale, this.solids);
    const a = this.yaw + plan.turn;
    const fx = lx * Math.cos(a) + lz * Math.sin(a);
    const fz = -lx * Math.sin(a) + lz * Math.cos(a);
    // The figure's own forward (knees fold this way).
    const kx = -Math.sin(this.yaw);
    const kz = -Math.cos(this.yaw);
    const top = (speed: number, up = 0) => {
      for (const i of [RP.shL, RP.shR, RP.head]) r.push(i, fx * speed, up, fz * speed);
    };
    const knees = (speed: number, down: number) => {
      for (const i of [RP.kneeL, RP.kneeR]) r.push(i, kx * speed, -down, kz * speed);
      for (const i of [RP.hipL, RP.hipR]) r.push(i, 0, -down, 0);
    };
    if (reaction === 'collapse') {
      top(1.2);
      knees(0.9, 0.6);
    } else if (reaction === 'sweep') {
      // Footing taken away: the feet go out the other way, the body drops flat.
      for (const i of [RP.ankleL, RP.ankleR]) r.push(i, -fx * 3, 0.9, -fz * 3);
      top(1.4, -0.3);
    } else {
      // Slump: knees give first, then the weight goes over to the side.
      knees(0.6, 0.7);
      top(1.1);
    }
    this.ragdoll = r;
    this.fallX = n.x;
    this.fallZ = n.z;
  }

  /** Disarmed: staggers back, arms up, swaying while the stun runs. */
  private poseStunned(t: number, reduceMotion: boolean): void {
    const hit = ease(t / 0.3);
    const sway = reduceMotion ? 0 : Math.sin(t * 6) * 0.1 * Math.max(0.3, 1 - t / 3);
    this.hips.position.y = 0.94 - hit * 0.08;
    this.body.rotation.set(hit * 0.16, 0, sway);
    this.chest.rotation.set(hit * 0.12, sway * 2, 0);
    this.legL.rotation.x = -hit * 0.25;
    this.legR.rotation.x = hit * 0.3;
    this.armL.rotation.x = hit * 1.15;
    this.armR.rotation.x = hit * 0.9 + sway;
  }

  /**
   * The baton leaves the hand as a rigid body: it is thrown clear of the
   * guard's grip, tumbles, bounces off the ground or a crate, rolls a little
   * and lies still (world space, so it stays put if the guard moves).
   */
  private dropBaton(dt: number): void {
    const baton = this.baton!;
    if (!this.batonBody) {
      const n = this.npc;
      const space = this.root.parent ?? this.root;
      baton.updateWorldMatrix(true, false);
      baton.getWorldPosition(V);
      const ax = W.set(0, 1, 0).transformDirection(baton.matrixWorld);
      const body = new StickBody(BATON_LENGTH * this.scale, BATON_RADIUS * this.scale, { solids: solidsNear(this.solids, n.x, n.z, 2), ground: missionGround(this.solids, true), water: WATER_SURFACE });
      // Knocked out of the hand: forward and to the guard's right, spinning end over end.
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      body.launch(V.x, V.y, V.z, ax.x, ax.y, ax.z, fx * 0.9 + rx * 0.5, 0.6, fz * 0.9 + rz * 0.5, 7);
      this.batonBody = body;
      space.add(baton);
      baton.scale.setScalar(this.scale);
    }
    if (this.batonBody.asleep) return;
    this.batonBody.update(dt);
    poseRod(baton, this.batonBody.pos, Y_AXIS, this.batonBody.roll);
  }

  dispose(): void {
    // Geometry and materials belong to the kit.
    this.baton?.removeFromParent();
    this.root.removeFromParent();
  }
}
