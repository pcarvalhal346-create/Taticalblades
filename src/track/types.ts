export type Vec3Tuple = [number, number, number];
export type SectionKind = 'bridge' | 'tunnel' | 'gallery';
export type SurfaceKind = 'asphalt' | 'cobble' | 'dirt';
/** -1 = esquerda, +1 = direita (no sentido da corrida). */
export type Side = -1 | 1;

export interface SectionDef { kind: SectionKind; from: number; to: number }
export interface RunoffDef { from: number; to: number; side: Side; width: number }
export interface RampDef {
  /** Índice do trajeto: 0 = estrada principal, 1.. = atalhos. */
  path: number;
  s: number;
  d: number;
  width: number;
  length: number;
  height: number;
  /** Rampas especiais dão direito a câmara cinematográfica. */
  special: boolean;
}
export interface ShortcutDef {
  name: string;
  from: number;
  to: number;
  side: Side;
  halfWidth: number;
  surface: SurfaceKind;
  points: Vec3Tuple[];
}
export type PickupKind = 'nitro' | 'shield';
export interface PickupDef { path: number; s: number; d: number; kind: PickupKind }

export interface TrackDefinition {
  id: string;
  name: string;
  points: Vec3Tuple[];
  halfWidth: number;
  shoulder: number;
  sections: SectionDef[];
  runoffs: RunoffDef[];
  ramps: RampDef[];
  shortcuts: ShortcutDef[];
  pickups: PickupDef[];
}
