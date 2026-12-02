import type { CameraHomePose } from '../camera/InspectionCameraController';
import { isLightingPresetId, type LightingPresetId } from '../rendering/LightingPresets';
import type { PresentationMode } from '../rendering/StudioStage';

/**
 * Non-destructive, in-game presentation settings for an asset. They only
 * affect how the model is shown; the original file is never modified.
 */
export interface AssetPresentation {
  /** Extra rotation (degrees) applied after auto-orientation. */
  rotationDeg: [number, number, number];
  /** Longest axis horizontal, thinnest axis towards the camera. */
  autoOrient: boolean;
  /** Multiplier on the standard display size. */
  scale: number;
  /** Centre on the bounding box, or keep the file's own origin. */
  centerMode: 'bounds' | 'origin';
  /** Space around the object when framing (1 = tight). */
  framingMargin: number;
  /** Saved default camera pose, or null for the standard view. */
  defaultView: CameraHomePose | null;
  lightingPreset: LightingPresetId | null;
  mode: PresentationMode | null;
}

export const DEFAULT_PRESENTATION: Readonly<AssetPresentation> = {
  rotationDeg: [0, 0, 0],
  autoOrient: true,
  scale: 1,
  centerMode: 'bounds',
  framingMargin: 1.12,
  defaultView: null,
  lightingPreset: null,
  mode: null,
};

const num = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Validates untrusted presentation data (stored records, manifests). */
export function sanitizePresentation(raw: unknown): AssetPresentation {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rot = Array.isArray(r.rotationDeg) && r.rotationDeg.length === 3 ? r.rotationDeg : [0, 0, 0];
  const view = r.defaultView as Record<string, unknown> | null | undefined;
  return {
    rotationDeg: rot.map((v) => num(v, 0, -360, 360)) as [number, number, number],
    autoOrient: typeof r.autoOrient === 'boolean' ? r.autoOrient : DEFAULT_PRESENTATION.autoOrient,
    scale: num(r.scale, 1, 0.25, 3),
    centerMode: r.centerMode === 'origin' ? 'origin' : 'bounds',
    framingMargin: num(r.framingMargin, DEFAULT_PRESENTATION.framingMargin, 0.9, 2),
    defaultView:
      view && typeof view === 'object'
        ? { azimuth: num(view.azimuth, 0.55, -Math.PI * 4, Math.PI * 4), polar: num(view.polar, 1.12, 0.05, Math.PI - 0.05), zoom: num(view.zoom, 1, 0.2, 4) }
        : null,
    lightingPreset: isLightingPresetId(r.lightingPreset) ? r.lightingPreset : null,
    mode: r.mode === 'floating' || r.mode === 'bench' ? r.mode : null,
  };
}
