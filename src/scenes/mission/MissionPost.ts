import { HalfFloatType, Vector2, WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/**
 * Mission post-processing for MEDIUM/HIGH quality (realism pass). LOW renders
 * straight to the screen as before. The chain stays in linear HDR until the
 * last pass:
 *   world → viewmodel (depth cleared) → restrained bloom (only light sources
 *   and the brightest highlights exceed the threshold) → grade (cool shadows,
 *   warm highlights, fine film grain) → OutputPass (tone mapping + sRGB).
 * Render targets follow the drawing buffer size; everything here is GPU-only
 * and is rebuilt after a context loss by the owner.
 */

const GRADE_SHADER = {
  name: 'MissionGrade',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.05 },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uGrain;
varying vec2 vUv;
float hash( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
void main() {
  vec4 c = texture2D( tDiffuse, vUv );
  float l = dot( c.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  // Split toning: moonlit shadows lean cool, lamp-lit highlights warm.
  vec3 tint = mix( vec3( 0.93, 0.99, 1.07 ), vec3( 1.04, 1.0, 0.95 ), smoothstep( 0.02, 0.5, l ) );
  c.rgb *= tint;
  // Film grain, relative to brightness so blacks stay clean.
  float n = hash( gl_FragCoord.xy + fract( uTime * 7.31 ) * 311.0 ) - 0.5;
  c.rgb *= 1.0 + n * uGrain;
  gl_FragColor = c;
}`,
};

/** Renders the viewmodel over the world: depth cleared, colour kept. */
class OverlayPass extends Pass {
  constructor(
    private readonly scene: Scene,
    private readonly camera: Camera,
  ) {
    super();
    this.needsSwap = false;
  }

  override render(renderer: WebGLRenderer, _writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
  }
}

export interface MissionPostOptions {
  /** MSAA samples on the HDR buffer (0 = off). */
  samples: number;
  bloomStrength: number;
}

export class MissionPost {
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;
  private readonly output: OutputPass;
  private readonly size = new Vector2();
  private readonly drawing = new Vector2();

  constructor(renderer: WebGLRenderer, world: Scene, overlay: Scene, camera: Camera, options: MissionPostOptions) {
    renderer.getDrawingBufferSize(this.drawing);
    this.size.copy(this.drawing);
    const target = new WebGLRenderTarget(this.size.x, this.size.y, { type: HalfFloatType, samples: options.samples });
    target.texture.name = 'MissionPost.hdr';
    this.composer = new EffectComposer(renderer, target);
    // Sizes below are drawing-buffer pixels already.
    this.composer.setPixelRatio(1);
    this.composer.addPass(new RenderPass(world, camera));
    this.composer.addPass(new OverlayPass(overlay, camera));
    // Threshold in linear HDR: lamp heads, lit windows, the moon; not lit walls.
    this.bloom = new UnrealBloomPass(new Vector2(this.size.x, this.size.y), options.bloomStrength, 0.55, 0.9);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GRADE_SHADER);
    this.composer.addPass(this.grade);
    this.output = new OutputPass();
    this.composer.addPass(this.output);
  }

  set grainTime(t: number) {
    this.grade.uniforms.uTime.value = t;
  }

  render(renderer: WebGLRenderer): void {
    renderer.getDrawingBufferSize(this.drawing);
    if (!this.drawing.equals(this.size)) {
      this.size.copy(this.drawing);
      this.composer.setSize(this.size.x, this.size.y);
    }
    this.composer.render();
  }

  dispose(): void {
    this.bloom.dispose();
    this.grade.dispose();
    this.output.dispose();
    this.composer.dispose();
  }
}
