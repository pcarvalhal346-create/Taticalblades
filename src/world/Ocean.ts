import { Color, Mesh, PlaneGeometry, ShaderMaterial, Vector4, type Texture } from 'three';
import { SKY, SUN_DIR } from './Sky';

const FRAG = /* glsl */ `
varying vec3 vW;
uniform sampler2D uDepth; uniform vec4 uBounds; uniform float uTime;
uniform vec3 uSun, uSunCol, uFog, uSkyHi, uSkyLo; uniform vec2 uFogRange;
float h(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
  vec2 p = vW.xz;
  vec2 g = vec2(0.0);
  float t = uTime;
  float far = exp(-dist*0.0011);
  g += vec2(0.8,0.6)*cos(dot(p,vec2(0.8,0.6))*0.16 + t*1.1)*0.05*far;
  g += vec2(-0.5,0.86)*cos(dot(p,vec2(-0.5,0.86))*0.31 + t*1.5)*0.045*far;
  float k = exp(-dist*0.0035);
  vec2 q = p*0.45 + vec2(t*0.5, t*0.32);
  float e = 0.4;
  float n0 = n(q);
  g += vec2(n(q+vec2(e,0.))-n0, n(q+vec2(0.,e))-n0) * 0.55 * k;
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec2 uv = (p - uBounds.xy) / uBounds.zw;
  vec2 ed = smoothstep(vec2(0.0),vec2(0.09),uv)*smoothstep(vec2(0.0),vec2(0.09),1.0-uv);
  float inside = ed.x*ed.y;
  float depth = mix(0.0, texture2D(uDepth, clamp(uv,0.0,1.0)).r, inside);
  vec3 deep = vec3(0.004,0.075,0.16), teal = vec3(0.0,0.26,0.32), shallow = vec3(0.10,0.60,0.56);
  vec3 c = mix(deep, teal, smoothstep(0.0,0.3,depth));
  c = mix(c, shallow, smoothstep(0.25,0.85,depth));
  float fr = pow(1.0 - max(dot(N,V),0.0), 4.0);
  vec3 R = reflect(-V, N);
  c = mix(c, mix(uSkyLo, uSkyHi, clamp(R.y*2.0,0.0,1.0)), fr*0.6);
  float sp = pow(max(dot(R, uSun),0.0), 140.0);
  c += uSunCol * (sp*3.0 + pow(max(dot(R,uSun),0.0), 14.0)*0.18);
  // Espuma: anéis animados junto à costa e cristas dispersas.
  float shore = smoothstep(0.7,0.9,depth);
  float ring = sin(depth*46.0 - t*1.5 + n(p*0.12)*5.0);
  float foam = shore*smoothstep(0.35,0.9,ring + (n(p*0.7)-0.5)*1.4);
  foam += smoothstep(0.8,0.95,n(p*vec2(0.05,0.16)+t*0.12))*0.22*k;
  c = mix(c, vec3(1.0,0.97,0.92), clamp(foam,0.0,1.0)*0.85);
  float f = smoothstep(uFogRange.x, uFogRange.y, dist);
  c = mix(c, uFog, f);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Ocean {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;

  constructor(depth: Texture, bounds: [number, number, number, number], fogNear: number, fogFar: number) {
    this.mesh = new Mesh(
      new PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
      new ShaderMaterial({
        fragmentShader: FRAG,
        vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
        uniforms: {
          uDepth: { value: depth }, uBounds: { value: new Vector4(...bounds) }, uTime: { value: 0 },
          uSun: { value: SUN_DIR }, uSunCol: { value: new Color(SKY.sun) }, uFog: { value: new Color(SKY.haze) },
          uSkyHi: { value: new Color(SKY.mid) }, uSkyLo: { value: new Color(SKY.horizon) }, uFogRange: { value: [fogNear, fogFar] },
        },
      }),
    );
    this.mesh.position.set(200, 0, 0);
    this.mesh.frustumCulled = false;
  }
}
