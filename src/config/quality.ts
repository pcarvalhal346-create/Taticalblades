export type QualityId = 'baixa' | 'media' | 'alta';
export interface Quality {
  label: string; pixelRatio: number; shadows: number; post: boolean; antialias: boolean;
  scenery: number; particles: number; range: number; speedLines: number; far: number;
}
export const QUALITY: Record<QualityId, Quality> = {
  baixa: { label: 'Baixa', pixelRatio: 1, shadows: 0, post: false, antialias: false, scenery: 0.4, particles: 0.45, range: 480, speedLines: 36, far: 1500 },
  media: { label: 'Média', pixelRatio: 1.5, shadows: 1024, post: false, antialias: true, scenery: 0.75, particles: 0.8, range: 760, speedLines: 60, far: 2200 },
  alta: { label: 'Alta', pixelRatio: 2, shadows: 2048, post: true, antialias: true, scenery: 1, particles: 1, range: 1300, speedLines: 90, far: 2800 },
};
export function defaultQuality(): QualityId {
  const touch = matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  if (touch) return cores >= 8 ? 'media' : 'baixa';
  return cores >= 8 ? 'alta' : 'media';
}
