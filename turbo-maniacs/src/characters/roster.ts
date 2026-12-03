import type { KartStats } from '../vehicles/KartStats';

export interface CharacterDef {
  id: string;
  name: string;
  tagline: string;
  bio: string;
  specialty: string;
  kartName: string;
  stats: KartStats;
  /** Extra spin-out recovery multiplier (< 1 = recovers faster). */
  recoveryMul: number;
  colors: { primary: string; secondary: string; accent: string; skin: string };
  kartAsset: string;
  characterAsset: string;
  wheelAsset: string;
  /** Wheel scale relative to the wheel asset's fitted size. */
  wheelScale: number;
  voice: { pitch: number; formant: number; speed: number };
  /** AI personality when driven by the computer. */
  ai: { aggression: number; lineBias: number; driftAffinity: number; itemPatience: number };
  unlock: { kind: 'start' } | { kind: 'cup'; cup: string; label: string };
}

export const ROSTER: CharacterDef[] = [
  {
    id: 'nitro-jack',
    name: 'Nitro Jack',
    tagline: 'Born to floor it.',
    bio: 'A rebel street racer with aviator goggles, gravity-defying hair and zero respect for the brake pedal.',
    specialty: 'Top speed',
    kartName: 'Red Menace (hot rod)',
    stats: { speed: 9, accel: 5, handling: 5, weight: 6, turbo: 5, drift: 5 },
    recoveryMul: 1,
    colors: { primary: '#e8262b', secondary: '#1d1d24', accent: '#ffb43b', skin: '#e9b38a' },
    kartAsset: 'kart_nitro_jack',
    characterAsset: 'char_nitro_jack',
    wheelAsset: 'wheel_standard',
    wheelScale: 1,
    voice: { pitch: 1.0, formant: 1.0, speed: 1.1 },
    ai: { aggression: 0.8, lineBias: 0.0, driftAffinity: 0.7, itemPatience: 0.3 },
    unlock: { kind: 'start' },
  },
  {
    id: 'luna-volt',
    name: 'Luna Volt',
    tagline: 'Fully charged.',
    bio: 'Genius inventor who built her electric racer out of a vending machine and three stolen satellites.',
    specialty: 'Acceleration',
    kartName: 'Volt Runner (electric)',
    stats: { speed: 5, accel: 9, handling: 6, weight: 4, turbo: 6, drift: 5 },
    recoveryMul: 1,
    colors: { primary: '#2f7bff', secondary: '#ffffff', accent: '#36f0ff', skin: '#f2c9a5' },
    kartAsset: 'kart_luna_volt',
    characterAsset: 'char_luna_volt',
    wheelAsset: 'wheel_standard',
    wheelScale: 0.95,
    voice: { pitch: 1.45, formant: 1.25, speed: 1.15 },
    ai: { aggression: 0.5, lineBias: 0.15, driftAffinity: 0.8, itemPatience: 0.6 },
    unlock: { kind: 'start' },
  },
  {
    id: 'rocco',
    name: 'Rocco',
    tagline: 'SMASH FIRST. STEER LATER.',
    bio: 'A gorilla with a heart of gold and the turning circle of a cruise ship. Bumping into him is a mistake.',
    specialty: 'Weight & toughness',
    kartName: 'Banana Crusher (monster)',
    stats: { speed: 7, accel: 4, handling: 4, weight: 10, turbo: 5, drift: 3 },
    recoveryMul: 0.9,
    colors: { primary: '#ffd21f', secondary: '#3a3a3a', accent: '#ff5a1f', skin: '#4b4646' },
    kartAsset: 'kart_rocco',
    characterAsset: 'char_rocco',
    wheelAsset: 'wheel_monster',
    wheelScale: 1,
    voice: { pitch: 0.55, formant: 0.7, speed: 0.85 },
    ai: { aggression: 1.0, lineBias: -0.1, driftAffinity: 0.4, itemPatience: 0.2 },
    unlock: { kind: 'start' },
  },
  {
    id: 'gizmo',
    name: 'Gizmo',
    tagline: 'Calculating… you lose.',
    bio: 'A pocket-sized robot with a screen for a face and an opinion about everything. Corners like it is on rails.',
    specialty: 'Handling',
    kartName: 'Byte Buggy (tech)',
    stats: { speed: 5, accel: 6, handling: 10, weight: 3, turbo: 6, drift: 6 },
    recoveryMul: 1,
    colors: { primary: '#f4f6f8', secondary: '#18c2b5', accent: '#ff8a1f', skin: '#cfd6dc' },
    kartAsset: 'kart_gizmo',
    characterAsset: 'char_gizmo',
    wheelAsset: 'wheel_standard',
    wheelScale: 0.85,
    voice: { pitch: 1.7, formant: 1.6, speed: 1.35 },
    ai: { aggression: 0.3, lineBias: 0.05, driftAffinity: 0.9, itemPatience: 0.7 },
    unlock: { kind: 'start' },
  },
  {
    id: 'captain-fang',
    name: 'Captain Fang',
    tagline: 'All hands on wreck!',
    bio: 'A shark pirate who traded the seven seas for the racing circuit. His hat is bigger than your kart.',
    specialty: 'Speed & toughness',
    kartName: 'Jaws of Fortune (galleon)',
    stats: { speed: 8, accel: 4, handling: 5, weight: 8, turbo: 5, drift: 4 },
    recoveryMul: 0.95,
    colors: { primary: '#7e5232', secondary: '#1f2f55', accent: '#e0b343', skin: '#8fa3b8' },
    kartAsset: 'kart_captain_fang',
    characterAsset: 'char_captain_fang',
    wheelAsset: 'wheel_standard',
    wheelScale: 1.05,
    voice: { pitch: 0.75, formant: 0.85, speed: 0.95 },
    ai: { aggression: 0.9, lineBias: -0.2, driftAffinity: 0.5, itemPatience: 0.4 },
    unlock: { kind: 'start' },
  },
  {
    id: 'vex',
    name: 'Vex',
    tagline: 'Take me to your finish line.',
    bio: 'A three-eyed tourist from beyond the stars who bolted wheels onto a saucer because it looked fun.',
    specialty: 'Turbo',
    kartName: 'Saucer Sprinter (spacecraft)',
    stats: { speed: 6, accel: 6, handling: 5, weight: 4, turbo: 9, drift: 5 },
    recoveryMul: 1,
    colors: { primary: '#7be03a', secondary: '#c0c7d0', accent: '#b44dff', skin: '#86e04a' },
    kartAsset: 'kart_vex',
    characterAsset: 'char_vex',
    wheelAsset: 'wheel_standard',
    wheelScale: 0.9,
    voice: { pitch: 1.25, formant: 1.9, speed: 1.4 },
    ai: { aggression: 0.6, lineBias: 0.2, driftAffinity: 0.7, itemPatience: 0.5 },
    unlock: { kind: 'cup', cup: 'sun-cup', label: 'Finish the Sunshine Cup' },
  },
  {
    id: 'blaze',
    name: 'Blaze',
    tagline: 'Sideways is the fast way.',
    bio: 'A thrill-seeking fox and rally legend. If a corner exists, Blaze is already drifting through it.',
    specialty: 'Drift',
    kartName: 'Dust Devil (rally buggy)',
    stats: { speed: 6, accel: 6, handling: 7, weight: 5, turbo: 6, drift: 10 },
    recoveryMul: 1,
    colors: { primary: '#ff7a1a', secondary: '#ffffff', accent: '#2a2a2a', skin: '#ff8c3a' },
    kartAsset: 'kart_blaze',
    characterAsset: 'char_blaze',
    wheelAsset: 'wheel_monster',
    wheelScale: 0.82,
    voice: { pitch: 1.2, formant: 1.1, speed: 1.2 },
    ai: { aggression: 0.6, lineBias: -0.05, driftAffinity: 1.0, itemPatience: 0.4 },
    unlock: { kind: 'start' },
  },
  {
    id: 'doom-kid',
    name: 'Doom Kid',
    tagline: 'Chaos is my co-pilot!',
    bio: 'A tiny demon with a huge laugh. Gets knocked down constantly — and is back on the throttle before you blink.',
    specialty: 'Acceleration & recovery',
    kartName: 'Hellwagon (dragon exhausts)',
    stats: { speed: 6, accel: 8, handling: 6, weight: 4, turbo: 6, drift: 5 },
    recoveryMul: 0.7,
    colors: { primary: '#1b1b1f', secondary: '#d01f2f', accent: '#ff9a2a', skin: '#d8323c' },
    kartAsset: 'kart_doom_kid',
    characterAsset: 'char_doom_kid',
    wheelAsset: 'wheel_standard',
    wheelScale: 0.9,
    voice: { pitch: 1.55, formant: 1.35, speed: 1.5 },
    ai: { aggression: 0.95, lineBias: 0.1, driftAffinity: 0.6, itemPatience: 0.1 },
    unlock: { kind: 'cup', cup: 'fire-ice-cup', label: 'Finish the Fire & Ice Cup' },
  },
];

export function getCharacter(id: string): CharacterDef {
  const c = ROSTER.find((r) => r.id === id);
  if (!c) throw new Error(`unknown character ${id}`);
  return c;
}
