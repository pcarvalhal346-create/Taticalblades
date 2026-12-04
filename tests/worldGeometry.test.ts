import { describe, expect, it } from 'vitest';
import { CylinderGeometry } from 'three';
import { NO_FACE, worldBox, withColor } from '../src/scenes/mission/worldGeometry';

describe('worldBox face coordinates (edge wear)', () => {
  it('stores each vertex position on its face and the face size', () => {
    const g = worldBox(10, 1, -4, 2, 2, 6, 2);
    const face = g.attributes.aFace;
    const pos = g.attributes.position;
    const nrm = g.attributes.normal;
    expect(face.itemSize).toBe(4);
    expect(face.count).toBe(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const u = face.getX(i);
      const v = face.getY(i);
      const fw = face.getZ(i);
      const fh = face.getW(i);
      // Corners of the face: u and v are 0 or the full face size.
      expect([0, fw]).toContainEqual(expect.closeTo(u, 6));
      expect([0, fh]).toContainEqual(expect.closeTo(v, 6));
      if (Math.abs(nrm.getY(i)) > 0.5) expect([fw, fh]).toEqual([2, 6]);
      else if (Math.abs(nrm.getX(i)) > 0.5) expect([fw, fh]).toEqual([6, 2]);
      else expect([fw, fh]).toEqual([2, 2]);
    }
  });

  it('gives merged primitives a face far from any edge', () => {
    const g = withColor(new CylinderGeometry(0.2, 0.2, 1, 8));
    const face = g.attributes.aFace;
    expect(face.count).toBe(g.attributes.position.count);
    expect([face.getX(0), face.getY(0), face.getZ(0), face.getW(0)]).toEqual([...NO_FACE]);
    // Distance to the nearest edge is far beyond any wear width.
    expect(Math.min(NO_FACE[0], NO_FACE[1], NO_FACE[2] - NO_FACE[0], NO_FACE[3] - NO_FACE[1])).toBeGreaterThan(100);
  });
});
