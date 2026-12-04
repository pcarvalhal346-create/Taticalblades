import type { Obstacle, PropPlacement } from '../game/mission/level';

/**
 * Licensed models used as mission set dressing. Every entry is a Poly Haven
 * asset (CC0 1.0, https://polyhaven.com/license, checked 2026-12-04),
 * repacked for mobile: 512 px WebP textures, Meshopt geometry, simplified.
 * Provenance per file: docs/ASSET_PIPELINE.md §7.
 */
export interface PropModel {
  /** Path under the site root. */
  path: string;
  /** Bounding size in metres (x, y, z) of the packed file, unrotated. */
  size: readonly [number, number, number];
  sourceURL: string;
  author: string;
  license: 'CC0-1.0';
  /** It floats: bobs and tilts with the swell (presentation only). */
  floats?: boolean;
  /** Material whose surface glows (lamp glass), with its colour. */
  glow?: { material: string; color: string; intensity: number };
}

export const PROP_MODELS: Readonly<Record<string, PropModel>> = {
  'old-tyre': { path: 'assets/models/props/old-tyre.glb', size: [0.6, 0.6, 0.165], sourceURL: 'https://polyhaven.com/a/old_tyre', author: 'MP', license: 'CC0-1.0' },
  'ocean-buoy': { path: 'assets/models/props/ocean-buoy.glb', size: [1.067, 2.656, 0.952], sourceURL: 'https://polyhaven.com/a/ocean_buoy', author: 'Mateusz Sadek', license: 'CC0-1.0', floats: true },
  lifebuoy: { path: 'assets/models/props/lifebuoy.glb', size: [0.783, 0.841, 0.155], sourceURL: 'https://polyhaven.com/a/lifebuoy', author: 'Hank Kaamura', license: 'CC0-1.0' },
  'metal-jerrycan-green': { path: 'assets/models/props/metal-jerrycan-green.glb', size: [0.374, 0.501, 0.171], sourceURL: 'https://polyhaven.com/a/metal_jerrycan_green', author: 'Ulan Cabanilla', license: 'CC0-1.0' },
  'propane-tank': { path: 'assets/models/props/propane-tank.glb', size: [0.337, 0.554, 0.337], sourceURL: 'https://polyhaven.com/a/propane_tank', author: 'Slinc', license: 'CC0-1.0' },
  'plastic-crate-02': { path: 'assets/models/props/plastic-crate-02.glb', size: [0.506, 0.254, 0.406], sourceURL: 'https://polyhaven.com/a/plastic_crate_02', author: 'Fabi_G', license: 'CC0-1.0' },
  'industrial-wall-lamp': {
    path: 'assets/models/props/industrial-wall-lamp.glb',
    size: [0.273, 0.43, 0.14],
    sourceURL: 'https://polyhaven.com/a/industrial_wall_lamp',
    author: 'Kuutti Siitonen',
    license: 'CC0-1.0',
    glow: { material: 'industrial_wall_lamp_glass', color: '#ffb877', intensity: 1.3 },
  },
};

/** Footprint half extents (x, z) of a model turned by `yaw`. */
export function propHalfExtents(model: PropModel, yaw = 0): [number, number] {
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const [w, , d] = model.size;
  return [(w * c + d * s) / 2, (w * s + d * c) / 2];
}

/** How far a wall-mounted prop's centre may stand off the face it is fixed to (m). */
const WALL_STANDOFF = 0.35;
/** Wall props at or above this base height never reach into head room. */
const OVERHEAD = 2.1;
/** Below that, a wall prop must be flat (it sticks out no more than this). */
const FLAT = 0.2;

/**
 * Problems with a level's set dressing (empty when every prop is held by
 * something and stays out of walkable space). Pure: unit-tested.
 */
export function validatePropPlacements(obstacles: readonly Obstacle[], props: readonly PropPlacement[]): string[] {
  const problems: string[] = [];
  const solids = obstacles.filter((o) => o.kind !== 'water');
  const waters = obstacles.filter((o) => o.kind === 'water');
  props.forEach((p, i) => {
    const at = `prop ${i} (${p.model} at ${p.x}, ${p.z})`;
    const model = PROP_MODELS[p.model];
    if (!model) return problems.push(`${at}: unknown model`);
    const [hx, hz] = propHalfExtents(model, p.yaw ?? 0);
    const inside = (o: Obstacle, m = 0) => p.x - hx >= o.minX - m && p.x + hx <= o.maxX + m && p.z - hz >= o.minZ - m && p.z + hz <= o.maxZ + m;
    const centreIn = (o: Obstacle) => p.x > o.minX && p.x < o.maxX && p.z > o.minZ && p.z < o.maxZ;
    switch (p.mount) {
      case 'top': {
        const base = solids.find((o) => inside(o));
        if (!base) problems.push(`${at}: not inside an obstacle footprint`);
        else if (Math.abs(base.height - p.y) > 0.05) problems.push(`${at}: base ${p.y} is not on top of its obstacle (${base.height})`);
        break;
      }
      case 'wall': {
        const host = solids.find((o) => !centreIn(o) && inside(o, WALL_STANDOFF) && p.y + model.size[1] <= o.height + 0.3);
        if (!host) problems.push(`${at}: no obstacle face to hang on`);
        const flat = Math.min(model.size[0], model.size[2]) <= FLAT;
        if (p.y < OVERHEAD && !flat) problems.push(`${at}: below head height and sticks out into walkable space`);
        break;
      }
      case 'water':
        if (!waters.some(centreIn)) problems.push(`${at}: not over water`);
        if (solids.some((o) => o.kind !== 'boat' && o.kind !== 'ship' && centreIn(o))) problems.push(`${at}: inside a solid`);
        break;
    }
    return undefined;
  });
  return problems;
}
