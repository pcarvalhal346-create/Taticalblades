/**
 * Eye motion for the procedural figures (presentation only, pure maths):
 * blinks at irregular intervals and small saccades (the eyes jump between
 * fixation points and hold). Both are functions of time and a per-figure
 * seed, so they need no state and are the same at any frame rate.
 */

/** Upper lid rotation (rad, about the eye's x axis): open, and closed onto the lower lid. */
export const LID_OPEN = -0.1;
export const LID_CLOSED = -0.8;
/** Eye rotation limits (rad). */
export const EYE_YAW_MAX = 0.45;
export const EYE_PITCH_MAX = 0.22;

const BLINK_WINDOW = 4.2;
const BLINK_CLOSE = 0.06;
const BLINK_OPEN = 0.14;
const FIXATION = 1.6;
const SACCADE = 0.045;

/** Deterministic 0…1 from an integer index and a seed. */
export function hash01(k: number, seed: number): number {
  const s = Math.sin(k * 127.1 + seed * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const smooth = (x: number) => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};

/** How closed the eyes are at time t: 0 open … 1 closed. One blink per window, at a random moment in it. */
export function blinkAt(t: number, seed: number): number {
  const k = Math.floor(t / BLINK_WINDOW);
  for (let j = k; j >= k - 1; j--) {
    const start = j * BLINK_WINDOW + hash01(j, seed) * (BLINK_WINDOW - BLINK_CLOSE - BLINK_OPEN);
    const d = t - start;
    if (d < 0 || d >= BLINK_CLOSE + BLINK_OPEN) continue;
    return d < BLINK_CLOSE ? smooth(d / BLINK_CLOSE) : 1 - smooth((d - BLINK_CLOSE) / BLINK_OPEN);
  }
  return 0;
}

function fixation(j: number, seed: number, out: { yaw: number; pitch: number }): void {
  // Mostly near the centre, now and then further to the side.
  const a = hash01(j, seed + 0.37) * 2 - 1;
  out.yaw = a * Math.abs(a) * 0.3;
  out.pitch = (hash01(j, seed + 0.71) * 2 - 1) * 0.07;
}

const prev = { yaw: 0, pitch: 0 };

/** Idle gaze at time t: holds a fixation, then jumps to the next in ~45 ms. Writes `out`. */
export function saccadeAt(t: number, seed: number, out: { yaw: number; pitch: number }): void {
  let j = Math.floor(t / FIXATION);
  let start = j * FIXATION + hash01(j, seed + 0.13) * FIXATION * 0.6;
  if (t < start) {
    j--;
    start = j * FIXATION + hash01(j, seed + 0.13) * FIXATION * 0.6;
  }
  fixation(j, seed, out);
  const s = smooth((t - start) / SACCADE);
  if (s < 1) {
    fixation(j - 1, seed, prev);
    out.yaw = prev.yaw + (out.yaw - prev.yaw) * s;
    out.pitch = prev.pitch + (out.pitch - prev.pitch) * s;
  }
}

/** Upper lid angle for a closure (0…1), a widening (alarm, 0…1) and the eye's pitch (the lid follows it). */
export function lidAngle(closed: number, wide: number, eyePitch: number): number {
  const c = closed < 0 ? 0 : closed > 1 ? 1 : closed;
  return LID_OPEN + wide * 0.14 + (LID_CLOSED - LID_OPEN - wide * 0.14) * c + eyePitch * 0.6 * (1 - c);
}
