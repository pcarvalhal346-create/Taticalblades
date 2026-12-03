import {
  BackSide,
  CanvasTexture,
  Color,
  Group,
  Mesh,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { ThemeVisual } from './themes';
import { createRng } from '../utils/math';

/** Gradient sky dome with sun disc, optional stars and painted clouds. */
export class Sky {
  readonly group = new Group();
  private readonly dome: Mesh;
  private readonly material: ShaderMaterial;

  constructor(theme: ThemeVisual, radius = 1400) {
    const sun = new Vector3(...theme.sunDir).normalize();
    this.material = new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new Color(theme.skyTop) },
        horizon: { value: new Color(theme.skyHorizon) },
        bottom: { value: new Color(theme.skyBottom) },
        sunDir: { value: sun },
        sunColor: { value: new Color(theme.sunColor) },
        stars: { value: theme.stars ? 1 : 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom;
        uniform vec3 sunDir; uniform vec3 sunColor; uniform float stars;
        varying vec3 vDir;
        float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = h > 0.0 ? mix(horizon, top, pow(smoothstep(0.0, 0.65, h), 0.8)) : mix(horizon, bottom, smoothstep(0.0, -0.25, h));
          float sd = max(dot(d, normalize(sunDir)), 0.0);
          col += sunColor * (pow(sd, 900.0) * 6.0 + pow(sd, 18.0) * 0.25);
          if (stars > 0.5 && h > 0.05) {
            vec3 g = floor(d * 220.0);
            float s = step(0.9965, hash(g));
            col += vec3(s) * smoothstep(0.05, 0.4, h) * (0.6 + 0.4 * hash(g + 3.1));
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.dome = new Mesh(new SphereGeometry(radius, 32, 16), this.material);
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    this.group.add(this.dome);
    if (theme.clouds > 0) this.addClouds(theme, radius);
  }

  private addClouds(theme: ThemeVisual, radius: number): void {
    const tex = cloudTexture();
    const rand = createRng(theme.id.length * 977);
    const tint = new Color(theme.skyHorizon).lerp(new Color('#ffffff'), 0.7);
    for (let i = 0; i < theme.clouds; i++) {
      const m = new SpriteMaterial({ map: tex, color: tint, transparent: true, depthWrite: false, fog: false, opacity: 0.85 });
      const s = new Sprite(m);
      const a = rand() * Math.PI * 2;
      const r = radius * (0.55 + rand() * 0.3);
      s.position.set(Math.cos(a) * r, 90 + rand() * 160, Math.sin(a) * r);
      const w = 220 + rand() * 260;
      s.scale.set(w, w * 0.42, 1);
      s.renderOrder = -9;
      this.group.add(s);
    }
  }

  /** Keep the dome centred on the camera. */
  follow(pos: Vector3): void {
    this.group.position.set(pos.x, 0, pos.z);
  }

  /** Pre-filtered environment for PBR reflections, generated from the sky itself. */
  createEnvironment(renderer: WebGLRenderer): Texture {
    const pm = new PMREMGenerator(renderer);
    const scene = new Scene();
    const dome = new Mesh(new SphereGeometry(50, 32, 16), this.material);
    scene.add(dome);
    const rt = pm.fromScene(scene, 0.04);
    dome.geometry.dispose();
    pm.dispose();
    return rt.texture;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as Mesh;
      m.geometry?.dispose();
      const mat = m.material as { dispose?: () => void; map?: Texture } | undefined;
      mat?.map?.dispose();
      mat?.dispose?.();
    });
  }
}

let cloudTex: CanvasTexture | null = null;
function cloudTexture(): CanvasTexture {
  if (cloudTex) return cloudTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  const rand = createRng(42);
  for (let i = 0; i < 16; i++) {
    const x = 40 + rand() * 176;
    const y = 50 + rand() * 40;
    const r = 22 + rand() * 30;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.6)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  cloudTex = new CanvasTexture(c);
  cloudTex.colorSpace = SRGBColorSpace;
  return cloudTex;
}
