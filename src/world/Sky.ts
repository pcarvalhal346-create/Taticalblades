import {
  BackSide, Color, IcosahedronGeometry, Mesh, PMREMGenerator, Scene, ShaderMaterial, Vector3, type Texture, type WebGLRenderer,
} from 'three';

export const SUN_DIR = new Vector3(-0.8, 0.36, 0.28).normalize();
export const SKY = { zenith: 0x1c62c4, mid: 0x5fb2e6, horizon: 0xffd6a1, sun: 0xffe2ae, haze: 0xe9c7a6 };

const FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uZenith, uMid, uHorizon, uSunCol, uSun;
uniform float uTime;
float h(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=n(p)*a; p=p*2.1+7.; a*=.5; } return s; }
void main(){
  vec3 d = normalize(vDir);
  float y = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.22, y));
  c = mix(c, uZenith, smoothstep(0.16, 0.75, y));
  float s = max(dot(d, uSun), 0.0);
  c += uSunCol * (pow(s, 7.0)*0.24 + pow(s, 60.0)*0.45);
  // Nuvens estilizadas em faixas, com aresta iluminada pelo sol.
  if (d.y > 0.02) {
    vec2 p = d.xz / (d.y + 0.16);
    float f = fbm(p*vec2(1.1,2.3) + vec2(uTime*0.004, 0.0));
    float m = smoothstep(0.52, 0.7, f) * smoothstep(0.02, 0.16, d.y);
    float lit = smoothstep(0.52, 0.8, fbm(p*vec2(1.1,2.3) + uSun.xz*0.12 + vec2(uTime*0.004,0.0)));
    vec3 cc = mix(vec3(1.05,0.96,0.88), vec3(0.72,0.62,0.68), lit);
    c = mix(c, cc + uSunCol*pow(s,5.0)*0.35, m*0.85);
  }
  c += uSunCol * smoothstep(0.9991, 0.9995, s) * 9.0;
  if (d.y < 0.0) c = mix(c, vec3(0.45,0.42,0.38), smoothstep(0.0,-0.25,d.y));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Sky {
  readonly mesh: Mesh<IcosahedronGeometry, ShaderMaterial>;

  constructor() {
    const u = (c: number): { value: Color } => ({ value: new Color(c) });
    this.mesh = new Mesh(
      new IcosahedronGeometry(1, 5),
      new ShaderMaterial({
        side: BackSide, depthWrite: false, depthTest: false, fog: false,
        uniforms: { uZenith: u(SKY.zenith), uMid: u(SKY.mid), uHorizon: u(SKY.horizon), uSunCol: u(SKY.sun), uSun: { value: SUN_DIR }, uTime: { value: 0 } },
        vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
        fragmentShader: FRAG,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  /** Mapa de ambiente para reflexos metálicos, gerado a partir do próprio céu. */
  environment(renderer: WebGLRenderer): Texture {
    const pm = new PMREMGenerator(renderer);
    const sc = new Scene();
    const m = new Mesh(this.mesh.geometry, this.mesh.material);
    m.frustumCulled = false;
    sc.add(m);
    const rt = pm.fromScene(sc, 0.01, 0.1, 10);
    pm.dispose();
    return rt.texture;
  }
}
