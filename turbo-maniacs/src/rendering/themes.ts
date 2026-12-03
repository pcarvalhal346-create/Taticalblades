import type { ThemeId } from '../tracks/types';

export interface ThemeVisual {
  id: ThemeId;
  skyTop: string;
  skyHorizon: string;
  skyBottom: string;
  sunColor: string;
  sunIntensity: number;
  sunDir: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  stars: boolean;
  clouds: number;
  exposure: number;
  road: { base: string; dark: string; line: string; style: 'asphalt' | 'sand' | 'dirt' | 'basalt' | 'candy' | 'snow' };
  curb: [string, string];
  wall: { style: 'tires' | 'neon' | 'logs' | 'rock' | 'candy' | 'ice'; a: string; b: string; emissive?: string };
  terrain: { low: string; mid: string; high: string; near: string };
  liquid: { color: string; deep: string; emissive?: string };
  ambientParticles: 'none' | 'ash' | 'snow' | 'sparkle' | 'leaves' | 'embers';
  music: { bpm: number; root: number; scale: number[]; progression: number[]; lead: OscillatorType; mood: 'sunny' | 'drive' | 'jungle' | 'heavy' | 'bouncy' | 'icy' };
  ambience: 'waves' | 'city' | 'jungle' | 'rumble' | 'chimes' | 'wind';
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const MIXO = [0, 2, 4, 5, 7, 9, 10];

export const THEMES: Record<ThemeId, ThemeVisual> = {
  tropical: {
    id: 'tropical',
    skyTop: '#2a7fff', skyHorizon: '#9fe3ff', skyBottom: '#f6e7b5',
    sunColor: '#fff1d6', sunIntensity: 3.0, sunDir: [0.5, 0.75, 0.35],
    hemiSky: '#bfe8ff', hemiGround: '#d9b97a', hemiIntensity: 1.1,
    fogColor: '#a8e2f5', fogNear: 160, fogFar: 620,
    stars: false, clouds: 14, exposure: 1.05,
    road: { base: '#e0c690', dark: '#c4a56c', line: '#ffffff', style: 'sand' },
    curb: ['#ff4b3e', '#ffffff'],
    wall: { style: 'tires', a: '#f7f7f7', b: '#ff4b3e' },
    terrain: { low: '#f2dc9d', mid: '#58c85a', high: '#2f9a48', near: '#e9d293' },
    liquid: { color: '#25d0d8', deep: '#0b6fa8' },
    ambientParticles: 'leaves',
    music: { bpm: 148, root: 62, scale: MAJOR, progression: [0, 4, 5, 3], lead: 'square', mood: 'sunny' },
    ambience: 'waves',
  },
  neon: {
    id: 'neon',
    skyTop: '#05031a', skyHorizon: '#3b1063', skyBottom: '#0a0718',
    sunColor: '#b7a4ff', sunIntensity: 0.9, sunDir: [-0.3, 0.8, -0.4],
    hemiSky: '#6a4cff', hemiGround: '#1a0f33', hemiIntensity: 0.9,
    fogColor: '#1d0b3a', fogNear: 90, fogFar: 520,
    stars: true, clouds: 0, exposure: 1.15,
    road: { base: '#2b2a3a', dark: '#1d1c29', line: '#36f0ff', style: 'asphalt' },
    curb: ['#ff2bd6', '#2be8ff'],
    wall: { style: 'neon', a: '#1a1a2e', b: '#ff2bd6', emissive: '#ff2bd6' },
    terrain: { low: '#1b1b2a', mid: '#23233a', high: '#2a2a45', near: '#1f1f30' },
    liquid: { color: '#141433', deep: '#05051a' },
    ambientParticles: 'sparkle',
    music: { bpm: 156, root: 57, scale: MINOR, progression: [0, 5, 3, 6], lead: 'sawtooth', mood: 'drive' },
    ambience: 'city',
  },
  jurassic: {
    id: 'jurassic',
    skyTop: '#4c9be6', skyHorizon: '#cfe9c8', skyBottom: '#7c9a5a',
    sunColor: '#fff0c4', sunIntensity: 2.6, sunDir: [-0.45, 0.7, 0.4],
    hemiSky: '#cdeccf', hemiGround: '#4f6b2e', hemiIntensity: 1.0,
    fogColor: '#bcd9b0', fogNear: 110, fogFar: 520,
    stars: false, clouds: 10, exposure: 1.0,
    road: { base: '#a8794b', dark: '#8a6038', line: '#f3dfa6', style: 'dirt' },
    curb: ['#e8d27a', '#6d4a2a'],
    wall: { style: 'logs', a: '#7a4e2a', b: '#a06a3a' },
    terrain: { low: '#6b8f3a', mid: '#3f8a3a', high: '#7b8a6a', near: '#7e6a3e' },
    liquid: { color: '#3fa5a0', deep: '#1b5c66' },
    ambientParticles: 'leaves',
    music: { bpm: 140, root: 55, scale: DORIAN, progression: [0, 3, 6, 4], lead: 'triangle', mood: 'jungle' },
    ambience: 'jungle',
  },
  volcano: {
    id: 'volcano',
    skyTop: '#1a0606', skyHorizon: '#a0321a', skyBottom: '#2a0a05',
    sunColor: '#ffc08a', sunIntensity: 2.7, sunDir: [0.2, 0.6, -0.6],
    hemiSky: '#ffa070', hemiGround: '#5a2010', hemiIntensity: 1.7,
    fogColor: '#7a2a16', fogNear: 90, fogFar: 460,
    stars: false, clouds: 0, exposure: 1.3,
    road: { base: '#3a3434', dark: '#2a2424', line: '#ffb347', style: 'basalt' },
    curb: ['#ffcc33', '#222222'],
    wall: { style: 'rock', a: '#2b2524', b: '#ff5a1f', emissive: '#ff4a10' },
    terrain: { low: '#2b2220', mid: '#3d302c', high: '#5a4a44', near: '#332a28' },
    liquid: { color: '#ff6a10', deep: '#a01a00', emissive: '#ff4a00' },
    ambientParticles: 'embers',
    music: { bpm: 162, root: 52, scale: MINOR, progression: [0, 6, 5, 4], lead: 'sawtooth', mood: 'heavy' },
    ambience: 'rumble',
  },
  candy: {
    id: 'candy',
    skyTop: '#ff9ad5', skyHorizon: '#ffe3f4', skyBottom: '#c9f5ff',
    sunColor: '#fff4fb', sunIntensity: 1.9, sunDir: [0.35, 0.8, 0.3],
    hemiSky: '#ffe0f5', hemiGround: '#a8e8ff', hemiIntensity: 0.95,
    fogColor: '#ffd8ee', fogNear: 150, fogFar: 600,
    stars: false, clouds: 16, exposure: 0.85,
    road: { base: '#f7a8c9', dark: '#ef8ab4', line: '#ffffff', style: 'candy' },
    curb: ['#ff3d6e', '#ffffff'],
    wall: { style: 'candy', a: '#ffffff', b: '#ff3d6e' },
    terrain: { low: '#fff2c4', mid: '#9ff0c8', high: '#ffc4e6', near: '#ffe6b0' },
    liquid: { color: '#6b3a1e', deep: '#3d1e0c' },
    ambientParticles: 'sparkle',
    music: { bpm: 150, root: 64, scale: MIXO, progression: [0, 3, 4, 0], lead: 'square', mood: 'bouncy' },
    ambience: 'chimes',
  },
  frozen: {
    id: 'frozen',
    skyTop: '#5f8fd6', skyHorizon: '#e3f2ff', skyBottom: '#ffffff',
    sunColor: '#f4fbff', sunIntensity: 1.8, sunDir: [-0.4, 0.55, -0.5],
    hemiSky: '#e6f4ff', hemiGround: '#9ec4e8', hemiIntensity: 0.9,
    fogColor: '#dcecfa', fogNear: 120, fogFar: 520,
    stars: false, clouds: 12, exposure: 0.8,
    road: { base: '#cfe6f7', dark: '#a9cbe6', line: '#3a7bd5', style: 'snow' },
    curb: ['#3a7bd5', '#ffffff'],
    wall: { style: 'ice', a: '#e8f6ff', b: '#9fd4ff' },
    terrain: { low: '#ffffff', mid: '#eef6ff', high: '#c9ddef', near: '#f4f9ff' },
    liquid: { color: '#bfe6ff', deep: '#7fb8e6' },
    ambientParticles: 'snow',
    music: { bpm: 144, root: 59, scale: DORIAN, progression: [0, 5, 2, 4], lead: 'triangle', mood: 'icy' },
    ambience: 'wind',
  },
};
