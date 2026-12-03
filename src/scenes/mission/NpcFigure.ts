import {
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector2,
  type BufferGeometry,
  type CanvasTexture,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Npc } from '../../game/mission/Npc';
import { glyphTexture, radialTexture } from './missionTextures';

/** Body segments of a figure; each is one merged, vertex-coloured mesh (one draw call). */
type Segment = 'hips' | 'chest' | 'thigh' | 'shin' | 'upperArm' | 'forearm';
type Role = 'guard' | 'target';

/** Part placed in a segment: geometry already in segment space, plus its colour. */
type Part = [BufferGeometry, string];

const tmpColor = new Color();

/** Bake a flat colour into a non-indexed geometry so parts can be merged into one draw call. */
function paint(g: BufferGeometry, color: string): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  for (const key of Object.keys(out.attributes)) if (key !== 'position' && key !== 'normal') out.deleteAttribute(key);
  tmpColor.set(color); // hex is sRGB; Color stores it in the linear working space
  const n = out.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3);
  out.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return out;
}

function merge(parts: Part[]): BufferGeometry {
  const painted = parts.map(([g, c]) => paint(g, c));
  const merged = mergeGeometries(painted)!;
  for (const g of painted) g.dispose();
  return merged;
}

/** Tapered limb: a capsule-like lathe from radius r0 (top) to r1 (bottom), `length` long, hanging down from the origin. */
function limb(r0: number, r1: number, length: number, segments = 10): BufferGeometry {
  const pts: Vector2[] = [];
  const cap = 6;
  for (let i = 0; i <= cap; i++) {
    const a = (i / cap) * (Math.PI / 2);
    pts.push(new Vector2(Math.sin(a) * r1, -length - Math.cos(a) * r1 + r1));
  }
  for (let i = cap; i >= 0; i--) {
    const a = (i / cap) * (Math.PI / 2);
    pts.push(new Vector2(Math.sin(a) * r0, Math.cos(a) * r0 - r0 * 0.2));
  }
  return new LatheGeometry(pts, segments);
}

const PALETTE: Record<Role, { cloth: string; legs: string; top: string; skin: string; boots: string; gloves: string; head: string; belt: string }> = {
  guard: { cloth: '#4b5045', legs: '#434839', top: '#25282a', skin: '#6f6b66', boots: '#19191a', gloves: '#202122', head: '#2b2e2f', belt: '#1d1e1c' },
  target: { cloth: '#2b2c31', legs: '#222428', top: '#8d8a83', skin: '#6f6b66', boots: '#141414', gloves: '#5f5b56', head: '#1f1e1d', belt: '#121212' },
};

/**
 * Shared geometry, materials and textures for placeholder NPC figures
 * (stylised mannequins with grey heads, deliberately not realistic people).
 */
export class FigureKit {
  readonly geo: Record<'blob' | 'pool' | 'baton', BufferGeometry>;
  readonly parts: Record<Role, Record<Segment, BufferGeometry>>;
  readonly mat: Record<'body' | 'blob' | 'pool' | 'baton', Material>;
  readonly icons: Record<'suspicious' | 'alerted' | 'target', SpriteMaterial>;
  private readonly textures: CanvasTexture[];

  constructor() {
    this.parts = { guard: FigureKit.build('guard'), target: FigureKit.build('target') };
    const blob = new CircleGeometry(0.42, 20);
    blob.rotateX(-Math.PI / 2);
    const pool = new CircleGeometry(0.5, 20);
    pool.rotateX(-Math.PI / 2);
    // Placeholder baton carried by guards (what a disarm takes away).
    const baton = new CylinderGeometry(0.017, 0.019, 0.52, 8);
    this.geo = { blob, pool, baton };

    const blobTex = radialTexture(64, 0.1, 1);
    const q = glyphTexture('?', '#e8ad52');
    const a = glyphTexture('!', '#d0644f');
    const t = glyphTexture('target', '#e8ad52');
    this.textures = [blobTex, q, a, t];
    this.mat = {
      body: new MeshStandardMaterial({ name: 'npc_body', vertexColors: true, roughness: 0.82, metalness: 0.02 }),
      blob: new MeshBasicMaterial({ name: 'npc_blob', map: blobTex, color: '#000000', transparent: true, opacity: 0.45, depthWrite: false }),
      baton: new MeshStandardMaterial({ name: 'npc_baton', color: '#161718', roughness: 0.55, metalness: 0.2 }),
      pool: new MeshBasicMaterial({ name: 'npc_pool', color: '#2a0707', transparent: true, opacity: 0.85, depthWrite: false }),
    };
    const icon = (map: CanvasTexture) => new SpriteMaterial({ map, depthTest: false, transparent: true, fog: false });
    this.icons = { suspicious: icon(q), alerted: icon(a), target: icon(t) };
  }

  /**
   * Segment geometry in pivot space. Pivots: hips at 0.94 m; thighs hang
   * from the hip joints (knee at −0.43); shins from the knee (ankle at
   * −0.43); upper arms from the shoulders (elbow at −0.27); forearms from
   * the elbow. The figure faces −Z.
   */
  private static build(role: Role): Record<Segment, BufferGeometry> {
    const c = PALETTE[role];
    const target = role === 'target';
    // Hips / pelvis with a belt.
    const pelvis = new CapsuleGeometry(0.135, 0.1, 4, 12);
    pelvis.rotateZ(Math.PI / 2);
    pelvis.scale(1, 0.85, 0.7);
    const belt = new CylinderGeometry(0.168, 0.168, 0.05, 16, 1, true);
    belt.scale(1, 1, 0.68);
    belt.translate(0, 0.07, 0);
    const hips: Part[] = [[pelvis, c.legs], [belt, c.belt]];

    // Torso: a lathe from the waist to the shoulders, flattened front to back.
    const torsoPts = [
      [0.001, 0.02], [0.15, 0.03], [0.165, 0.12], [0.185, 0.3], [0.2, 0.44], [0.19, 0.52], [0.13, 0.58], [0.06, 0.6], [0.001, 0.6],
    ].map(([x, y]) => new Vector2(x, y));
    const torso = new LatheGeometry(torsoPts, 16);
    torso.scale(1, 1, 0.62);
    const neck = new CylinderGeometry(0.048, 0.055, 0.1, 10);
    neck.translate(0, 0.63, 0);
    const head = new SphereGeometry(0.1, 16, 12);
    head.scale(0.92, 1.08, 1);
    head.translate(0, 0.75, -0.005);
    const chest: Part[] = [[torso, c.cloth], [neck, c.skin], [head, c.skin]];
    for (const x of [-0.19, 0.19]) {
      const shoulder = new SphereGeometry(0.07, 10, 8);
      shoulder.scale(1, 0.85, 0.9);
      shoulder.translate(x, 0.52, 0);
      chest.push([shoulder, c.cloth]);
    }
    if (target) {
      // Open coat over a light shirt, collar up; short dark hair.
      const shirt = new RoundedBoxGeometry(0.15, 0.42, 0.05, 2, 0.02);
      shirt.translate(0, 0.33, -0.1);
      const collarL = new BoxGeometry(0.05, 0.12, 0.04);
      collarL.rotateZ(0.35);
      collarL.translate(-0.07, 0.56, -0.09);
      const collarR = collarL.clone();
      collarR.scale(-1, 1, 1);
      const hair = new SphereGeometry(0.104, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.42);
      hair.scale(0.94, 1.08, 1.02);
      hair.translate(0, 0.76, 0.006);
      const hem = new CylinderGeometry(0.17, 0.2, 0.24, 16, 1, true);
      hem.scale(1, 1, 0.66);
      hem.translate(0, -0.08, 0);
      chest.push([shirt, c.top], [collarL, c.cloth], [collarR, c.cloth], [hair, c.head]);
      hips.push([hem, c.cloth]);
    } else {
      // Plate-carrier style vest with pouches, helmet with a brim.
      const vest = new RoundedBoxGeometry(0.36, 0.34, 0.26, 2, 0.04);
      vest.translate(0, 0.34, 0);
      const pouches: Part[] = [-0.1, 0, 0.1].map((x) => {
        const p = new RoundedBoxGeometry(0.075, 0.09, 0.05, 1, 0.015);
        p.translate(x, 0.24, -0.14);
        return [p, '#2f3331'] as Part;
      });
      const helmet = new SphereGeometry(0.122, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
      helmet.scale(1, 0.9, 1.05);
      helmet.translate(0, 0.77, 0);
      const brim = new CylinderGeometry(0.13, 0.135, 0.02, 16);
      brim.scale(1, 1, 1.08);
      brim.translate(0, 0.765, -0.004);
      const radio = new RoundedBoxGeometry(0.05, 0.1, 0.04, 1, 0.01);
      radio.translate(0.13, 0.46, -0.13);
      chest.push([vest, c.top], ...pouches, [helmet, c.head], [brim, c.head], [radio, '#151617']);
    }

    const thigh: Part[] = [[limb(0.085, 0.066, 0.43), c.legs]];
    const shinLeg = limb(0.064, 0.05, 0.4);
    const boot = new RoundedBoxGeometry(0.1, 0.1, 0.23, 2, 0.03);
    boot.translate(0, -0.44, -0.04);
    const shin: Part[] = [[shinLeg, c.legs], [boot, c.boots]];
    if (!target) {
      const pocket = new RoundedBoxGeometry(0.05, 0.12, 0.1, 1, 0.02);
      pocket.translate(0.07, -0.2, 0);
      thigh.push([pocket, c.legs]);
      const knee = new SphereGeometry(0.06, 8, 6);
      knee.scale(1, 1, 0.7);
      knee.translate(0, -0.02, -0.04);
      shin.push([knee, c.top]);
    }
    const upperArm: Part[] = [[limb(0.058, 0.048, 0.27), c.cloth]];
    const hand = new RoundedBoxGeometry(0.06, 0.09, 0.04, 2, 0.018);
    hand.translate(0, -0.31, 0);
    const forearm: Part[] = [[limb(0.047, 0.038, 0.25), c.cloth], [hand, c.gloves]];
    return { hips: merge(hips), chest: merge(chest), thigh: merge(thigh), shin: merge(shin), upperArm: merge(upperArm), forearm: merge(forearm) };
  }

  dispose(): void {
    for (const g of Object.values(this.geo)) g.dispose();
    for (const set of Object.values(this.parts)) for (const g of Object.values(set)) g.dispose();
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
  private readonly shinL = new Group();
  private readonly shinR = new Group();
  private readonly foreL = new Group();
  private readonly foreR = new Group();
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
    const parts = kit.parts[isTarget ? 'target' : 'guard'];
    const body = kit.mat.body;
    this.root.name = `npc:${npc.id}`;
    this.hips.position.y = 0.94;
    this.hips.add(new Mesh(parts.hips, body));
    this.chest.add(new Mesh(parts.chest, body));
    this.hips.add(this.chest);
    for (const [leg, shin, x] of [[this.legL, this.shinL, -0.095], [this.legR, this.shinR, 0.095]] as const) {
      leg.position.set(x, -0.02, 0);
      leg.add(new Mesh(parts.thigh, body));
      shin.position.y = -0.43;
      shin.add(new Mesh(parts.shin, body));
      leg.add(shin);
      this.hips.add(leg);
    }
    for (const [arm, fore, x] of [[this.armL, this.foreL, -0.215], [this.armR, this.foreR, 0.215]] as const) {
      arm.position.set(x, 0.52, 0);
      arm.add(new Mesh(parts.upperArm, body));
      fore.position.y = -0.27;
      fore.add(new Mesh(parts.forearm, body));
      arm.add(fore);
      this.chest.add(arm);
    }
    this.baton = npc.armed ? new Mesh(kit.geo.baton, kit.mat.baton) : null;
    if (this.baton) {
      // Held in the right hand, pointing forward.
      this.baton.position.set(0, -0.31, -0.1);
      this.baton.rotation.x = Math.PI / 2 - 0.45;
      this.foreR.add(this.baton);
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
    this.shinL.rotation.x = this.shinR.rotation.x = 0;
    this.foreL.rotation.x = this.foreR.rotation.x = 0.15;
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
    const c = Math.cos(this.phase);
    this.legL.rotation.x = s * swing;
    this.legR.rotation.x = -s * swing;
    // Knees bend while each leg swings forward; elbows stay a little bent.
    this.shinL.rotation.x = -(0.06 + Math.max(0, c) * swing * 1.5);
    this.shinR.rotation.x = -(0.06 + Math.max(0, -c) * swing * 1.5);
    this.armL.rotation.x = -s * swing * 0.7;
    this.armR.rotation.x = s * swing * 0.7;
    this.foreL.rotation.x = 0.22 + Math.max(0, -s) * swing * 0.6;
    this.foreR.rotation.x = (this.npc.armed ? 0.5 : 0.22) + Math.max(0, s) * swing * 0.6;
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
      this.shinL.rotation.x = this.shinR.rotation.x = -knees * 0.9 * (1 - fall);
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
      this.legL.rotation.x = this.legR.rotation.x = kneel * 0.35 * (1 - side * 0.6);
      this.shinL.rotation.x = this.shinR.rotation.x = -kneel * 1.6 * (1 - side * 0.5);
      this.hips.position.y = 0.94 - kneel * 0.45;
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
