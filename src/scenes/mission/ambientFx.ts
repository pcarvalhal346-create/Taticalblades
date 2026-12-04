import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  NormalBlending,
  Points,
  ShaderMaterial,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Small ambient effects that make the level feel inhabited (realism pass,
 * stage 7). All are visual only and deterministic in time; none emits light
 * that the stealth light model does not know about:
 *  - steam drifting from vents and leaking pipe joints (soft particles, lit
 *    by the nearest lamp colour or the moon),
 *  - rooftop fans turning,
 *  - a faulty junction box that throws a short burst of sparks now and then,
 *  - a failing fluorescent tube that flickers (emissive only).
 * Motion is computed in shaders or from the clock (no per-particle CPU
 * work); everything freezes with *Reduce motion*.
 */

export interface SteamSource {
  x: number;
  y: number;
  z: number;
  /** Horizontal push (wind or the vent's direction). */
  dirX: number;
  dirZ: number;
  /** Tint: lamp-lit sources glow warm, others pick up the moonlight. */
  warm: number;
  /** Plume scale (1 = rooftop vent). */
  size: number;
}

export interface SparkSource {
  x: number;
  y: number;
  z: number;
  /** Outward normal of the box face (horizontal). */
  nx: number;
  nz: number;
}

export interface FanAnchor {
  x: number;
  y: number;
  z: number;
  r: number;
}

export interface FlickerTube {
  x: number;
  y: number;
  z: number;
  alongX: boolean;
  length: number;
}

const rng = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
};

const STEAM_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uScale;
attribute vec4 aSource; // xyz, size
attribute vec3 aDir;    // dirX, dirZ, warm
attribute float aSeed;
varying float vAlpha;
varying float vWarm;
varying float vSeed;
void main() {
  float life = 4.5 * aSource.w;
  float age = fract( uTime / life + aSeed );
  float s = aSource.w;
  // Rises, slows and spreads; pushed sideways; wobbles.
  float rise = ( 1.0 - ( 1.0 - age ) * ( 1.0 - age ) ) * 2.2 * s;
  vec3 world = aSource.xyz + vec3( aDir.x, 0.0, aDir.y ) * age * 1.6 * s + vec3( 0.0, rise, 0.0 );
  world.x += sin( uTime * 0.7 + aSeed * 40.0 ) * 0.25 * age * s;
  world.z += cos( uTime * 0.6 + aSeed * 31.0 ) * 0.25 * age * s;
  vAlpha = smoothstep( 0.0, 0.12, age ) * ( 1.0 - smoothstep( 0.45, 1.0, age ) );
  vWarm = aDir.z;
  vSeed = aSeed;
  vec4 mv = viewMatrix * vec4( world, 1.0 );
  float dist = -mv.z;
  vAlpha *= smoothstep( 0.4, 1.5, dist ) * ( 1.0 - smoothstep( 30.0, 45.0, dist ) );
  gl_PointSize = clamp( uScale * ( 0.25 + age * 0.9 ) * s / max( dist, 0.1 ), 1.0, 220.0 );
  gl_Position = projectionMatrix * mv;
}`;

const STEAM_FRAGMENT = /* glsl */ `
uniform vec3 uCool;
uniform vec3 uWarmColor;
uniform float uOpacity;
varying float vAlpha;
varying float vWarm;
varying float vSeed;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  // Soft, slightly lumpy puff (two offset lobes), never a hard disc.
  float d = length( c );
  float lobe = length( c + vec2( sin( vSeed * 50.0 ), cos( vSeed * 37.0 ) ) * 0.12 );
  float a = ( 1.0 - smoothstep( 0.05, 0.5, d ) ) * ( 0.65 + 0.35 * ( 1.0 - smoothstep( 0.0, 0.4, lobe ) ) );
  vec3 col = mix( uCool, uWarmColor, vWarm );
  gl_FragColor = vec4( col, a * vAlpha * uOpacity );
  #include <colorspace_fragment>
}`;

/** Spark bursts (shared by the shader and the audio, so the crackle lands on the burst). */
export const SPARK_PERIOD = 11;
export const SPARK_PERIOD_SLOPE = 0.37;
export function sparkOffset(index: number): number {
  return index * 4.3 + 2;
}
export function sparkPeriod(offset: number): number {
  return SPARK_PERIOD + offset * SPARK_PERIOD_SLOPE;
}
/** Number of bursts started by `time` (a burst starts when this increases). */
export function sparkBurstIndex(time: number, offset: number): number {
  return Math.floor((time + offset) / sparkPeriod(offset));
}

const SPARK_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uScale;
uniform float uEnabled;
attribute vec4 aOrigin; // xyz, burst offset (s)
attribute vec2 aNormal;
attribute vec3 aRand;
varying float vHeat;
void main() {
  // A burst every ~11 s per box, lasting under a second (sparkPeriod).
  float period = ${SPARK_PERIOD.toFixed(1)} + aOrigin.w * ${SPARK_PERIOD_SLOPE};
  float t = mod( uTime + aOrigin.w, period ) - aRand.z * 0.12;
  float life = 0.45 + aRand.x * 0.5;
  float alive = step( 0.0, t ) * ( 1.0 - step( life, t ) ) * uEnabled;
  vec3 v = vec3( aNormal.x, 0.0, aNormal.y ) * ( 1.6 + aRand.x * 2.8 );
  v.x += ( aRand.y - 0.5 ) * 2.4 * abs( aNormal.y ) + ( aRand.y - 0.5 ) * 0.6;
  v.z += ( aRand.y - 0.5 ) * 2.4 * abs( aNormal.x ) + ( aRand.x - 0.5 ) * 0.6;
  v.y = 0.8 + aRand.z * 1.8;
  float tc = max( t, 0.0 );
  vec3 world = aOrigin.xyz + v * tc + vec3( 0.0, -4.9 * tc * tc, 0.0 );
  world.y = max( world.y, 0.02 );
  vHeat = alive * ( 1.0 - tc / life );
  vec4 mv = viewMatrix * vec4( world, 1.0 );
  gl_PointSize = alive * clamp( uScale / max( -mv.z, 0.1 ), 1.5, 8.0 );
  gl_Position = projectionMatrix * mv;
}`;

const SPARK_FRAGMENT = /* glsl */ `
varying float vHeat;
void main() {
  if ( vHeat <= 0.0 ) discard;
  float d = 1.0 - smoothstep( 0.1, 0.5, length( gl_PointCoord - 0.5 ) );
  // White-hot to orange as it cools (HDR: bright enough to bloom a little).
  vec3 col = mix( vec3( 2.2, 0.75, 0.2 ), vec3( 3.2, 2.6, 1.8 ), vHeat * vHeat );
  gl_FragColor = vec4( col * d * vHeat, 1.0 );
  #include <colorspace_fragment>
}`;

export class AmbientFx {
  readonly root = new Group();
  private readonly steam: ShaderMaterial | null = null;
  private readonly sparks: ShaderMaterial | null = null;
  private readonly fans: Mesh[] = [];
  private readonly tubeMaterial: MeshStandardMaterial | null = null;
  private readonly materials: Material[] = [];

  constructor(o: { steam: readonly SteamSource[]; sparks: readonly SparkSource[]; fans: readonly FanAnchor[]; tubes: readonly FlickerTube[] }) {
    this.root.name = 'AmbientFx';
    const rand = rng(17);
    if (o.steam.length) {
      const per = 34;
      const n = o.steam.length * per;
      const pos = new Float32Array(n * 3);
      const src = new Float32Array(n * 4);
      const dir = new Float32Array(n * 3);
      const seed = new Float32Array(n);
      o.steam.forEach((s, i) => {
        for (let k = 0; k < per; k++) {
          const j = i * per + k;
          pos.set([s.x, s.y, s.z], j * 3);
          src.set([s.x, s.y, s.z, s.size], j * 4);
          dir.set([s.dirX, s.dirZ, s.warm], j * 3);
          seed[j] = (k + rand() * 0.8) / per;
        }
      });
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setAttribute('aSource', new BufferAttribute(src, 4));
      g.setAttribute('aDir', new BufferAttribute(dir, 3));
      g.setAttribute('aSeed', new BufferAttribute(seed, 1));
      this.steam = new ShaderMaterial({
        name: 'steam',
        uniforms: {
          uTime: { value: 0 },
          uScale: { value: 300 },
          uOpacity: { value: 0.16 },
          uCool: { value: new Color('#7d8796') },
          uWarmColor: { value: new Color('#c7905e') },
        },
        vertexShader: STEAM_VERTEX,
        fragmentShader: STEAM_FRAGMENT,
        transparent: true,
        blending: NormalBlending,
        depthWrite: false,
        fog: false,
      });
      this.materials.push(this.steam);
      const points = new Points(g, this.steam);
      points.name = 'steam';
      points.frustumCulled = false;
      points.renderOrder = 5;
      this.root.add(points);
    }
    if (o.sparks.length) {
      const per = 22;
      const n = o.sparks.length * per;
      const pos = new Float32Array(n * 3);
      const origin = new Float32Array(n * 4);
      const normal = new Float32Array(n * 2);
      const r = new Float32Array(n * 3);
      o.sparks.forEach((s, i) => {
        for (let k = 0; k < per; k++) {
          const j = i * per + k;
          pos.set([s.x, s.y, s.z], j * 3);
          origin.set([s.x, s.y, s.z, sparkOffset(i)], j * 4);
          normal.set([s.nx, s.nz], j * 2);
          r.set([rand(), rand(), rand()], j * 3);
        }
      });
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setAttribute('aOrigin', new BufferAttribute(origin, 4));
      g.setAttribute('aNormal', new BufferAttribute(normal, 2));
      g.setAttribute('aRand', new BufferAttribute(r, 3));
      this.sparks = new ShaderMaterial({
        name: 'sparks',
        uniforms: { uTime: { value: 0 }, uScale: { value: 30 }, uEnabled: { value: 1 } },
        vertexShader: SPARK_VERTEX,
        fragmentShader: SPARK_FRAGMENT,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      this.materials.push(this.sparks);
      const points = new Points(g, this.sparks);
      points.name = 'sparks';
      points.frustumCulled = false;
      points.renderOrder = 5;
      this.root.add(points);
    }
    if (o.fans.length) {
      const blade = new MeshStandardMaterial({ name: 'fanBlade', color: '#2b2e30', roughness: 0.55, metalness: 0.7 });
      this.materials.push(blade);
      for (const f of o.fans) {
        const parts: BufferGeometry[] = [];
        for (let k = 0; k < 5; k++) {
          const b = new RoundedBoxGeometry(f.r * 0.92, 0.012, 0.13, 1, 0.005);
          b.translate(f.r * 0.48, 0, 0);
          b.rotateX(0.32);
          b.rotateY((k / 5) * Math.PI * 2);
          parts.push(b);
        }
        const hub = new RoundedBoxGeometry(0.12, 0.05, 0.12, 2, 0.02);
        parts.push(hub);
        const g = mergeGeometries(parts)!;
        for (const p of parts) p.dispose();
        const mesh = new Mesh(g, blade);
        mesh.position.set(f.x, f.y, f.z);
        mesh.name = 'fan';
        this.fans.push(mesh);
        this.root.add(mesh);
      }
    }
    if (o.tubes.length) {
      this.tubeMaterial = new MeshStandardMaterial({ name: 'tubeFlicker', color: '#d9e4e6', emissive: '#d8f1ff', emissiveIntensity: 0, roughness: 0.3 });
      this.materials.push(this.tubeMaterial);
      for (const t of o.tubes) {
        const g = new RoundedBoxGeometry(t.alongX ? t.length : 0.045, 0.045, t.alongX ? 0.045 : t.length, 2, 0.02);
        const mesh = new Mesh(g, this.tubeMaterial);
        mesh.position.set(t.x, t.y, t.z);
        mesh.name = 'tubeFlicker';
        this.root.add(mesh);
      }
    }
  }

  /** Point sprite scale for the viewport (see MissionWorld.setViewport). */
  setViewport(pxPerUnit: number): void {
    if (this.steam) this.steam.uniforms.uScale.value = pxPerUnit * 0.9;
    if (this.sparks) this.sparks.uniforms.uScale.value = pxPerUnit * 0.055;
  }

  update(time: number, reduceMotion: boolean): void {
    if (reduceMotion) {
      if (this.sparks) this.sparks.uniforms.uEnabled.value = 0;
      if (this.tubeMaterial) this.tubeMaterial.emissiveIntensity = 0.6;
      return;
    }
    if (this.steam) this.steam.uniforms.uTime.value = time;
    if (this.sparks) {
      this.sparks.uniforms.uTime.value = time;
      this.sparks.uniforms.uEnabled.value = 1;
    }
    for (let i = 0; i < this.fans.length; i++) this.fans[i].rotation.y = time * (5.5 + i * 0.7);
    if (this.tubeMaterial) this.tubeMaterial.emissiveIntensity = flickerLevel(time);
  }

  /** Geometry and materials are freed by the world's traversal; this frees the rest. */
  dispose(): void {
    for (const m of this.materials) m.dispose();
  }
}

/**
 * A failing fluorescent tube: mostly dim, with bursts of rapid strikes and
 * the odd steady stretch. Deterministic in time, 0…~1.6.
 */
export function flickerLevel(time: number): number {
  const cycle = time % 9.7;
  const h = (x: number) => {
    const s = Math.sin(x * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  if (cycle < 2.2) {
    // Strike attempts: on/off at ~12 Hz, random per slot.
    const slot = Math.floor(time * 12);
    return h(slot) > 0.45 ? 1.4 + h(slot + 0.5) * 0.2 : 0.05;
  }
  if (cycle < 5.5) return 1.2 + Math.sin(time * 100) * 0.03; // lit, with mains hum
  return 0.05 + h(Math.floor(time * 3)) * 0.05; // nearly dark, glowing ends
}
