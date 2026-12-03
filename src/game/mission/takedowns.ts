import { angleDiff, distance, forwardX, forwardZ, hasLineOfSight, yawTowards, type Solid } from './geometry';

/**
 * Takedowns are game choreography: short, stylised sequences selected by a
 * button. They describe camera/viewmodel motion for the presentation layer,
 * never real-world technique.
 */
export type TakedownKind = 'eliminate' | 'neutralize';

export interface ViewmodelKey {
  /** Seconds from the start of the sequence. */
  t: number;
  /** Offset in camera space (m): x right, y up, z toward the viewer. */
  pos: [number, number, number];
  /** Euler rotation (rad), camera space. */
  rot: [number, number, number];
}

export interface TakedownChoreography {
  kind: TakedownKind;
  label: string;
  duration: number;
  /** Time spent closing the distance to the anchor behind the NPC. */
  approach: number;
  /** Moment the NPC is down (state change, effects). */
  impact: number;
  /** How the NPC falls: lethal sequences collapse forward, non-lethal slump. */
  reaction: 'collapse' | 'slump';
  /** Viewmodel keyframes; the idle pose is the first key. */
  keys: ViewmodelKey[];
  /** Whether stylised blood effects may play (if enabled in settings). */
  bloodEffects: boolean;
}

/** Idle grip pose of the training blade in camera space. */
export const VIEWMODEL_IDLE: ViewmodelKey = { t: 0, pos: [0.2, -0.2, -0.42], rot: [0.1, 0.25, 0.15] };

export const TAKEDOWNS: Readonly<Record<TakedownKind, TakedownChoreography>> = {
  eliminate: {
    kind: 'eliminate',
    label: 'Eliminate',
    duration: 1.5,
    approach: 0.28,
    impact: 0.62,
    reaction: 'collapse',
    bloodEffects: true,
    keys: [
      VIEWMODEL_IDLE,
      { t: 0.3, pos: [0.3, -0.05, -0.38], rot: [0.35, 0.7, 0.6] },
      { t: 0.48, pos: [0.34, 0.02, -0.34], rot: [0.4, 0.9, 0.9] },
      { t: 0.62, pos: [-0.12, -0.04, -0.5], rot: [0.15, -0.5, 0.2] },
      { t: 0.8, pos: [-0.2, -0.12, -0.46], rot: [0.05, -0.7, 0] },
      { t: 1.5, pos: VIEWMODEL_IDLE.pos, rot: VIEWMODEL_IDLE.rot },
    ],
  },
  neutralize: {
    kind: 'neutralize',
    label: 'Neutralize',
    duration: 1.6,
    approach: 0.28,
    impact: 0.7,
    reaction: 'slump',
    bloodEffects: false,
    keys: [
      VIEWMODEL_IDLE,
      { t: 0.3, pos: [0.16, -0.12, -0.3], rot: [-0.3, 0.2, 1.4] },
      { t: 0.52, pos: [0.14, -0.02, -0.28], rot: [-0.55, 0.15, 1.6] },
      { t: 0.7, pos: [0.05, -0.1, -0.5], rot: [-0.2, 0.1, 1.5] },
      { t: 0.95, pos: [0.12, -0.16, -0.44], rot: [0, 0.2, 0.8] },
      { t: 1.6, pos: VIEWMODEL_IDLE.pos, rot: VIEWMODEL_IDLE.rot },
    ],
  },
};

export const TAKEDOWN_RANGE = 1.8;
/** Player must approach outside this half-angle of the NPC's facing ("from behind"). */
export const TAKEDOWN_REAR_HALF = (100 * Math.PI) / 180;
/** Player must be looking at the NPC within this half-angle. */
export const TAKEDOWN_AIM_HALF = (55 * Math.PI) / 180;
/** Distance behind the NPC where the player ends the approach. */
export const TAKEDOWN_ANCHOR = 0.7;

export interface TakedownCheck {
  player: { x: number; z: number; yaw: number };
  npc: { x: number; z: number; yaw: number; role: 'guard' | 'target'; available: boolean };
}

/** Takedown options for one NPC; empty when not possible. */
export function takedownOptions(c: TakedownCheck, solids: readonly Solid[]): TakedownKind[] {
  const { player: p, npc: n } = c;
  if (!n.available) return [];
  const d = distance(p.x, p.z, n.x, n.z);
  if (d > TAKEDOWN_RANGE) return [];
  if (Math.abs(angleDiff(p.yaw, yawTowards(n.x - p.x, n.z - p.z))) > TAKEDOWN_AIM_HALF) return [];
  // Approach angle relative to where the NPC faces.
  const fromNpc = yawTowards(p.x - n.x, p.z - n.z);
  if (Math.abs(angleDiff(n.yaw, fromNpc)) < TAKEDOWN_REAR_HALF) return [];
  if (!hasLineOfSight(p.x, p.z, 1.2, n.x, n.z, 1.2, solids)) return [];
  return n.role === 'target' ? ['eliminate'] : ['eliminate', 'neutralize'];
}

/** Where the player stands to perform the sequence (behind the NPC, facing the same way). */
export function takedownAnchor(n: { x: number; z: number; yaw: number }): { x: number; z: number; yaw: number } {
  return { x: n.x - forwardX(n.yaw) * TAKEDOWN_ANCHOR, z: n.z - forwardZ(n.yaw) * TAKEDOWN_ANCHOR, yaw: n.yaw };
}

/** Interpolated viewmodel pose at time t (writes into `out`). */
export function sampleViewmodel(keys: readonly ViewmodelKey[], t: number, out: { pos: number[]; rot: number[] }): void {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1].t) i++;
  const a = keys[i];
  const b = keys[Math.min(i + 1, keys.length - 1)];
  const span = b.t - a.t;
  let u = span > 0 ? (t - a.t) / span : 1;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  u = u * u * (3 - 2 * u); // smoothstep
  for (let k = 0; k < 3; k++) {
    out.pos[k] = a.pos[k] + (b.pos[k] - a.pos[k]) * u;
    out.rot[k] = a.rot[k] + (b.rot[k] - a.rot[k]) * u;
  }
}
