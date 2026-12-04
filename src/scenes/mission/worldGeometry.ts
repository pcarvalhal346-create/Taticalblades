import { BoxGeometry, type BufferAttribute, type BufferGeometry, Float32BufferAttribute } from 'three';
import type { Solid } from '../../game/mission/geometry';

/**
 * Box with world-space UVs (texture density independent of size) and a
 * vertex-colour gradient that darkens the base of walls: a cheap ambient
 * occlusion that also reads well on LOW quality without shadow maps.
 */
export function worldBox(cx: number, cy: number, cz: number, w: number, h: number, d: number, tile: number, aoHeight = 1.4): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  g.translate(cx, cy, cz);
  const pos = g.attributes.position as BufferAttribute;
  const nrm = g.attributes.normal as BufferAttribute;
  const uv = g.attributes.uv as BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    if (ny > 0.5) uv.setXY(i, x / tile, z / tile);
    else if (nx > 0.5) uv.setXY(i, z / tile, y / tile);
    else uv.setXY(i, x / tile, y / tile);
    // Clamped: faces below ground level (quay edges, hulls) must not go negative.
    const ao = ny > 0.5 && nrm.getY(i) > 0 ? 1 : 0.42 + 0.58 * Math.min(1, Math.max(0, y / aoHeight));
    colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = ao;
  }
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return g;
}

export function obstacleBox(o: Solid, tile: number, inset = 0): BufferGeometry {
  const w = o.maxX - o.minX - inset * 2;
  const d = o.maxZ - o.minZ - inset * 2;
  const base = o.base ?? 0;
  const h = o.height - base;
  return worldBox((o.minX + o.maxX) / 2, base + h / 2, (o.minZ + o.maxZ) / 2, w, h, d, tile, Math.min(1.6, o.height));
}

/** White vertex colours so an indexed primitive (cylinder) merges with worldBox geometry. */
export function withColor(g: BufferGeometry): BufferGeometry {
  const n = g.attributes.position.count;
  g.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  return g;
}

