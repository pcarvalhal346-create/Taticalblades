import {
  ACESFilmicToneMapping, HalfFloatType, PCFShadowMap, Vector2, WebGLRenderer, WebGLRenderTarget, type Camera, type Scene,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Quality } from '../config/quality';
import { clamp } from '../core/math';

const SPEED_SHADER = {
  uniforms: { tDiffuse: { value: null }, uBlur: { value: 0 }, uTint: { value: 0 }, uCenter: { value: new Vector2(0.5, 0.52) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: /* glsl */ `
    varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uBlur, uTint; uniform vec2 uCenter;
    void main(){
      vec2 d = vUv - uCenter; float r = length(d);
      float k = uBlur * smoothstep(0.16, 0.75, r);
      vec3 c = vec3(0.0);
      for (int i=0;i<8;i++) c += texture2D(tDiffuse, vUv - d*k*(float(i)/8.0)*0.16).rgb;
      c /= 8.0;
      float ab = k*0.010;
      c.r = mix(c.r, texture2D(tDiffuse, vUv - d*ab*2.0).r, 0.4*step(0.001,k));
      c.b = mix(c.b, texture2D(tDiffuse, vUv + d*ab*2.0).b, 0.4*step(0.001,k));
      c *= 1.0 - smoothstep(0.42, 0.98, r)*0.34;
      c = mix(c, c*vec3(0.86,1.02,1.16), uTint*smoothstep(0.2,0.8,r));
      gl_FragColor = vec4(c, 1.0);
    }`,
};

/** WebGL + pós-processamento, com resolução dinâmica guiada pelo tempo real entre frames. */
export class Renderer {
  readonly gl: WebGLRenderer;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private speed: ShaderPass | null = null;
  private scale = 1;
  private avg = 16;
  private cooldown = 2;
  dynamicResolution = true;
  width = 1; height = 1;

  constructor(private readonly host: HTMLElement, readonly quality: Quality) {
    this.gl = new WebGLRenderer({ antialias: quality.antialias && !quality.post, powerPreference: 'high-performance', stencil: false });
    this.gl.toneMapping = ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.02;
    this.gl.shadowMap.enabled = quality.shadows > 0;
    this.gl.shadowMap.type = PCFShadowMap;
    this.gl.info.autoReset = false;
    host.prepend(this.gl.domElement);
    if (quality.post) {
      const rt = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.gl, rt);
      this.composer.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.34, 0.5, 1.05));
      this.speed = new ShaderPass(SPEED_SHADER);
      this.composer.addPass(this.speed);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
  }

  resize(): void {
    this.width = Math.max(1, this.host.clientWidth);
    this.height = Math.max(1, this.host.clientHeight);
    const pr = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio) * this.scale;
    this.gl.setPixelRatio(pr);
    this.gl.setSize(this.width, this.height);
    this.composer?.setPixelRatio(pr);
    this.composer?.setSize(this.width, this.height);
  }

  setSpeedEffect(blur: number, tint: number): void {
    if (!this.speed) return;
    this.speed.uniforms.uBlur!.value = blur;
    this.speed.uniforms.uTint!.value = tint;
  }

  render(scene: Scene, camera: Camera, frameMs: number): void {
    this.gl.info.reset();
    if (this.composer) {
      if (!this.renderPass) { this.renderPass = new RenderPass(scene, camera); this.composer.insertPass(this.renderPass, 0); }
      this.renderPass.scene = scene; this.renderPass.camera = camera;
      this.composer.render();
    } else this.gl.render(scene, camera);
    this.adapt(frameMs);
  }

  /** Baixa a resolução interna quando os frames passam de ~20 ms e recupera-a devagar. */
  private adapt(ms: number): void {
    if (!this.dynamicResolution || ms > 250) return;
    this.avg += (ms - this.avg) * 0.05;
    this.cooldown -= ms / 1000;
    if (this.cooldown > 0) return;
    const next = this.avg > 20.5 ? this.scale - 0.12 : this.avg < 17.4 && this.scale < 1 ? this.scale + 0.05 : this.scale;
    const c = clamp(next, 0.55, 1);
    if (Math.abs(c - this.scale) > 0.01) { this.scale = c; this.resize(); this.cooldown = c < 0.8 ? 3.5 : 1.5; }
  }

  dispose(): void { this.composer?.dispose(); this.gl.dispose(); this.gl.domElement.remove(); }
}
