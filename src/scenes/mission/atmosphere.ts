import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type ColorRepresentation,
} from 'three';

/**
 * Procedural night atmosphere for missions (Phase M5 graphics pass): a sky
 * dome with a moon, sparse stars, thin moonlit cloud and a faint glow of
 * distant lights on the horizon, plus soft light beams under lamp heads.
 * Everything is generated in shaders: no texture files, a few ALU per pixel.
 */

export interface SkyOptions {
  zenith: ColorRepresentation;
  horizon: ColorRepresentation;
  /** Colour below the horizon; match the scene fog so far geometry blends in. */
  ground: ColorRepresentation;
  /** Low glow of distant lights along the horizon (kept faint). */
  glow: ColorRepresentation;
  moonColor: ColorRepresentation;
  /** Direction toward the moon (same as the moonlight, so shadows agree). */
  moonDirection: Vector3;
  radius: number;
}

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vDir = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
  gl_Position.z = gl_Position.w; // always at the far plane
}`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uGlow;
uniform vec3 uMoonColor;
uniform vec3 uMoonDir;
uniform float uTime;
varying vec3 vDir;

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float hash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.5));
  // Faint glow of distant lights, hugging the horizon.
  col += uGlow * exp(-max(h, 0.0) * 18.0);

  // Sparse stars (cells on the view sphere), hidden near the horizon haze.
  vec3 sp = d * 150.0;
  vec3 cell = floor(sp);
  float r = hash3(cell);
  vec3 f = fract(sp) - 0.5;
  float star = step(0.9965, r) * smoothstep(0.28, 0.0, length(f)) * smoothstep(0.06, 0.4, h);
  col += vec3(0.8, 0.84, 0.95) * star * (0.35 + 0.65 * hash3(cell + 7.3));

  // Moon disc with a soft halo.
  float md = dot(d, uMoonDir);
  float disc = smoothstep(0.99962, 0.99978, md);
  vec3 moon = uMoonColor * (0.92 + 0.08 * noise(d.xy * 900.0));
  col = mix(col, moon, disc);
  col += uMoonColor * (pow(max(md, 0.0), 900.0) * 0.35 + pow(max(md, 0.0), 24.0) * 0.06);

  // Thin cloud layer projected on a plane overhead, lit at the moon side.
  vec2 cp = d.xz / max(h, 0.06) * 0.55 + vec2(uTime * 0.004, uTime * 0.0015);
  float c = smoothstep(0.52, 0.86, fbm(cp)) * smoothstep(0.03, 0.22, h);
  vec3 cloudCol = mix(uHorizon * 0.9, uMoonColor * 0.55, pow(max(md, 0.0), 6.0) * 0.8 + 0.08);
  col = mix(col, cloudCol, c * 0.65);

  // Below the horizon the sky becomes the fog colour.
  col = mix(col, uGround, smoothstep(0.0, -0.06, h));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSky(o: SkyOptions): { mesh: Mesh; material: ShaderMaterial } {
  const material = new ShaderMaterial({
    name: 'sky',
    uniforms: {
      uZenith: { value: new Color(o.zenith) },
      uHorizon: { value: new Color(o.horizon) },
      uGround: { value: new Color(o.ground) },
      uGlow: { value: new Color(o.glow) },
      uMoonColor: { value: new Color(o.moonColor) },
      uMoonDir: { value: o.moonDirection.clone().normalize() },
      uTime: { value: 0 },
    },
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new Mesh(new SphereGeometry(o.radius, 32, 16), material);
  mesh.name = 'Sky';
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return { mesh, material };
}

const BEAM_VERTEX = /* glsl */ `
varying float vH;
varying vec3 vN;
varying vec3 vView;
void main() {
  vH = uv.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const BEAM_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uFogDensity;
varying float vH;
varying vec3 vN;
varying vec3 vView;
void main() {
  float dist = length(vView);
  // Brightest where the beam is seen face-on (its core), fading at the silhouette.
  float facing = abs(dot(normalize(vN), vView / dist));
  float a = pow(facing, 2.0) * pow(vH, 1.6) * uOpacity;
  // Same exponential-squared falloff as the scene fog, fading to nothing.
  float fog = exp(-pow(uFogDensity * dist, 2.0));
  // Very close beams fade out so the camera never sits in a bright wall.
  a *= fog * smoothstep(1.5, 7.0, dist);
  gl_FragColor = vec4(uColor * a, 1.0);
  #include <colorspace_fragment>
}`;

/** Additive cone of light under a lamp head (purely visual; light gameplay is in the simulation). */
export function createBeamMaterial(color: ColorRepresentation, opacity: number, fogDensity: number): ShaderMaterial {
  return new ShaderMaterial({
    name: 'lampBeam',
    uniforms: { uColor: { value: new Color(color) }, uOpacity: { value: opacity }, uFogDensity: { value: fogDensity } },
    vertexShader: BEAM_VERTEX,
    fragmentShader: BEAM_FRAGMENT,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
    toneMapped: false,
  });
}

/** Open cone from a lamp head (top radius) down to the ground (bottom radius), origin at its top. */
export function createBeamGeometry(height: number, topRadius = 0.14, bottomRadius = 2.3): CylinderGeometry {
  const g = new CylinderGeometry(topRadius, bottomRadius, height, 24, 1, true);
  g.translate(0, -height / 2, 0);
  return g;
}

const DUST_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uScale;
attribute vec4 aCenter; // lamp head xyz, w = beam height
attribute float aPhase;
varying float vAlpha;
void main() {
  float p = aPhase * 6.2831;
  // Slow Brownian-looking drift (sums of incommensurate sines), mostly sideways.
  vec3 drift = vec3(
    sin( uTime * 0.11 + p ) + 0.5 * sin( uTime * 0.29 + p * 2.3 ),
    0.6 * sin( uTime * 0.07 + p * 1.7 ),
    cos( uTime * 0.13 + p * 0.7 ) + 0.5 * sin( uTime * 0.23 + p * 3.1 )
  ) * 0.18;
  vec3 world = position + drift;
  // Lit only inside the lamp's cone: fade with distance from its axis.
  float below = clamp( ( aCenter.y - world.y ) / aCenter.w, 0.0, 1.0 );
  float coneR = mix( 0.14, 2.3, below );
  float off = length( world.xz - aCenter.xz ) / coneR;
  vAlpha = ( 1.0 - smoothstep( 0.5, 1.0, off ) ) * smoothstep( 0.0, 0.15, below ) * ( 0.55 + 0.45 * sin( p * 7.0 + uTime * 0.5 ) );
  vec4 mv = viewMatrix * vec4( world, 1.0 );
  float dist = -mv.z;
  vAlpha *= smoothstep( 0.6, 1.6, dist ) * ( 1.0 - smoothstep( 14.0, 24.0, dist ) );
  gl_PointSize = clamp( uScale / max( dist, 0.1 ), 1.2, 6.0 );
  gl_Position = projectionMatrix * mv;
}`;

const DUST_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = 1.0 - smoothstep( 0.15, 0.5, length( c ) );
  gl_FragColor = vec4( uColor * d * vAlpha, 1.0 );
  #include <colorspace_fragment>
}`;

/**
 * Dust motes drifting in the lamp beams (one draw call for the level).
 * Positions are deterministic per seed; motion is in the vertex shader.
 */
export function createDustMotes(lamps: readonly { x: number; y: number; z: number }[], perLamp = 45, seed = 3): { points: Points; material: ShaderMaterial } {
  let s = seed >>> 0 || 1;
  const rand = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const n = lamps.length * perLamp;
  const pos = new Float32Array(n * 3);
  const center = new Float32Array(n * 4);
  const phase = new Float32Array(n);
  let k = 0;
  for (const l of lamps) {
    for (let i = 0; i < perLamp; i++, k++) {
      const below = 0.12 + rand() * 0.85;
      const r = (0.14 + (2.3 - 0.14) * below) * Math.sqrt(rand()) * 0.85;
      const a = rand() * Math.PI * 2;
      pos.set([l.x + Math.cos(a) * r, l.y - below * l.y, l.z + Math.sin(a) * r], k * 3);
      center.set([l.x, l.y, l.z, l.y], k * 4);
      phase[k] = rand();
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aCenter', new BufferAttribute(center, 4));
  g.setAttribute('aPhase', new BufferAttribute(phase, 1));
  const material = new ShaderMaterial({
    name: 'dustMotes',
    uniforms: { uTime: { value: 0 }, uScale: { value: 30 }, uColor: { value: new Color('#ffcf9a').multiplyScalar(0.4) } },
    vertexShader: DUST_VERTEX,
    fragmentShader: DUST_FRAGMENT,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const points = new Points(g, material);
  points.name = 'DustMotes';
  points.frustumCulled = false;
  points.renderOrder = 4;
  return { points, material };
}
