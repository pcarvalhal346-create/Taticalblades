import { BoxGeometry, type BufferAttribute, type BufferGeometry, Float32BufferAttribute } from 'three';
import type { Solid } from '../../game/mission/geometry';

/**
 * Box with world-space UVs (texture density independent of size) and a
 * vertex-colour gradient that darkens the base of walls: a cheap ambient
 * occlusion that also reads well on LOW quality without shadow maps.
 * `aFace` holds each vertex's position on its face and the face size (m), so
 * shaders can find the distance to the box's edges (edge wear, chipping).
 */
export function worldBox(cx: number, cy: number, cz: number, w: number, h: number, d: number, tile: number, aoHeight = 1.4): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  g.translate(cx, cy, cz);
  const pos = g.attributes.position as BufferAttribute;
  const nrm = g.attributes.normal as BufferAttribute;
  const uv = g.attributes.uv as BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const face = new Float32Array(pos.count * 4);
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  const z0 = cz - d / 2;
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
    if (ny > 0.5) face.set([x - x0, z - z0, w, d], i * 4);
    else if (nx > 0.5) face.set([z - z0, y - y0, d, h], i * 4);
    else face.set([x - x0, y - y0, w, h], i * 4);
  }
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.setAttribute('aFace', new Float32BufferAttribute(face, 4));
  return g;
}

export function obstacleBox(o: Solid, tile: number, inset = 0): BufferGeometry {
  const w = o.maxX - o.minX - inset * 2;
  const d = o.maxZ - o.minZ - inset * 2;
  const base = o.base ?? 0;
  const h = o.height - base;
  return worldBox((o.minX + o.maxX) / 2, base + h / 2, (o.minZ + o.maxZ) / 2, w, h, d, tile, Math.min(1.6, o.height));
}

/** No box edges: a face position far from any edge. */
export const NO_FACE = [500, 500, 1000, 1000] as const;

/**
 * White vertex colours so an indexed primitive (cylinder, tube) merges with
 * worldBox geometry. Face coordinates set earlier (cylinderFace) are kept;
 * otherwise the primitive has no edges (NO_FACE).
 */
export function withColor(g: BufferGeometry): BufferGeometry {
  const n = g.attributes.position.count;
  g.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  if (!g.getAttribute('aFace')) {
    const face = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) face.set(NO_FACE, i * 4);
    g.setAttribute('aFace', new Float32BufferAttribute(face, 4));
  }
  return g;
}

/**
 * Edge coordinates for a cylinder in its own frame (axis Y, centred), so edge
 * wear shows at the rims: on the side, the distance to each end; on a cap,
 * the distance to its rim. The other coordinate runs around the
 * circumference far from any edge, so the wear noise still varies around the
 * cylinder without the seam reading as an edge. Call before transforming.
 */
export function cylinderFace(g: BufferGeometry, radiusTop: number, radiusBottom: number, height: number): BufferGeometry {
  const pos = g.attributes.position as BufferAttribute;
  const nrm = g.attributes.normal as BufferAttribute;
  const face = new Float32Array(pos.count * 4);
  const far = 300;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const around = far + Math.atan2(z, x) * Math.max(radiusTop, radiusBottom);
    if (Math.abs(nrm.getY(i)) > 0.9) {
      const rim = y > 0 ? radiusTop : radiusBottom;
      face.set([Math.max(0, rim - Math.hypot(x, z)), around, NO_FACE[2], NO_FACE[3]], i * 4);
    } else face.set([around, y + height / 2, NO_FACE[2], height], i * 4);
  }
  g.setAttribute('aFace', new Float32BufferAttribute(face, 4));
  return g;
}

