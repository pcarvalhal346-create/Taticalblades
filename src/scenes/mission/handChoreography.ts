import type { MotionTemplateId } from '../../game/mission/knives';

/**
 * Finger choreography for takedowns (presentation only). Each motion template
 * has finger keys in normalised time (0 = start, 1 = end of the sequence):
 * `open` per finger (index → little, 0 = gripping … 1 = open) and the thumb
 * lift. Every template re-grips during the approach, holds the knife closed
 * through the moment the move lands, then lets the knife settle in the hand
 * and closes again before handing back to the idle pose.
 * The poses are stylised game animation, not technique.
 */
export interface FingerKey {
  u: number;
  open: readonly [number, number, number, number];
  thumb: number;
}

const CLOSED = [0, 0, 0, 0] as const;
/** Value the sequence ends on, matching the loose idle grip. */
export const FINGER_REST = 0.05;
const REST = [FINGER_REST, FINGER_REST, FINGER_REST, FINGER_REST] as const;

export const FINGER_CHOREOGRAPHY: Readonly<Record<MotionTemplateId, readonly FingerKey[]>> = {
  // Re-grip, clamp through the sweep, the lower fingers loosen as the knife rolls, re-grip.
  arc: [
    { u: 0, open: CLOSED, thumb: 0 },
    { u: 0.1, open: [0.08, 0.12, 0.16, 0.2], thumb: 0.15 },
    { u: 0.2, open: CLOSED, thumb: 0 },
    { u: 0.45, open: CLOSED, thumb: 0 },
    { u: 0.55, open: [0, 0.05, 0.15, 0.22], thumb: 0.1 },
    { u: 0.7, open: CLOSED, thumb: 0 },
    { u: 1, open: REST, thumb: FINGER_REST },
  ],
  // Re-grip on the pull back, locked for the push, a short give after it.
  thrust: [
    { u: 0, open: CLOSED, thumb: 0 },
    { u: 0.12, open: [0.1, 0.12, 0.12, 0.1], thumb: 0.2 },
    { u: 0.22, open: CLOSED, thumb: 0 },
    { u: 0.47, open: CLOSED, thumb: 0 },
    { u: 0.53, open: [0.12, 0.15, 0.18, 0.2], thumb: 0.15 },
    { u: 0.64, open: CLOSED, thumb: 0 },
    { u: 1, open: REST, thumb: FINGER_REST },
  ],
  // The hand opens to turn the knife over, closes hard round it, then eases.
  pommel: [
    { u: 0, open: CLOSED, thumb: 0 },
    { u: 0.09, open: [0.25, 0.25, 0.2, 0.15], thumb: 0.5 },
    { u: 0.19, open: CLOSED, thumb: 0 },
    { u: 0.47, open: CLOSED, thumb: 0 },
    { u: 0.53, open: [0.06, 0.08, 0.1, 0.12], thumb: 0.05 },
    { u: 0.62, open: CLOSED, thumb: 0 },
    { u: 1, open: REST, thumb: FINGER_REST },
  ],
  // Tight through the low pull; the index side gives as the hand draws back.
  hook: [
    { u: 0, open: CLOSED, thumb: 0 },
    { u: 0.1, open: [0.06, 0.1, 0.14, 0.18], thumb: 0.1 },
    { u: 0.2, open: CLOSED, thumb: 0 },
    { u: 0.49, open: CLOSED, thumb: 0 },
    { u: 0.57, open: [0.2, 0.1, 0.05, 0], thumb: 0.25 },
    { u: 0.72, open: CLOSED, thumb: 0 },
    { u: 1, open: REST, thumb: FINGER_REST },
  ],
  // Index and middle fingers and the thumb reach out to meet the arm while the
  // last two fingers keep the knife, snap shut as it lands, then let go.
  trap: [
    { u: 0, open: CLOSED, thumb: 0 },
    { u: 0.1, open: [0.3, 0.2, 0.05, 0], thumb: 0.3 },
    { u: 0.2, open: [0.55, 0.4, 0, 0], thumb: 0.6 },
    { u: 0.34, open: [0.65, 0.45, 0, 0], thumb: 0.75 },
    { u: 0.4, open: CLOSED, thumb: 0 },
    { u: 0.52, open: CLOSED, thumb: 0 },
    { u: 0.6, open: [0.35, 0.2, 0, 0], thumb: 0.4 },
    { u: 0.72, open: CLOSED, thumb: 0 },
    { u: 1, open: REST, thumb: FINGER_REST },
  ],
  // Loose at the top of the raise, clamped just before it comes down, eased after.
  chop: [
    { u: 0, open: CLOSED, thumb: 0 },
    { u: 0.22, open: [0.1, 0.14, 0.18, 0.22], thumb: 0.2 },
    { u: 0.34, open: [0.12, 0.16, 0.2, 0.24], thumb: 0.2 },
    { u: 0.41, open: CLOSED, thumb: 0 },
    { u: 0.49, open: CLOSED, thumb: 0 },
    { u: 0.56, open: [0.08, 0.1, 0.14, 0.18], thumb: 0.12 },
    { u: 0.68, open: CLOSED, thumb: 0 },
    { u: 1, open: REST, thumb: FINGER_REST },
  ],
};

/** Fingers at normalised time `u` of a takedown; writes `out.open` (length 4) and returns the thumb lift. */
export function sampleFingers(motion: MotionTemplateId, u: number, open: number[]): number {
  const keys = FINGER_CHOREOGRAPHY[motion];
  let i = 0;
  while (i < keys.length - 2 && u > keys[i + 1].u) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b.u - a.u;
  let s = span > 0 ? (u - a.u) / span : 1;
  s = s < 0 ? 0 : s > 1 ? 1 : s;
  s = s * s * (3 - 2 * s);
  for (let k = 0; k < 4; k++) open[k] = a.open[k] + (b.open[k] - a.open[k]) * s;
  return a.thumb + (b.thumb - a.thumb) * s;
}
