import {
  ACESFilmicToneMapping,
  HalfFloatType,
  PCFShadowMap,
  PCFSoftShadowMap,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { PRESETS, type QualityPreset } from '../rendering/Quality';
import { clamp } from '../utils/math';

/** Radial "speed" blur + vignette. Strength 0 = pass-through. */
const SpeedShader = {
  name: 'SpeedShader',
  uniforms: {
    tDiffuse: { value: null },
    strength: { value: 0 },
    center: { value: new Vector2(0.5, 0.45) },
    tint: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float strength;
    uniform vec2 center;
    uniform float tint;
    varying vec2 vUv;
    void main() {
      vec2 dir = vUv - center;
      float d = length(dir);
      float amt = strength * smoothstep(0.12, 0.75, d);
      vec4 acc = vec4(0.0);
      for (int i = 0; i < 8; i++) {
        float t = float(i) / 7.0;
        acc += texture2D(tDiffuse, vUv - dir * amt * t * 0.12);
      }
      vec4 col = acc / 8.0;
      col.rgb += vec3(0.25, 0.55, 1.0) * tint * smoothstep(0.35, 0.9, d) * 0.35;
      float vig = smoothstep(0.95, 0.35, d * (1.0 + strength * 0.6));
      col.rgb *= mix(1.0, vig, 0.35 + strength * 0.3);
      gl_FragColor = col;
    }
  `,
};

export interface Viewport {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The single WebGL renderer of the game. Scenes/cameras change, the renderer doesn't. */
export class GameRenderer {
  readonly renderer: WebGLRenderer;
  preset: QualityPreset = PRESETS.medium;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private speed: ShaderPass | null = null;
  private pixelRatio = 1;
  private frameAvg = 16.7;
  private lastResize = 0;
  motionBlur = true;
  dynamicResolution = true;
  width = 1;
  height = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.setClearColor(0x0d0a1a, 1);
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  }

  setQuality(p: QualityPreset): void {
    this.preset = p;
    this.renderer.shadowMap.enabled = p.shadows;
    this.renderer.shadowMap.type = p.level === 'high' ? PCFSoftShadowMap : PCFShadowMap;
    this.pixelRatio = Math.min(p.maxPixelRatio, window.devicePixelRatio || 1);
    this.buildComposer();
    this.resize(true);
  }

  private buildComposer(): void {
    this.composer?.dispose();
    this.composer = null;
    this.bloom = null;
    this.speed = null;
    const p = this.preset;
    if (!p.bloom && !p.speedFx) return;
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: p.antialias ? 4 : 0 });
    const composer = new EffectComposer(this.renderer, target);
    this.renderPass = new RenderPass(new Scene(), new PerspectiveCamera());
    composer.addPass(this.renderPass);
    if (p.bloom) {
      // high threshold → only emissive/hot things bloom (neon, sparks, lava, boosts)
      this.bloom = new UnrealBloomPass(new Vector2(256, 256), 0.55, 0.45, 0.92);
      composer.addPass(this.bloom);
    }
    if (p.speedFx) {
      this.speed = new ShaderPass(SpeedShader);
      composer.addPass(this.speed);
    }
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  resize(force = false): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    if (!force && w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.pixelRatio);
    this.composer?.setSize(w, h);
    this.bloom?.resolution.set(w * 0.5, h * 0.5);
  }

  /** Feed frame time; slowly adapts the pixel ratio to keep frames smooth. */
  trackFrame(ms: number, now: number): void {
    this.frameAvg = this.frameAvg * 0.95 + Math.min(ms, 100) * 0.05;
    if (!this.dynamicResolution || now - this.lastResize < 1500) return;
    const p = this.preset;
    const max = Math.min(p.maxPixelRatio, window.devicePixelRatio || 1);
    let next = this.pixelRatio;
    if (this.frameAvg > 21) next = this.pixelRatio - 0.1;
    else if (this.frameAvg < 14.5) next = this.pixelRatio + 0.05;
    next = clamp(next, p.minPixelRatio, max);
    if (Math.abs(next - this.pixelRatio) > 0.01) {
      this.pixelRatio = next;
      this.lastResize = now;
      this.resize(true);
    }
  }

  get currentPixelRatio(): number {
    return this.pixelRatio;
  }

  get averageFrameMs(): number {
    return this.frameAvg;
  }

  setSpeedEffect(strength: number, tint: number): void {
    if (!this.speed) return;
    this.speed.uniforms.strength!.value = this.motionBlur ? strength : strength * 0.25;
    this.speed.uniforms.tint!.value = tint;
  }

  /** Full-screen render (post-processing when available). */
  render(scene: Scene, camera: PerspectiveCamera): void {
    camera.aspect = this.width / this.height;
    camera.updateProjectionMatrix();
    if (this.composer && this.renderPass) {
      this.renderPass.scene = scene;
      this.renderPass.camera = camera;
      this.composer.render();
    } else {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
    }
  }

  /** Split-screen render: direct, one viewport per camera (no post FX). */
  renderViewports(scene: Scene, cams: { camera: PerspectiveCamera; vp: Viewport }[]): void {
    const r = this.renderer;
    r.setRenderTarget(null);
    r.setScissorTest(true);
    for (const { camera, vp } of cams) {
      const x = vp.x * this.width;
      const y = vp.y * this.height;
      const w = vp.w * this.width;
      const h = vp.h * this.height;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      r.setViewport(x, y, w, h);
      r.setScissor(x, y, w, h);
      r.render(scene, camera);
    }
    r.setScissorTest(false);
    r.setViewport(0, 0, this.width, this.height);
  }

  dispose(): void {
    this.composer?.dispose();
    this.renderer.dispose();
  }
}
