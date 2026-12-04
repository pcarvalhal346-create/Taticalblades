import { CatmullRomCurve3, CylinderGeometry, Quaternion, TubeGeometry, Vector3, type BufferGeometry } from 'three';
import type { Solid } from '../../game/mission/geometry';
import { cylinderFace, withColor, worldBox } from './worldGeometry';

/**
 * Procedural secondary detail ("greebles") for mission props: the parts that
 * make a box read as a container, a warehouse or a street lamp. Everything is
 * visual only and stays inside, or flush against, the collision footprint
 * the simulation uses, so gameplay is unchanged. Geometry goes to the same
 * material groups as the props (merged per material: a handful of extra
 * draw calls for the whole level).
 */

export type AddGeometry = (key: string, g: BufferGeometry) => void;

/** Where ambient effects attach to the detail (steam, fans, sparks). */
export interface GreebleAnchors {
  steam: Array<{ x: number; y: number; z: number; nx: number; nz: number; size: number }>;
  fans: Array<{ x: number; y: number; z: number; r: number }>;
  sparks: Array<{ x: number; y: number; z: number; nx: number; nz: number }>;
}

const Y_UP = new Vector3(0, 1, 0);

/** Cylinder between two points (rods, braces, cables, pipes). */
export function rod(a: Vector3, b: Vector3, r: number, segments = 8): BufferGeometry {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const g = cylinderFace(new CylinderGeometry(r, r, len, segments), r, r, len);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(Y_UP, dir.normalize()));
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return withColor(g);
}

/** Frame along an obstacle's long axis: u along, v across (both centred). */
function frame(o: Solid) {
  const cx = (o.minX + o.maxX) / 2;
  const cz = (o.minZ + o.maxZ) / 2;
  const w = o.maxX - o.minX;
  const d = o.maxZ - o.minZ;
  const alongX = w >= d;
  const L = alongX ? w : d;
  const S = alongX ? d : w;
  const at = (u: number, v: number) => (alongX ? { x: cx + u, z: cz + v } : { x: cx + v, z: cz + u });
  /** Box in frame coordinates (size along u, across v, height). */
  const box = (u: number, v: number, y: number, lu: number, lv: number, ly: number, tile = 2) => {
    const p = at(u, v);
    return alongX ? worldBox(p.x, y, p.z, lu, ly, lv, tile) : worldBox(p.x, y, p.z, lv, ly, lu, tile);
  };
  const point = (u: number, y: number, v: number) => {
    const p = at(u, v);
    return new Vector3(p.x, y, p.z);
  };
  return { cx, cz, L, S, alongX, at, box, point };
}

/**
 * Shipping container: corner castings, top and bottom rails, and on one end
 * the doors with a centre seam, four locking bars with brackets and cam
 * handles, and hinge blocks.
 */
export function containerDetail(add: AddGeometry, o: Solid, index: number, tintKey: (level: number) => string): void {
  const f = frame(o);
  const levels = Math.max(1, Math.round(o.height / 2.6));
  const h = o.height / levels;
  const doorEnd = index % 2 === 0 ? 1 : -1;
  for (let k = 0; k < levels; k++) {
    const y0 = h * k;
    const y1 = y0 + h - 0.04;
    const mid = (y0 + y1) / 2;
    for (const su of [-1, 1]) {
      for (const sv of [-1, 1]) {
        for (const y of [y0 + 0.07, y1 - 0.07]) add('steelDark', f.box(su * (f.L / 2 - 0.085), sv * (f.S / 2 - 0.08), y, 0.18, 0.17, 0.13));
      }
    }
    for (const sv of [-1, 1]) {
      add(tintKey(k), f.box(0, sv * (f.S / 2 - 0.01), y0 + 0.09, f.L - 0.34, 0.05, 0.13));
      add(tintKey(k), f.box(0, sv * (f.S / 2 - 0.01), y1 - 0.07, f.L - 0.34, 0.05, 0.1));
    }
    // Door end.
    const uf = doorEnd * (f.L / 2);
    const out = (m: number) => uf + doorEnd * m;
    add(tintKey(k), f.box(out(0.0), 0, y1 - 0.11, 0.1, f.S - 0.36, 0.14));
    add(tintKey(k), f.box(out(0.0), 0, y0 + 0.11, 0.1, f.S - 0.36, 0.14));
    add('steelDark', f.box(out(0.01), 0, mid, 0.04, 0.035, h - 0.42));
    const barH = h - 0.42;
    for (const v of [-0.95, -0.42, 0.42, 0.95]) {
      const vv = (v * f.S) / 2.5;
      add('metal', rod(f.point(out(0.05), mid - barH / 2, vv), f.point(out(0.05), mid + barH / 2, vv), 0.022, 8));
      for (const y of [mid - barH / 2 + 0.06, mid + barH / 2 - 0.06, mid]) add('metal', f.box(out(0.035), vv, y, 0.05, 0.09, 0.06));
      // Cam handle, folded toward the seam.
      const toward = vv > 0 ? -1 : 1;
      add('metal', f.box(out(0.07), vv + toward * 0.13, y0 + 1.15, 0.03, 0.28, 0.035));
    }
    for (const sv of [-1, 1]) {
      for (const t of [0.18, 0.4, 0.62, 0.84]) add('steelDark', f.box(out(0.03), sv * (f.S / 2 - 0.05), y0 + (h - 0.04) * t, 0.07, 0.07, 0.12));
    }
  }
}

/**
 * Warehouse or office block: door frame and canopy, gutter and downpipes,
 * a conduit run with junction boxes above the windows, louvred vents on the
 * short faces and a rooftop plant unit.
 */
export function buildingDetail(add: AddGeometry, o: Solid, index: number, anchors?: GreebleAnchors): void {
  const f = frame(o);
  const H = o.height;
  // Door (MissionWorld puts it on the +v face of the long side).
  const faceV = f.S / 2;
  const doorU = ((index % 3) / 3 - 0.3) * f.L;
  for (const s of [-1, 1]) add('trim', f.box(doorU + s * 1.28, faceV + 0.07, 1.35, 0.16, 0.14, 2.7));
  add('trim', f.box(doorU, faceV + 0.07, 2.75, 2.72, 0.14, 0.16));
  add('trim', f.box(doorU, faceV + 0.3, 3.05, 3.2, 0.6, 0.08));
  add('steelDark', f.box(doorU + 0.85, faceV + 0.1, 1.15, 0.06, 0.06, 0.18));
  // Gutter and downpipes at both ends of the door face.
  add('metal', f.box(0, faceV + 0.1, H - 0.12, f.L - 0.2, 0.14, 0.12));
  for (const s of [-1, 1]) {
    const u = s * (f.L / 2 - 0.35);
    add('metal', rod(f.point(u, 0.12, faceV + 0.09), f.point(u, H - 0.14, faceV + 0.09), 0.055, 10));
    add('metal', f.box(u, faceV + 0.11, 0.08, 0.16, 0.2, 0.16));
  }
  // Conduit above the windows, junction boxes with drops.
  if (H > 4) {
    const y = H - 0.45;
    add('metal', rod(f.point(-f.L / 2 + 0.6, y, faceV + 0.05), f.point(f.L / 2 - 0.6, y, faceV + 0.05), 0.03, 8));
    let faulty = index % 2 === 0;
    for (let u = -f.L / 2 + 2.6; u < f.L / 2 - 1.5; u += 5.3) {
      if (Math.abs(u - doorU) < 1.8) continue;
      add('steelDark', f.box(u, faceV + 0.07, 1.5, 0.34, 0.12, 0.44));
      if (faulty && anchors) {
        // One box per other building shorts out now and then.
        const p = f.point(u, 1.62, faceV + 0.14);
        const n = f.point(0, 0, 1).sub(f.point(0, 0, 0));
        anchors.sparks.push({ x: p.x, y: p.y, z: p.z, nx: n.x, nz: n.z });
        faulty = false;
      }
      add('metal', rod(f.point(u, 1.72, faceV + 0.05), f.point(u, y, faceV + 0.05), 0.022, 6));
    }
  }
  // Louvred vents on the short faces.
  for (const su of [-1, 1]) {
    const uf = su * (f.L / 2);
    for (const v of [-f.S * 0.25, f.S * 0.25]) {
      const y = H - 1.4;
      add('metal', f.box(uf + su * 0.03, v, y, 0.06, 0.9, 0.7));
      for (let k = 0; k < 5; k++) add('steelDark', f.box(uf + su * 0.07, v, y - 0.26 + k * 0.13, 0.05, 0.82, 0.04));
      if (anchors && su > 0 && v > 0) {
        // Warm exhaust from one vent.
        const p = f.point(uf + su * 0.12, y, v);
        const n = f.point(1, 0, 0).sub(f.point(0, 0, 0));
        anchors.steam.push({ x: p.x, y: p.y, z: p.z, nx: n.x * su, nz: n.z * su, size: 0.7 });
      }
    }
  }
  // Rooftop plant: a cabinet with a fan grille, set back from the edge.
  const ry = H + 0.5;
  const ru = (index % 2 === 0 ? 1 : -1) * (f.L / 2 - 2.2);
  add('metal', f.box(ru, 0, ry + 0.45, 1.6, 1.1, 0.9));
  const fan = cylinderFace(new CylinderGeometry(0.38, 0.38, 0.06, 18), 0.38, 0.38, 0.06);
  const p = f.at(ru, 0);
  fan.translate(p.x, ry + 0.93, p.z);
  add('steelDark', withColor(fan));
  if (anchors) {
    anchors.fans.push({ x: p.x, y: ry + 0.98, z: p.z, r: 0.34 });
    anchors.steam.push({ x: p.x, y: ry + 1.05, z: p.z, nx: 0, nz: 0, size: 1 });
  }
}

/** Perimeter wall: pilasters every few metres and a cap stone. */
export function wallDetail(add: AddGeometry, o: Solid): void {
  const f = frame(o);
  const n = Math.max(1, Math.round(f.L / 6));
  for (let k = 0; k <= n; k++) {
    const u = -f.L / 2 + 0.2 + (k / n) * (f.L - 0.4);
    add('concrete', f.box(u, 0, (o.height - 0.1) / 2, 0.36, f.S + 0.14, o.height - 0.1, 3));
  }
}

/**
 * Street lamp: plinth, junction box with a cable up the pole, diagonal
 * brace under the arm and a tapered lamp housing. The arm points to +z
 * (see MissionWorld's pole and `LAMP_HEAD_DZ`).
 */
export function poleDetail(add: AddGeometry, o: Solid): void {
  const cx = (o.minX + o.maxX) / 2;
  const cz = (o.minZ + o.maxZ) / 2;
  const h = o.height;
  add('concrete', worldBox(cx, 0.12, cz, 0.42, 0.24, 0.42, 3));
  add('steelDark', worldBox(cx, 1.3, cz - 0.1, 0.18, 0.3, 0.08, 2));
  add('cable', rod(new Vector3(cx + 0.05, 1.45, cz - 0.09), new Vector3(cx + 0.05, h - 0.12, cz - 0.08), 0.012, 5));
  add('metal', rod(new Vector3(cx, h - 0.75, cz + 0.06), new Vector3(cx, h - 0.1, cz + 0.6), 0.025, 6));
  const housing = new CylinderGeometry(0.17, 0.25, 0.14, 4, 1);
  housing.rotateY(Math.PI / 4);
  housing.scale(1, 1, 0.75);
  housing.translate(cx, h - 0.06, cz + 0.85);
  add('trim', withColor(housing));
}

/**
 * Overhead cables between neighbouring lamp posts, sagging between the
 * heads; skipped where the cable would pass through a taller solid.
 */
export function overheadCables(add: AddGeometry, poles: readonly Solid[], solids: readonly Solid[], maxSpan = 24): number {
  const heads = poles.map((p) => new Vector3((p.minX + p.maxX) / 2, p.height - 0.05, (p.minZ + p.maxZ) / 2));
  const linked = new Set<string>();
  let count = 0;
  heads.forEach((a, i) => {
    let best = -1;
    let bestD = maxSpan;
    heads.forEach((b, j) => {
      if (i === j || linked.has(`${Math.min(i, j)}-${Math.max(i, j)}`)) return;
      const dist = Math.hypot(b.x - a.x, b.z - a.z);
      if (dist < bestD) {
        bestD = dist;
        best = j;
      }
    });
    if (best < 0) return;
    const b = heads[best];
    const sag = 0.25 + bestD * 0.025;
    const pts: Vector3[] = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      pts.push(new Vector3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t), a.z + (b.z - a.z) * t));
    }
    const blocked = pts.some((p, k) => k > 0 && k < 12 && solids.some((s) => p.x > s.minX - 0.2 && p.x < s.maxX + 0.2 && p.z > s.minZ - 0.2 && p.z < s.maxZ + 0.2 && p.y < s.height + 0.9));
    if (blocked) return;
    linked.add(`${Math.min(i, best)}-${Math.max(i, best)}`);
    const tube = new TubeGeometry(new CatmullRomCurve3(pts), 24, 0.011, 5, false);
    add('cable', withColor(tube));
    count++;
  });
  return count;
}

/** Truck: bumper, headlamps, mirrors and a fuel tank between the axles. */
export function vehicleDetail(add: AddGeometry, o: Solid): void {
  const f = frame(o);
  // The cab is at the −u end (MissionWorld: cab at −len/2 + cabLen/2).
  const front = -f.L / 2;
  add('metal', f.box(front - 0.02, 0, 0.62, 0.14, f.S - 0.1, 0.24));
  for (const s of [-1, 1]) {
    add('window', f.box(front - 0.01, s * (f.S / 2 - 0.32), 0.98, 0.06, 0.3, 0.18));
    add('steelDark', f.box(front + 0.25, s * (f.S / 2 + 0.06), 1.75, 0.08, 0.06, 0.32));
  }
  const cabLen = Math.min(1.8, f.L * 0.3);
  const tankU = front + cabLen + 0.9;
  const tank = cylinderFace(new CylinderGeometry(0.26, 0.26, 1.1, 14), 0.26, 0.26, 1.1);
  if (f.alongX) tank.rotateZ(Math.PI / 2);
  else tank.rotateX(Math.PI / 2);
  const p = f.at(tankU, f.S / 2 - 0.34);
  tank.translate(p.x, 0.62, p.z);
  add('metal', withColor(tank));
}
