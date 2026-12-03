// Data model for circuits. Tracks are pure data: the builder turns them into
// meshes + colliders, the spline gives gameplay (progress, AI, minimap).

export type ThemeId = 'tropical' | 'neon' | 'jurassic' | 'volcano' | 'candy' | 'frozen';

export type SurfaceType =
  | 'road'
  | 'offroad'
  | 'ice'
  | 'sticky'
  | 'slick'
  | 'boost'
  | 'ramp'
  | 'jelly'
  | 'bridge';

/** Control point of the closed centre-line spline (metres, y up). */
export interface ControlPoint {
  x: number;
  z: number;
  y?: number;
  /** Road width at this point (default: TrackDef.width). */
  w?: number;
  /** Banking in degrees (positive = right side low). */
  bank?: number;
}

/**
 * Range along the main track, authored in CONTROL-POINT units: 6.5 means halfway
 * between control points 6 and 7. `from > to` wraps over the start line.
 * (All `at`/`from`/`to` fields of TrackDef use these units and are converted to
 * arc length by TrackPath.cpToS when the track is built.)
 */
export interface Range {
  from: number;
  to: number;
}

export interface RampDef {
  at: number;
  /** Lateral offset from centre in metres (+ = right). */
  offset: number;
  width: number;
  length: number;
  height: number;
  /** Extra upward speed (m/s) granted at take-off. */
  kick?: number;
  style?: 'wood' | 'metal' | 'jelly' | 'rock' | 'ice';
}

export interface ShortcutDef {
  /** Main-track control-point parameter where the shortcut leaves. */
  from: number;
  /** Main-track control-point parameter where it rejoins. */
  to: number;
  /** Intermediate world-space points (x, z, y) — scaled by TrackDef.scale like the main points. */
  via: [number, number, number][];
  width: number;
  surface?: SurfaceType;
  /** Gap (no road, deadly ground) as fractions of the shortcut length, with a ramp just before it. */
  gap?: { from: number; to: number; rampHeight: number; kick: number };
  name: string;
}

export type HazardKind = 'crab' | 'traffic' | 'dino' | 'geyser' | 'rock' | 'bumper' | 'snowball' | 'crumble';

export interface HazardDef {
  kind: HazardKind;
  at: number;
  /** Lateral offset (m) — for bumpers/geysers the fixed position, for movers the centre of motion. */
  offset?: number;
  /** Period in seconds (movers / periodic hazards). */
  period?: number;
  /** Phase offset in [0,1). */
  phase?: number;
  /** For crumble: length of the bridge section (metres). */
  span?: number;
}

export interface SurfacePatch {
  from: number;
  to: number;
  /** Lateral band (m from centre). */
  min: number;
  max: number;
  type: SurfaceType;
}

export interface DecorRule {
  asset: string;
  count: number;
  /** Distance band from the road edge (m). */
  near: number;
  far: number;
  scale?: [number, number];
  /** Optional lap range to restrict placement. */
  range?: Range;
  /** Place on the liquid/void side too (e.g. shipwreck in the lagoon). */
  allowVoid?: boolean;
}

export interface TerrainDef {
  /** Height of the far landscape relative to y=0. */
  base: number;
  amplitude: number;
  scale: number;
  /** Ground level in void sections (below the liquid). */
  voidDepth: number;
  liquid: 'water' | 'lava' | 'chocolate' | 'ice' | 'none';
  liquidLevel: number;
  /** Below this y a kart is considered fallen even without liquid. */
  killY: number;
}

export interface TrackDef {
  id: string;
  name: string;
  subtitle: string;
  theme: ThemeId;
  description: string;
  laps: number;
  width: number;
  /** Uniform x/z scale applied to points and shortcut vias. */
  scale: number;
  /** Automatic banking factor (rad per rad/m of curvature). */
  autoBank: number;
  points: ControlPoint[];
  /** Missing road sections that must be jumped (ramp generated just before). */
  gaps: { at: number; length: number; rampHeight: number; kick: number }[];
  walls: (Range & { side: 'both' | 'left' | 'right' })[];
  /** Sections where the ground beside the road drops away (bridges, cliffs). */
  voids: Range[];
  tunnels: Range[];
  ramps: RampDef[];
  boostPads: { at: number; offset: number }[];
  itemRows: number[];
  capsuleLines: { from: number; to: number; offset: number; count: number }[];
  shortcuts: ShortcutDef[];
  surfaces: SurfacePatch[];
  hazards: HazardDef[];
  grip: { road: number; offroad: number; offroadSpeed: number };
  terrain: TerrainDef;
  decor: DecorRule[];
  /** Hand-tuned unlock/recommendation order (1 = easiest). */
  order: number;
}
