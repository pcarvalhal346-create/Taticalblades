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
