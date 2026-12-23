import type { PaintScheme } from '../config/paint';
import type { BikeVariant } from '../vehicle/variants';

export interface Personality {
  name: string;
  tag: string;
  /** 0..1: fidelidade ao perfil de velocidade ideal. */
  skill: number;
  /** Multiplicador constante de velocidade máxima. */
  pace: number;
  /** 0..1: vontade de procurar contacto. */
  aggression: number;
  /** 0..1: probabilidade de bloquear um golpe anunciado. */
  guard: number;
  /** 0..1: apetência por atalhos e rampas. */
  daring: number;
  /** Energia mínima antes de usar nitro. */
  nitroAt: number;
  /** Desvio lateral preferido em relação à linha ideal. */
  bias: number;
  variant: BikeVariant;
  paint: PaintScheme;
}

/** Sete rivais originais, com nomes fictícios. */
export const PERSONALITIES: Personality[] = [
  { name: 'Faísca', tag: 'Sprinter impaciente', skill: 0.95, pace: 1.01, aggression: 0.45, guard: 0.3, daring: 0.6, nitroAt: 22, bias: -0.8, variant: 'sport', paint: { body: 0xffc21a, accent: 0x16181d, rims: 0x16181d, helmet: 0xffc21a, suit: 0x23262e, trail: 0xffd23a } },
  { name: 'Marreta', tag: 'Brigão de serviço', skill: 0.89, pace: 0.975, aggression: 1, guard: 0.35, daring: 0.25, nitroAt: 55, bias: 0.9, variant: 'bruiser', paint: { body: 0x7a1f2b, accent: 0xe8dcc4, rims: 0x2a2a2e, helmet: 0x1c1c20, suit: 0x3a1a1f, trail: 0xff4a3a } },
  { name: 'Maré Alta', tag: 'Técnica e fria', skill: 1, pace: 0.995, aggression: 0.2, guard: 0.7, daring: 0.45, nitroAt: 80, bias: 0, variant: 'sport', paint: { body: 0x0f7f8c, accent: 0xf6f1e4, rims: 0xf6f1e4, helmet: 0xf6f1e4, suit: 0x12454f, trail: 0x3ff0e0 } },
  { name: 'Corvo', tag: 'Oportunista', skill: 0.95, pace: 0.985, aggression: 0.75, guard: 0.6, daring: 0.8, nitroAt: 45, bias: -0.5, variant: 'streetfighter', paint: { body: 0x23232b, accent: 0x8f6bff, rims: 0x8f6bff, helmet: 0x23232b, suit: 0x18181d, trail: 0xa27bff } },
  { name: 'Azulejo', tag: 'Clássico e certinho', skill: 0.93, pace: 0.98, aggression: 0.3, guard: 0.55, daring: 0.3, nitroAt: 65, bias: 0.4, variant: 'streetfighter', paint: { body: 0xf3f0e6, accent: 0x1f4fae, rims: 0x1f4fae, helmet: 0x1f4fae, suit: 0xe9e5d8, trail: 0x6aa8ff } },
  { name: 'Trovoada', tag: 'Tudo ou nada', skill: 0.88, pace: 1.02, aggression: 0.8, guard: 0.15, daring: 0.95, nitroAt: 15, bias: -0.3, variant: 'bruiser', paint: { body: 0xf0f0f4, accent: 0xe23fa0, rims: 0xe23fa0, helmet: 0xe23fa0, suit: 0x2b2438, trail: 0xff6ad0 } },
  { name: 'Salgueiro', tag: 'Veterano paciente', skill: 0.92, pace: 0.965, aggression: 0.5, guard: 0.8, daring: 0.5, nitroAt: 99, bias: 0.6, variant: 'streetfighter', paint: { body: 0x3f7a3d, accent: 0xf2d16b, rims: 0xf2d16b, helmet: 0x3f7a3d, suit: 0x27402b, trail: 0xa6ff6a } },
];
