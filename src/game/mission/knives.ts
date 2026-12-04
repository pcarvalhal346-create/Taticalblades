/**
 * Knife movesets (Phase M2). A knife is data: a placeholder shape for the
 * first-person view, game-balance values (tempo, reach) and up to four moves.
 * A move picks a game zone (high / low / weapon), an outcome and a context,
 * and references a motion template: a short, stylised camera/viewmodel
 * choreography. None of this describes real-world technique.
 */

import { BLADE_CATEGORIES, type BladeCategory } from '../types';

export type MoveOutcome = 'eliminate' | 'neutralize' | 'disarm';
/** Abstract game zones: upper body, footing, or the guard's weapon. */
export type MoveZone = 'high' | 'low' | 'weapon';
/** rear: unaware NPC from behind (or a stunned one); front: armed guard facing the player. */
export type MoveContext = 'rear' | 'front';
/** How the NPC figure reacts (presentation only). */
export type Reaction = 'collapse' | 'slump' | 'sweep' | 'stagger';
export type MotionTemplateId = 'arc' | 'thrust' | 'pommel' | 'hook' | 'trap' | 'chop';
export type Grip = 'forward' | 'reverse';

export interface ViewmodelKey {
  /** Seconds from the start of the sequence. */
  t: number;
  /** Offset in camera space (m): x right, y up, z toward the viewer. */
  pos: [number, number, number];
  /** Euler rotation (rad), camera space. */
  rot: [number, number, number];
}

export interface KnifeMove {
  id: string;
  name: string;
  zone: MoveZone;
  outcome: MoveOutcome;
  context: MoveContext;
  motion: MotionTemplateId;
  reaction: Reaction;
  /** Radius (m) in which other NPCs hear the move at impact. */
  noise: number;
}

/** Placeholder viewmodel shape (generic, non-branded silhouette). */
export interface KnifeShape {
  grip: Grip;
  /** Blade outline in metres: x along the blade from the guard, y up (edge down). */
  profile: ReadonlyArray<readonly [number, number]>;
  handleLength: number;
  handleRadius: number;
  /** Finger ring at the pommel. */
  ring: boolean;
  /** Closed guard arc over the fist. */
  knuckleGuard: boolean;
  /**
   * Thumb placement (visual only): wrapped over the fingers (default) or
   * resting along the spine. Spine needs a forward grip.
   */
  thumb?: 'wrap' | 'spine';
  handleColor: string;
  accentColor: string;
  bladeColor: string;
}

export interface KnifeDefinition {
  id: string;
  name: string;
  /** Category label shown in the UI (a knife type, not a brand). */
  type: string;
  summary: string;
  /** Time multiplier for every sequence (<1 faster, >1 slower). */
  tempo: number;
  /** Takedown range in metres (game balance). */
  reach: number;
  shape: KnifeShape;
  moves: KnifeMove[];
  /** Phase M5: requisition price in credits (0 = issued to every player). */
  price: number;
  /**
   * Phase M5: workshop catalog categories whose owned items issue this knife
   * type and carry their name and finish into missions.
   */
  workshopCategories: readonly BladeCategory[];
}

/** Template keys in normalised time (0…1); the knife's idle pose is added at both ends. */
interface MotionTemplate {
  duration: number;
  /** Fraction of the sequence spent closing in on the anchor. */
  approach: number;
  /** Fraction at which the move lands. */
  impact: number;
  /** Camera pitch the view eases toward. */
  pitch: number;
  keys: Array<{ u: number; pos: [number, number, number]; rot: [number, number, number] }>;
}

export const MOTION_TEMPLATES: Readonly<Record<MotionTemplateId, MotionTemplate>> = {
  // Wide horizontal sweep across the view.
  arc: {
    duration: 1.5,
    approach: 0.19,
    impact: 0.41,
    pitch: -0.16,
    keys: [
      { u: 0.2, pos: [0.3, -0.05, -0.38], rot: [0.35, 0.7, 0.6] },
      { u: 0.32, pos: [0.34, 0.02, -0.34], rot: [0.4, 0.9, 0.9] },
      { u: 0.41, pos: [-0.12, -0.04, -0.5], rot: [0.15, -0.5, 0.2] },
      { u: 0.53, pos: [-0.2, -0.12, -0.46], rot: [0.05, -0.7, 0] },
    ],
  },
  // Pull back, then a straight push forward.
  thrust: {
    duration: 1.35,
    approach: 0.2,
    impact: 0.44,
    pitch: -0.12,
    keys: [
      { u: 0.22, pos: [0.16, -0.12, -0.26], rot: [0.05, 0.05, 0.2] },
      { u: 0.34, pos: [0.12, -0.08, -0.24], rot: [0, 0, 0.25] },
      { u: 0.44, pos: [0.04, -0.06, -0.62], rot: [0.02, -0.05, 0.1] },
      { u: 0.6, pos: [0.06, -0.12, -0.55], rot: [0.05, 0, 0.1] },
    ],
  },
  // Turned hand, short blunt strike with the handle.
  pommel: {
    duration: 1.6,
    approach: 0.18,
    impact: 0.44,
    pitch: -0.16,
    keys: [
      { u: 0.19, pos: [0.16, -0.12, -0.3], rot: [-0.3, 0.2, 1.4] },
      { u: 0.33, pos: [0.14, -0.02, -0.28], rot: [-0.55, 0.15, 1.6] },
      { u: 0.44, pos: [0.05, -0.1, -0.5], rot: [-0.2, 0.1, 1.5] },
      { u: 0.6, pos: [0.12, -0.16, -0.44], rot: [0, 0.2, 0.8] },
    ],
  },
  // Low hooking pull that takes the footing away.
  hook: {
    duration: 1.55,
    approach: 0.18,
    impact: 0.46,
    pitch: -0.42,
    keys: [
      { u: 0.2, pos: [0.28, -0.28, -0.4], rot: [-0.4, 0.6, 0.3] },
      { u: 0.34, pos: [0.22, -0.36, -0.55], rot: [-0.6, 0.3, 0.4] },
      { u: 0.46, pos: [-0.1, -0.3, -0.42], rot: [-0.3, -0.6, 0.1] },
      { u: 0.62, pos: [-0.04, -0.2, -0.36], rot: [-0.1, -0.3, 0.1] },
    ],
  },
  // Front: meet the guard's weapon arm, turn it away and strip the weapon.
  trap: {
    duration: 1.4,
    approach: 0.17,
    impact: 0.43,
    pitch: -0.02,
    keys: [
      { u: 0.18, pos: [0.12, 0.02, -0.5], rot: [0.5, 0.2, 0.4] },
      { u: 0.31, pos: [0.04, 0.06, -0.58], rot: [0.7, -0.2, 1.1] },
      { u: 0.43, pos: [0.22, -0.06, -0.36], rot: [0.2, 0.5, 1.6] },
      { u: 0.6, pos: [0.26, -0.14, -0.4], rot: [0.1, 0.4, 0.6] },
    ],
  },
  // Heavy downward strike.
  chop: {
    duration: 1.7,
    approach: 0.17,
    impact: 0.45,
    pitch: -0.24,
    keys: [
      { u: 0.22, pos: [0.22, 0.16, -0.3], rot: [-0.9, 0.3, 0.4] },
      { u: 0.34, pos: [0.2, 0.2, -0.28], rot: [-1.1, 0.25, 0.4] },
      { u: 0.45, pos: [0.02, -0.18, -0.52], rot: [0.6, 0, 0.2] },
      { u: 0.6, pos: [0, -0.22, -0.48], rot: [0.5, -0.1, 0.1] },
    ],
  },
};

/** Idle hand pose in camera space for each grip. */
export const IDLE_POSE: Readonly<Record<Grip, ViewmodelKey>> = {
  forward: { t: 0, pos: [0.2, -0.2, -0.42], rot: [0.1, 0.25, 0.15] },
  reverse: { t: 0, pos: [0.2, -0.15, -0.4], rot: [0.2, 0.3, 0.12] },
};

export const ZONE_LABEL: Record<MoveZone, string> = { high: 'High', low: 'Low', weapon: 'Weapon' };
export const OUTCOME_LABEL: Record<MoveOutcome, string> = { eliminate: 'Eliminate', neutralize: 'Neutralise', disarm: 'Disarm' };

/** A move with its timings and keyframes worked out for one knife. */
export interface ResolvedMove extends KnifeMove {
  duration: number;
  approach: number;
  impact: number;
  pitch: number;
  keys: ViewmodelKey[];
}

export function resolveMove(knife: KnifeDefinition, move: KnifeMove): ResolvedMove {
  const tpl = MOTION_TEMPLATES[move.motion];
  const duration = tpl.duration * knife.tempo;
  const idle = IDLE_POSE[knife.shape.grip];
  return {
    ...move,
    duration,
    approach: tpl.approach * duration,
    impact: tpl.impact * duration,
    pitch: tpl.pitch,
    keys: [
      { t: 0, pos: idle.pos, rot: idle.rot },
      ...tpl.keys.map((k) => ({ t: k.u * duration, pos: k.pos, rot: k.rot })),
      { t: duration, pos: idle.pos, rot: idle.rot },
    ],
  };
}

/** Every move of a knife, resolved once (the simulation keeps this list). */
export function resolveKnife(knife: KnifeDefinition): ResolvedMove[] {
  return knife.moves.map((m) => resolveMove(knife, m));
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
    // Exact end values once a segment is complete (no rounding drift).
    out.pos[k] = u >= 1 ? b.pos[k] : a.pos[k] + (b.pos[k] - a.pos[k]) * u;
    out.rot[k] = u >= 1 ? b.rot[k] : a.rot[k] + (b.rot[k] - a.rot[k]) * u;
  }
}

const ID_RE = /^[a-z0-9-]{1,40}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

/** Problems with a knife definition; empty when valid. */
export function validateKnife(k: KnifeDefinition): string[] {
  const out: string[] = [];
  if (!ID_RE.test(k.id)) out.push(`${k.id}: id must match ${ID_RE}`);
  if (!k.name.trim() || !k.type.trim()) out.push(`${k.id}: name and type are required`);
  if (!(k.tempo >= 0.6 && k.tempo <= 1.5)) out.push(`${k.id}: tempo out of range 0.6–1.5`);
  if (!(k.reach >= 1.2 && k.reach <= 2.4)) out.push(`${k.id}: reach out of range 1.2–2.4 m`);
  if (k.moves.length < 1 || k.moves.length > 4) out.push(`${k.id}: needs 1–4 moves`);
  const ids = new Set<string>();
  for (const m of k.moves) {
    if (!ID_RE.test(m.id)) out.push(`${k.id}/${m.id}: invalid move id`);
    if (ids.has(m.id)) out.push(`${k.id}/${m.id}: duplicate move id`);
    ids.add(m.id);
    if (!(m.motion in MOTION_TEMPLATES)) out.push(`${k.id}/${m.id}: unknown motion`);
    if ((m.outcome === 'disarm') !== (m.context === 'front')) out.push(`${k.id}/${m.id}: front moves are disarms and disarms are front moves`);
    if ((m.outcome === 'disarm') !== (m.zone === 'weapon')) out.push(`${k.id}/${m.id}: disarms target the weapon zone`);
    if (m.outcome === 'disarm' && m.reaction !== 'stagger') out.push(`${k.id}/${m.id}: disarms use the stagger reaction`);
    if (m.outcome !== 'disarm' && m.reaction === 'stagger') out.push(`${k.id}/${m.id}: stagger is for disarms`);
    if (!(m.noise >= 0 && m.noise <= 8)) out.push(`${k.id}/${m.id}: noise out of range 0–8 m`);
  }
  // Targets can only be eliminated from behind, so every knife needs that move.
  if (!k.moves.some((m) => m.outcome === 'eliminate' && m.context === 'rear')) out.push(`${k.id}: needs a rear eliminate move`);
  const s = k.shape;
  if (s.profile.length < 3) out.push(`${k.id}: blade profile needs ≥ 3 points`);
  for (const [x, y] of s.profile) if (!(Math.abs(x) <= 0.3 && Math.abs(y) <= 0.1)) out.push(`${k.id}: blade profile point out of bounds`);
  if (!(s.handleLength > 0.05 && s.handleLength < 0.2) || !(s.handleRadius > 0.008 && s.handleRadius < 0.03)) out.push(`${k.id}: handle size out of range`);
  for (const c of [s.handleColor, s.accentColor, s.bladeColor]) if (!COLOR_RE.test(c)) out.push(`${k.id}: invalid colour ${c}`);
  if (s.thumb !== undefined && s.thumb !== 'wrap' && s.thumb !== 'spine') out.push(`${k.id}: thumb must be wrap or spine`);
  if (s.thumb === 'spine' && s.grip !== 'forward') out.push(`${k.id}: a thumb on the spine needs a forward grip`);
  if (!(Number.isInteger(k.price) && k.price >= 0 && k.price <= 10_000)) out.push(`${k.id}: price must be an integer 0–10000`);
  for (const c of k.workshopCategories) if (!(BLADE_CATEGORIES as readonly string[]).includes(c)) out.push(`${k.id}: unknown workshop category ${c}`);
  return out;
}
