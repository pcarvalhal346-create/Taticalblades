import {
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  WebGLRenderTarget,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { HorizontalBlurShader } from 'three/addons/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/addons/shaders/VerticalBlurShader.js';

/** Objects that should cast contact shadows must enable this layer. */
export const CONTACT_SHADOW_LAYER = 1;

/**
 * Soft contact shadow baked from a depth render taken below the object and
 * blurred twice. It is only re-rendered when the object or its pose changes
 * (`update()`), never per frame — orbiting the camera costs nothing.
 */
export class ContactShadows {
  readonly group = new Group();
  private readonly plane: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly blurPlane: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly camera: OrthographicCamera;
  private readonly depthMaterial: MeshDepthMaterial;
  private readonly hBlur = new ShaderMaterial(HorizontalBlurShader);
  private readonly vBlur = new ShaderMaterial(VerticalBlurShader);
  private readonly darkness = { value: 1.4 };
  private target: WebGLRenderTarget;
  private targetBlur: WebGLRenderTarget;
  private blurAmount = 3.2;

  constructor(resolution = 512) {
    this.group.name = 'ContactShadows';
    this.target = this.createTarget(resolution);
    this.targetBlur = this.createTarget(resolution);

    const geometry = new PlaneGeometry(1, 1).rotateX(Math.PI / 2);
    this.plane = new Mesh(
      geometry,
      new MeshBasicMaterial({ map: this.target.texture, transparent: true, depthWrite: false, opacity: 0.7 }),
    );
    this.plane.renderOrder = 1;
    this.plane.scale.y = -1; // render target is vertically flipped
    this.group.add(this.plane);

    this.blurPlane = new Mesh(geometry, this.hBlur);
    this.blurPlane.visible = false;
    this.blurPlane.layers.set(CONTACT_SHADOW_LAYER); // only the shadow camera sees it
    this.group.add(this.blurPlane);

    this.camera = new OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 1);
    this.camera.rotation.x = Math.PI / 2; // look up at the object
    this.camera.layers.set(CONTACT_SHADOW_LAYER);
    this.group.add(this.camera);

    this.depthMaterial = new MeshDepthMaterial();
    this.depthMaterial.depthTest = false;
    this.depthMaterial.depthWrite = false;
    this.depthMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.darkness = this.darkness;
      shader.fragmentShader = `uniform float darkness;\n${shader.fragmentShader.replace(
        'gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );',
        'gl_FragColor = vec4( vec3( 0.0 ), ( 1.0 - fragCoordZ ) * darkness );',
      )}`;
    };
    this.hBlur.depthTest = false;
    this.vBlur.depthTest = false;
  }

  setResolution(resolution: number): void {
    if (this.target.width === resolution) return;
    this.target.dispose();
    this.targetBlur.dispose();
    this.target = this.createTarget(resolution);
    this.targetBlur = this.createTarget(resolution);
    this.plane.material.map = this.target.texture;
    this.plane.material.needsUpdate = true;
  }

  /** Footprint (world units) at the surface, and how high above it objects still cast. */
  configure(width: number, depth: number, height: number, opacity: number, blur = 3.2): void {
    // y = -1 flips the downward-facing plane up (and un-mirrors the target).
    this.plane.scale.set(width, -1, depth);
    this.camera.left = -width / 2;
    this.camera.right = width / 2;
    this.camera.top = depth / 2;
    this.camera.bottom = -depth / 2;
    this.camera.far = Math.max(height, 0.01);
    this.camera.updateProjectionMatrix();
    this.plane.material.opacity = opacity;
    this.blurAmount = blur;
  }

  set visible(visible: boolean) {
    this.group.visible = visible;
  }

  update(renderer: WebGLRenderer, scene: Scene): void {
    if (!this.group.visible) return;
    const background = scene.background;
    const fog = scene.fog;
    const previousTarget = renderer.getRenderTarget();
    const clearAlpha = renderer.getClearAlpha();
    const shadowAutoUpdate = renderer.shadowMap.autoUpdate;
    scene.background = null;
    scene.fog = null;
    scene.overrideMaterial = this.depthMaterial;
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearAlpha(0);

    this.group.updateMatrixWorld(true);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, this.camera);
    scene.overrideMaterial = null;

    this.blur(renderer, this.blurAmount);
    this.blur(renderer, this.blurAmount * 0.4);

    renderer.setRenderTarget(previousTarget);
    renderer.setClearAlpha(clearAlpha);
    renderer.shadowMap.autoUpdate = shadowAutoUpdate;
    scene.background = background;
    scene.fog = fog;
  }

  dispose(): void {
    this.target.dispose();
    this.targetBlur.dispose();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
    this.depthMaterial.dispose();
    this.hBlur.dispose();
    this.vBlur.dispose();
    this.group.removeFromParent();
  }

  private blur(renderer: WebGLRenderer, amount: number): void {
    const res = this.target.width;
    this.blurPlane.visible = true;
    this.blurPlane.material = this.hBlur;
    this.hBlur.uniforms.tDiffuse.value = this.target.texture;
    this.hBlur.uniforms.h.value = amount / res;
    renderer.setRenderTarget(this.targetBlur);
    renderer.render(this.blurPlane, this.camera);

    this.blurPlane.material = this.vBlur;
    this.vBlur.uniforms.tDiffuse.value = this.targetBlur.texture;
    this.vBlur.uniforms.v.value = amount / res;
    renderer.setRenderTarget(this.target);
    renderer.render(this.blurPlane, this.camera);
    this.blurPlane.visible = false;
  }

  private createTarget(resolution: number): WebGLRenderTarget {
    const target = new WebGLRenderTarget(resolution, resolution);
    target.texture.generateMipmaps = false;
    return target;
  }
}
