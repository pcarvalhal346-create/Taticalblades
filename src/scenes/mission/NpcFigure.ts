import {
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  type BufferGeometry,
  type CanvasTexture,
  type Material,
} from 'three';
import type { Npc } from '../../game/mission/Npc';
import { glyphTexture, radialTexture } from './missionTextures';

/**
 * Shared geometry, materials and textures for placeholder NPC figures
 * (grey-box mannequins, deliberately not realistic people).
 */
export class FigureKit {
  readonly geo: Record<'leg' | 'arm' | 'torso' | 'vest' | 'head' | 'helmet' | 'blob' | 'pool' | 'hips' | 'baton', BufferGeometry>;
  readonly mat: Record<'guard' | 'vest' | 'target' | 'targetShirt' | 'head' | 'boots' | 'blob' | 'pool' | 'baton', Material>;
  readonly icons: Record<'suspicious' | 'alerted' | 'target', SpriteMaterial>;
  private readonly textures: CanvasTexture[];

  constructor() {
    const legGeo = new CapsuleGeometry(0.075, 0.72, 4, 8);
    legGeo.translate(0, -0.44, 0);
    const armGeo = new CapsuleGeometry(0.055, 0.5, 4, 8);
    armGeo.translate(0, -0.3, 0);
    const torso = new CapsuleGeometry(0.17, 0.3, 4, 10);
    torso.scale(1, 1, 0.68);
    torso.translate(0, 0.3, 0);
    const vest = new BoxGeometry(0.38, 0.36, 0.27);
    vest.translate(0, 0.34, 0);
    const hips = new BoxGeometry(0.3, 0.16, 0.2);
    const head = new SphereGeometry(0.105, 14, 10);
    head.translate(0, 0.74, 0);
    const helmet = new SphereGeometry(0.125, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
    helmet.translate(0, 0.76, 0);
    const blob = new CircleGeometry(0.42, 20);
    blob.rotateX(-Math.PI / 2);
    const pool = new CircleGeometry(0.5, 20);
    pool.rotateX(-Math.PI / 2);
    // Placeholder baton carried by guards (what a disarm takes away).
    const baton = new CylinderGeometry(0.017, 0.019, 0.52, 8);
    this.geo = { leg: legGeo, arm: armGeo, torso, vest, head, helmet, blob, pool, hips, baton };

    const blobTex = radialTexture(64, 0.1, 1);
    const q = glyphTexture('?', '#e8ad52');
    const a = glyphTexture('!', '#d0644f');
    const t = glyphTexture('target', '#e8ad52');
    this.textures = [blobTex, q, a, t];
    this.mat = {
      guard: new MeshStandardMaterial({ name: 'npc_fatigues', color: '#4b5045', roughness: 0.9 }),
      vest: new MeshStandardMaterial({ name: 'npc_vest', color: '#25282a', roughness: 0.75 }),
      target: new MeshStandardMaterial({ name: 'npc_coat', color: '#2b2c31', roughness: 0.7 }),
      targetShirt: new MeshStandardMaterial({ name: 'npc_shirt', color: '#8d8a83', roughness: 0.8 }),
      head: new MeshStandardMaterial({ name: 'npc_mannequin', color: '#6f6b66', roughness: 0.6 }),
      boots: new MeshStandardMaterial({ name: 'npc_boots', color: '#1b1c1d', roughness: 0.8 }),
      blob: new MeshBasicMaterial({ name: 'npc_blob', map: blobTex, color: '#000000', transparent: true, opacity: 0.45, depthWrite: false }),
      baton: new MeshStandardMaterial({ name: 'npc_baton', color: '#161718', roughness: 0.55, metalness: 0.2 }),
      pool: new MeshBasicMaterial({ name: 'npc_pool', color: '#2a0707', transparent: true, opacity: 0.85, depthWrite: false }),
    };
    const icon = (map: CanvasTexture) => new SpriteMaterial({ map, depthTest: false, transparent: true, fog: false });
    this.icons = { suspicious: icon(q), alerted: icon(a), target: icon(t) };
  }

  dispose(): void {
    for (const g of Object.values(this.geo)) g.dispose();
    for (const m of Object.values(this.mat)) m.dispose();
    for (const m of Object.values(this.icons)) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}

const ease = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const easeIn = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u);

/**
 * One NPC: a pivot hierarchy animated procedurally (walk cycle, idle,
 * takedown reactions). Reads simulation state; never changes it.
 */
export class NpcFigure {
  readonly root = new Group();
  private readonly body = new Group(); // pivot at the feet (falls)
  private readonly hips = new Group();
  private readonly chest = new Group();
  private readonly legL = new Group();
  private readonly legR = new Group();
  private readonly armL = new Group();
  private readonly armR = new Group();
  private readonly icon: Sprite;
  private readonly marker: Sprite | null;
  private readonly pool: Mesh;
  private readonly baton: Mesh | null;
  private batonDropped = false;
  /** Set by the scene: hides the status icon when the NPC is right next to the camera. */
  near = false;
  private phase = 0;

  constructor(private readonly kit: FigureKit, readonly npc: Npc) {
    const isTarget = npc.role === 'target';
    const cloth = isTarget ? kit.mat.target : kit.mat.guard;
    this.root.name = `npc:${npc.id}`;
    this.hips.position.y = 0.94;
    this.hips.add(new Mesh(kit.geo.hips, cloth));
    this.chest.add(new Mesh(kit.geo.torso, cloth), new Mesh(kit.geo.head, kit.mat.head));
    this.chest.add(new Mesh(kit.geo.vest, isTarget ? kit.mat.targetShirt : kit.mat.vest));
    if (!isTarget) this.chest.add(new Mesh(kit.geo.helmet, kit.mat.vest));
    if (isTarget) {
      // Shirt: a thin panel on the front (−Z) only.
      const shirt = this.chest.children[2];
      shirt.scale.set(0.5, 0.85, 0.3);
      shirt.position.z = -0.095;
    }
    this.hips.add(this.chest);
    for (const [leg, x] of [[this.legL, -0.1], [this.legR, 0.1]] as const) {
      leg.position.set(x, 0, 0);
      leg.add(new Mesh(kit.geo.leg, cloth));
      this.hips.add(leg);
    }
    for (const [arm, x] of [[this.armL, -0.23], [this.armR, 0.23]] as const) {
      arm.position.set(x, 0.52, 0);
      arm.add(new Mesh(kit.geo.arm, cloth));
      this.chest.add(arm);
    }
    this.baton = npc.armed ? new Mesh(kit.geo.baton, kit.mat.baton) : null;
    if (this.baton) {
      // Held in the right hand, pointing forward.
      this.baton.position.set(0, -0.6, -0.12);
      this.baton.rotation.x = Math.PI / 2 - 0.25;
      this.armR.add(this.baton);
    }
    this.body.add(this.hips);
    this.root.add(this.body);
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
    this.root.rotation.y = n.yaw;

    // Status icon.
    const suspicious = n.state === 'suspicious' || n.state === 'investigate' || n.state === 'search';
    const alerted = n.state === 'alerted' || n.state === 'stunned' || n.state === 'spotting';
    this.icon.visible = (suspicious || alerted) && !this.near;
    if (this.icon.visible) this.icon.material = alerted ? this.kit.icons.alerted : this.kit.icons.suspicious;
    if (this.marker) {
      this.marker.visible = !n.isDown && n.state !== 'subdued';
      if (!reduceMotion) this.marker.position.y = 2.2 + Math.sin(simTime * 2.4) * 0.05;
    }

    if (this.baton && !n.armed) this.dropBaton(simTime - n.disarmedAt);
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.chest.rotation.set(0, 0, 0);
    if (n.isDown) return this.poseDown(simTime - n.downAt, bloodEffects);
    if (n.state === 'subdued') {
      // Brief stiffening while the sequence closes in.
      this.body.rotation.set(0.12, 0, 0);
      this.armL.rotation.x = this.armR.rotation.x = 0.3;
      return;
    }
    if (n.stunned) return this.poseStunned(simTime - n.disarmedAt, reduceMotion);

    // Walk cycle scaled by speed; idle breathing otherwise.
    const moving = n.speed > 0.05;
    this.phase += dt * (moving ? n.speed * 5.2 : 1.6);
    const swing = moving ? Math.min(1, n.speed / 1.5) * 0.55 : 0;
    const s = Math.sin(this.phase);
    this.legL.rotation.x = s * swing;
    this.legR.rotation.x = -s * swing;
    this.armL.rotation.x = -s * swing * 0.7;
    this.armR.rotation.x = s * swing * 0.7;
    this.hips.position.y = 0.94 + (moving ? Math.abs(Math.cos(this.phase)) * 0.03 : 0);
    this.chest.rotation.x = moving ? 0.06 : Math.sin(this.phase) * 0.012;
    // Looking around while searching.
    this.chest.rotation.y = n.state === 'search' ? Math.sin(simTime * 1.4) * 0.35 : 0;
  }

  private poseDown(t: number, bloodEffects: boolean): void {
    const n = this.npc;
    const reaction = n.downReaction;
    // Falls away from the player: forward when hit from behind, backward otherwise.
    const dir = n.hitFromBehind ? -1 : 1;
    this.legL.rotation.x = this.legR.rotation.x = 0;
    this.pool.visible = false;
    if (reaction === 'collapse') {
      // Knees give, then the body tips over.
      const knees = ease(t / 0.35);
      const fall = easeIn((t - 0.15) / 0.65);
      this.legL.rotation.x = this.legR.rotation.x = knees * 0.5 * (1 - fall);
      this.hips.position.y = 0.94 - knees * 0.25 * (1 - fall);
      this.body.rotation.set(dir * fall * (Math.PI / 2), 0, 0);
      this.body.position.y = fall * 0.17;
      this.armL.rotation.x = this.armR.rotation.x = -dir * fall * 2.6;
      this.pool.position.z = dir * 0.9;
      this.pool.visible = bloodEffects && n.downKind === 'eliminate' && t > 0.9;
      if (this.pool.visible) this.pool.scale.setScalar(Math.min(1, (t - 0.9) / 2.5) * 0.9 + 0.1);
    } else if (reaction === 'sweep') {
      // Footing taken away: legs go out, a fast fall flat.
      const kick = ease(t / 0.2);
      const fall = easeIn(t / 0.45);
      this.legL.rotation.x = -dir * kick * 0.9 * (1 - fall * 0.8);
      this.legR.rotation.x = -dir * kick * 0.6 * (1 - fall * 0.8);
      this.hips.position.y = 0.94;
      this.body.rotation.set(dir * fall * (Math.PI / 2), 0, 0.2 * fall);
      this.body.position.y = fall * 0.15;
      this.armL.rotation.x = -dir * fall * 1.4;
      this.armR.rotation.x = -dir * fall * 2.2;
    } else {
      // Slump: drop to the knees, then fall onto the side.
      const kneel = ease(t / 0.45);
      const side = easeIn((t - 0.35) / 0.6);
      this.legL.rotation.x = this.legR.rotation.x = -kneel * 1.2 * (1 - side * 0.6);
      this.hips.position.y = 0.94 - kneel * 0.42;
      this.body.rotation.set(0, 0, side * (Math.PI / 2) * 0.95);
      this.body.position.y = side * 0.12;
      this.armL.rotation.x = this.armR.rotation.x = side * 0.6;
    }
    this.icon.visible = false;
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

  /** The baton leaves the hand and falls in front of the guard (root space). */
  private dropBaton(t: number): void {
    const baton = this.baton!;
    if (!this.batonDropped) {
      this.batonDropped = true;
      this.root.add(baton);
    }
    const u = easeIn(Math.min(1, t / 0.45));
    baton.position.set(0.25 + u * 0.15, 0.95 - u * 0.93, -0.25 - u * 0.4);
    baton.rotation.set(0.4 + u * 1.17, 0, u * 0.9);
  }

  dispose(): void {
    // Geometry and materials belong to the kit.
    this.root.removeFromParent();
  }
}
