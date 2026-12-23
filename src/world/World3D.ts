import { AmbientLight, Color, DirectionalLight, Fog, HemisphereLight, Scene, Vector3, type MeshStandardMaterial } from 'three';
import type { Quality } from '../config/quality';
import { damp } from '../core/math';
import { createSurfaceMaterial } from '../render/SurfaceMaterial';
import type { Renderer } from '../render/Renderer';
import type { Track } from '../track/TrackGenerator';
import { Ocean } from './Ocean';
import { Scenery } from './Scenery';
import { SKY, SUN_DIR, Sky } from './Sky';
import { Structures } from './Structures';
import { Terrain } from './Terrain';
import { TrackMesh, tunnelFactor } from './TrackMesh';

/** Cena estática da pista: construída uma vez e reutilizada por todas as corridas e pelo menu. */
export class World3D {
  readonly scene = new Scene();
  readonly surface: MeshStandardMaterial;
  readonly sun: DirectionalLight;
  private readonly hemi: HemisphereLight;
  private readonly sky = new Sky();
  private readonly ocean: Ocean;
  private readonly scenery: Scenery;
  private dark = 0;
  time = 0;

  constructor(readonly track: Track, renderer: Renderer, private readonly q: Quality) {
    this.surface = createSurfaceMaterial();
    const { scene } = this;
    scene.fog = new Fog(SKY.haze, q.far * 0.12, q.far);
    scene.environment = this.sky.environment(renderer.gl);
    scene.environmentIntensity = 0.62;
    this.sun = new DirectionalLight(0xffdfb4, 3.3);
    this.hemi = new HemisphereLight(0xa9cdf2, 0xc99a66, 0.62);
    scene.add(this.sun, this.sun.target, this.hemi, new AmbientLight(0xffffff, 0.08), this.sky.mesh);
    if (q.shadows) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(q.shadows, q.shadows);
      const c = this.sun.shadow.camera;
      c.left = c.bottom = -46; c.right = c.top = 46; c.near = 10; c.far = 330;
      this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.05;
    }
    const terrain = new Terrain(track, this.surface);
    const mesh = new TrackMesh(track, this.surface);
    this.ocean = new Ocean(terrain.depthTexture(), terrain.bounds, q.far * 0.12, q.far);
    this.scenery = new Scenery(track, terrain, this.surface, mesh.posts, q.scenery);
    scene.add(terrain.group, mesh.group, new Structures(track, this.surface).group, this.ocean.mesh, this.scenery.group);
    // Geometria estática: as matrizes não precisam de ser recalculadas por frame.
    for (const g of [terrain.group, mesh.group]) g.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
  }

  /** `focus` centra o mapa de sombras; `ahead` empurra-o para a frente da câmara. */
  update(camera: Vector3, focus: Vector3, ahead: Vector3, path: number, s: number, dt: number): void {
    this.time += dt;
    this.sky.mesh.material.uniforms.uTime!.value = this.time;
    this.ocean.mesh.material.uniforms.uTime!.value = this.time;
    this.scenery.update(camera, this.q.range, this.time);
    this.dark = damp(this.dark, tunnelFactor(this.track, path, s), 7, dt);
    this.sun.intensity = 3.3 * (1 - this.dark * 0.93);
    this.hemi.intensity = 0.62 + this.dark * 0.25;
    this.hemi.color.set(0xa9cdf2).lerp(TUNNEL, this.dark);
    this.scene.environmentIntensity = 0.62 - this.dark * 0.3;
    // Alinha o mapa de sombras a uma grelha grossa para as sombras não tremerem.
    const t = this.sun.target.position.copy(focus).addScaledVector(ahead, 24);
    t.x = Math.round(t.x * 4) / 4; t.y = Math.round(t.y * 4) / 4; t.z = Math.round(t.z * 4) / 4;
    this.sun.position.copy(t).addScaledVector(SUN_DIR, 160);
  }
}
const TUNNEL = new Color(0xffc98a);
