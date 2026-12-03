import { BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshBasicMaterial } from 'three';
import { castRay, type Solid } from '../../game/mission/geometry';
import type { AlertPhase, Npc } from '../../game/mission/Npc';

const SEGMENTS = 28;
const CALM = new Color('#cfd6dd');
const WARY = new Color('#e8ad52');
const ALERT = new Color('#d0644f');

/**
 * Ground-projected view cone of one NPC, clipped by tall obstacles each frame
 * (rays against the level's solids). A readability aid that can be turned off.
 */
export class VisionCone {
  readonly mesh: Mesh;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly material: MeshBasicMaterial;
  private readonly tint = new Color();

  constructor(private readonly npc: Npc, private readonly solids: readonly Solid[]) {
    const verts = SEGMENTS + 2;
    this.positions = new Float32Array(verts * 3);
    this.colors = new Float32Array(verts * 4);
    const index: number[] = [];
    for (let i = 0; i < SEGMENTS; i++) index.push(0, i + 1, i + 2);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.positions, 3));
    g.setAttribute('color', new BufferAttribute(this.colors, 4));
    g.setIndex(index);
    this.material = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.mesh = new Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.name = `cone:${npc.id}`;
  }

  /** @param phase compound alert phase: caution/alert widen every cone (as in Npc.step), alert tints it */
  update(phase: AlertPhase = 'normal'): void {
    const n = this.npc;
    this.mesh.visible = n.active;
    if (!this.mesh.visible) return;
    const cfg = n.perception;
    const range = cfg.viewDistance * (n.alarmed || phase !== 'normal' ? 1.2 : 1);
    const half = cfg.fovHalf;
    const p = this.positions;
    const y = 0.04;
    p[0] = n.x;
    p[1] = y;
    p[2] = n.z;
    for (let i = 0; i <= SEGMENTS; i++) {
      const a = n.yaw - half + (2 * half * i) / SEGMENTS;
      const ex = n.x - Math.sin(a) * range;
      const ez = n.z - Math.cos(a) * range;
      const t = castRay(n.x, n.z, ex, ez, this.solids, 1.4, true);
      const k = (i + 1) * 3;
      p[k] = n.x + (ex - n.x) * t;
      p[k + 1] = y;
      p[k + 2] = n.z + (ez - n.z) * t;
    }
    (this.mesh.geometry.attributes.position as BufferAttribute).needsUpdate = true;

    const d = n.detection;
    if (n.state === 'alerted' || n.state === 'spotting' || phase === 'alert') this.tint.copy(ALERT);
    else this.tint.copy(CALM).lerp(WARY, Math.min(1, d * 2.5));
    const c = this.colors;
    const centreAlpha = 0.3 + d * 0.25;
    for (let i = 0; i < SEGMENTS + 2; i++) {
      const k = i * 4;
      c[k] = this.tint.r;
      c[k + 1] = this.tint.g;
      c[k + 2] = this.tint.b;
      c[k + 3] = i === 0 ? centreAlpha : 0.05;
    }
    (this.mesh.geometry.attributes.color as BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.removeFromParent();
  }
}
