export type QualityId = 'baixa' | 'media' | 'alta';
export interface Quality {
  label: string; pixelRatio: number; shadows: number; post: boolean; antialias: boolean;
  scenery: number; particles: number; range: number; speedLines: number; far: number;
  /** Distância (m) a que uma mota passa à versão simplificada, num único draw call. */
  lod: number;
}
export const QUALITY: Record<QualityId, Quality> = {
  baixa: { label: 'Baixa', pixelRatio: 1.25, shadows: 0, post: false, antialias: true, scenery: 0.4, particles: 0.45, range: 480, speedLines: 36, far: 1500, lod: 26 },
  media: { label: 'Média', pixelRatio: 1.5, shadows: 1024, post: false, antialias: true, scenery: 0.75, particles: 0.8, range: 760, speedLines: 60, far: 2200, lod: 48 },
  alta: { label: 'Alta', pixelRatio: 2, shadows: 2048, post: true, antialias: true, scenery: 1, particles: 1, range: 1300, speedLines: 90, far: 2800, lod: 75 },
};
const HASH = 'qualidade-';
export const rememberQuality = (q: QualityId): void => { location.hash = HASH + q; };
export function defaultQuality(): QualityId {
  // Escolha guardada no endereço quando o browser não permite gravar (ver Game.apply).
  const asked = location.hash.slice(HASH.length + 1);
  if (location.hash.startsWith(`#${HASH}`) && asked in QUALITY) return asked as QualityId;
  const touch = matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  // `deviceMemory` não existe no Safari; os iPhone atuais aguentam a qualidade média.
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  if (touch) return memory >= 6 && cores >= 6 ? 'media' : 'baixa';
  return cores >= 8 ? 'alta' : 'media';
}
