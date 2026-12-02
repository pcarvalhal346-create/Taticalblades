import { DirectionalLight, Group, HemisphereLight, Object3D, Sphere, Vector3 } from 'three';
import type { DirectLight, LightingPreset } from './LightingPresets';
import type { QualityPreset } from './QualityManager';

/**
 * Key / fill / rim / ambient rig. Directions come from the active lighting
 * preset and are expressed relative to the inspected object; `fitTo`
 * re-aims the rig and tightens the shadow frustum around the object.
 */
export class InspectionLighting {
  readonly root = new Group();
  readonly key: DirectionalLight;
  readonly fill: DirectionalLight;
  readonly rim: DirectionalLight;
  readonly ambient: HemisphereLight;

  private readonly target = new Object3D();
  private readonly focus = new Sphere(new Vector3(0, 0.5, 0), 1.2);
  private preset: LightingPreset | null = null;
  private rimScale = 1;

  constructor() {
    this.root.name = 'InspectionLighting';
    this.root.add(this.target);
    this.key = new DirectionalLight('#ffffff', 2);
    this.key.name = 'KeyLight';
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    this.fill = new DirectionalLight('#ffffff', 0.5);
    this.fill.name = 'FillLight';
    this.rim = new DirectionalLight('#ffffff', 1);
    this.rim.name = 'RimLight';
    this.ambient = new HemisphereLight('#ffffff', '#000000', 0.2);
    this.ambient.name = 'Ambient';
    for (const light of [this.key, this.fill, this.rim]) light.target = this.target;
    this.root.add(this.key, this.fill, this.rim, this.ambient);
  }

  applyPreset(preset: LightingPreset): void {
    this.preset = preset;
    const set = (light: DirectionalLight, def: DirectLight, scale = 1) => {
      light.color.set(def.color);
      light.intensity = def.intensity * scale;
    };
    set(this.key, preset.key);
    set(this.fill, preset.fill);
    set(this.rim, preset.rim, this.rimScale);
    this.ambient.color.set(preset.ambient.sky);
    this.ambient.groundColor.set(preset.ambient.ground);
    this.ambient.intensity = preset.ambient.intensity;
    this.fitTo(this.focus);
  }

  fitTo(sphere: Sphere): void {
    this.focus.copy(sphere);
    const { center } = sphere;
    const r = Math.max(sphere.radius, 0.1);
    this.target.position.copy(center);
    this.target.updateMatrixWorld();
    const place = (light: DirectionalLight, def: DirectLight | undefined, fallback: [number, number]) => {
      const [az, el] = def ? [def.azimuth, def.elevation] : fallback;
      const d = r * 5;
      light.position.set(
        center.x + d * Math.cos(el) * Math.sin(az),
        center.y + d * Math.sin(el),
        center.z + d * Math.cos(el) * Math.cos(az),
      );
    };
    place(this.key, this.preset?.key, [0.7, 0.95]);
    place(this.fill, this.preset?.fill, [-1.1, 0.35]);
    place(this.rim, this.preset?.rim, [2.8, 0.55]);

    const cam = this.key.shadow.camera;
    const extent = r * 1.5;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = r * 1.5;
    cam.far = r * 9;
    cam.updateProjectionMatrix();
  }

  applyQuality(preset: QualityPreset): void {
    this.key.castShadow = preset.shadows;
    this.key.shadow.radius = preset.shadowRadius;
    if (this.key.shadow.mapSize.x !== preset.shadowMapSize) {
      this.key.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
    }
    this.rimScale = preset.rimIntensity;
    if (this.preset) this.rim.intensity = this.preset.rim.intensity * this.rimScale;
  }

  dispose(): void {
    this.key.shadow.map?.dispose();
    this.key.dispose();
    this.fill.dispose();
    this.rim.dispose();
    this.ambient.dispose();
    this.root.removeFromParent();
  }
}
