export type BikeVariant = 'streetfighter' | 'sport' | 'bruiser';

/** Parâmetros geométricos que diferenciam as motos produzidas pela MotorcycleFactory. */
export interface VariantSpec {
  label: string;
  wheelbase: number;
  tankHeight: number; tankWidth: number;
  tailLift: number; tailLength: number;
  fairing: 'mask' | 'full' | 'round';
  rearTyre: number;
  barHeight: number; barWidth: number;
  spokes: number;
  exhaust: 'side' | 'under' | 'twin';
  bulk: number;
}
export const VARIANTS: Record<BikeVariant, VariantSpec> = {
  streetfighter: { label: 'Streetfighter', wheelbase: 1.42, tankHeight: 0.9, tankWidth: 0.19, tailLift: 0.12, tailLength: 0.56, fairing: 'mask', rearTyre: 0.1, barHeight: 0.98, barWidth: 0.37, spokes: 5, exhaust: 'side', bulk: 1 },
  sport: { label: 'Superdesportiva', wheelbase: 1.4, tankHeight: 0.88, tankWidth: 0.185, tailLift: 0.17, tailLength: 0.52, fairing: 'full', rearTyre: 0.1, barHeight: 0.88, barWidth: 0.32, spokes: 6, exhaust: 'under', bulk: 0.96 },
  bruiser: { label: 'Muscle', wheelbase: 1.52, tankHeight: 0.92, tankWidth: 0.22, tailLift: 0.04, tailLength: 0.5, fairing: 'round', rearTyre: 0.122, barHeight: 1.0, barWidth: 0.4, spokes: 3, exhaust: 'twin', bulk: 1.12 },
};
