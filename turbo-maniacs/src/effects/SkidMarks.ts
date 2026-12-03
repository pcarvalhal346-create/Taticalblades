import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial } from 'three';

// Ring buffer of tyre-mark quads (one dynamic mesh, one draw call).

export class SkidMarks {
  readonly mesh: Mesh;
  private readonly pos: Float32Array;
  private readonly alpha: Float32Array;
  private cursor = 0;
  /** Last point per emitter id (wheel) to connect segments. */
  private readonly last = new Map<number, { x: number; y: number; z: number; ax: number; az: number }>();

  constructor(private readonly capacity: number) {
    this.pos = new Float32Array(capacity * 4 * 3);
    this.alpha = new Float32Array(capacity * 4);
    const idx = new Uint32Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const b = i * 4;
      idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    g.setIndex(new BufferAttribute(idx, 1));
    const mat = new MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.45, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
    this.mesh = new Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Add a mark point for emitter `id`; call `lift(id)` when the wheel stops marking. */
  add(id: number, x: number, y: number, z: number, dirX: number, dirZ: number, width = 0.28): void {
    const prev = this.last.get(id);
    const ax = -dirZ * width;
    const az = dirX * width;
    if (prev) {
      const d2 = (prev.x - x) ** 2 + (prev.z - z) ** 2;
      if (d2 < 0.35 * 0.35) return;
      if (d2 < 9) {
        const i = this.cursor;
        this.cursor = (this.cursor + 1) % this.capacity;
        const o = i * 12;
        const yy = y + 0.07;
        this.pos.set([prev.x - prev.ax, prev.y + 0.07, prev.z - prev.az, prev.x + prev.ax, prev.y + 0.07, prev.z + prev.az, x - ax, yy, z - az, x + ax, yy, z + az], o);
        const attr = this.mesh.geometry.attributes.position!;
        attr.needsUpdate = true;
      }
    }
    this.last.set(id, { x, y, z, ax, az });
  }

  lift(id: number): void {
    this.last.delete(id);
  }

  clear(): void {
    this.pos.fill(0);
    this.last.clear();
    this.mesh.geometry.attributes.position!.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicMaterial).dispose();
  }
}
