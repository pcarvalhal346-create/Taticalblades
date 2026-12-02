/**
 * Pure camera-framing maths (no DOM / WebGL), unit tested.
 */
const DEG2RAD = Math.PI / 180;

/**
 * Distance at which a sphere of `radius` fits entirely inside a perspective
 * frustum with vertical FOV `fovDeg` and the given aspect ratio.
 * `margin` > 1 leaves breathing room around the object.
 */
export function computeFramingDistance(radius: number, fovDeg: number, aspect: number, margin = 1.15): number {
  const r = Math.max(radius, 1e-4);
  const vHalf = (fovDeg * DEG2RAD) / 2;
  const hHalf = Math.atan(Math.tan(vHalf) * Math.max(aspect, 1e-3));
  const limitingHalf = Math.min(vHalf, hHalf);
  return (r * margin) / Math.sin(limitingHalf);
}

export interface ZoomLimits {
  min: number;
  max: number;
}

/** Zoom range relative to object size: close macro inspection to a wide view. */
export function computeZoomLimits(radius: number, framingDistance: number): ZoomLimits {
  const r = Math.max(radius, 1e-4);
  return {
    min: Math.max(r * 0.45, 0.05),
    max: Math.max(framingDistance * 2.2, r * 3),
  };
}

/** Spherical → cartesian offset (y up), angles in radians. */
export function orbitOffset(distance: number, azimuth: number, polar: number): [number, number, number] {
  const sinPolar = Math.sin(polar);
  return [
    distance * sinPolar * Math.sin(azimuth),
    distance * Math.cos(polar),
    distance * sinPolar * Math.cos(azimuth),
  ];
}

/** Smooth ease used for camera transitions. */
export function easeInOutCubic(t: number): number {
  const x = Math.min(Math.max(t, 0), 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Distance at which an axis-aligned box (full `size`, centred on the target)
 * fits the frustum when viewed from (azimuth, polar). Projects the box
 * corners onto the camera axes, so long thin objects (blades) are framed
 * tightly from every angle, and adds the depth half-extent to avoid clipping.
 */
export function computeBoxFramingDistance(
  size: [number, number, number],
  azimuth: number,
  polar: number,
  fovDeg: number,
  aspect: number,
  margin = 1.12,
): number {
  const [ox, oy, oz] = orbitOffset(1, azimuth, polar);
  // forward = from camera towards target = -offset
  const fx = -ox, fy = -oy, fz = -oz;
  // right = forward × up(0,1,0)
  let rx = -fz, ry = 0, rz = fx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; rz /= rl;
  // up' = right × forward
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;
  let halfW = 0, halfH = 0, halfD = 0;
  for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) {
    const cx = sx * size[0], cy = sy * size[1], cz = sz * size[2];
    halfW = Math.max(halfW, Math.abs(cx * rx + cy * ry + cz * rz));
    halfH = Math.max(halfH, Math.abs(cx * ux + cy * uy + cz * uz));
    halfD = Math.max(halfD, Math.abs(cx * fx + cy * fy + cz * fz));
  }
  const vHalf = (fovDeg * DEG2RAD) / 2;
  const hHalf = Math.atan(Math.tan(vHalf) * Math.max(aspect, 1e-3));
  const distance = Math.max(halfH / Math.tan(vHalf), halfW / Math.tan(hHalf)) * margin + halfD;
  return Math.max(distance, 1e-3);
}

export type ViewPresetId = 'front' | 'side' | 'top' | 'three-quarter';

/** Presentation views, in object-display terms (model normalised: long axis = X). */
export const VIEW_PRESETS: Readonly<Record<ViewPresetId, { label: string; azimuth: number; polar: number }>> = {
  front: { label: 'Front', azimuth: 0, polar: Math.PI / 2 - 0.06 },
  side: { label: 'Side', azimuth: Math.PI / 2, polar: Math.PI / 2 - 0.12 },
  top: { label: 'Top', azimuth: 0, polar: 0.14 },
  'three-quarter': { label: '¾', azimuth: 0.62, polar: 1.08 },
};
