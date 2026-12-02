import { Color, DirectionalLight, Group, HemisphereLight, Object3D, type Sphere } from 'three';
import type { QualityPreset } from './QualityManager';

/**
 * Neutral three-point lighting rig for inspection. Directions are fixed
 * relative to the inspected object; `fitTo` re-aims and resizes the shadow
 * frustum so shadow texels are spent only where the object is.
 */
export class InspectionLighting {
  readonly root = new Group();
  readonly key: DirectionalLight;
  readonly fill: DirectionalLight;
  readonly rim: DirectionalLight;
  readonly ambient: HemisphereLight;

  private readonly target = new Object3D();

  constructor() {
    this.root.name = 'InspectionLighting';
    this.root.add(this.target);

    this.key = new DirectionalLight(new Color('#fff3e4'), 2.4);
    this.key.name = 'KeyLight';
    this.key.target = this.target;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;

    this.fill = new DirectionalLight(new Color('#dbe4f5'), 0.45);
    this.fill.name = 'FillLight';
    this.fill.target = this.target;

    this.rim = new DirectionalLight(new Color('#ffffff'), 1);
    this.rim.name = 'RimLight';
    this.rim.target = this.target;

    this.ambient = new HemisphereLight(new Color('#c3cad4'), new Color('#0b0b0c'), 0.22);
    this.ambient.name = 'Ambient';

    this.root.add(this.key, this.fill, this.rim, this.ambient);
    this.fitTo({ center: { x: 0, y: 0.5, z: 0 }, radius: 1.2 } as Sphere);
  }

  fitTo(sphere: Sphere): void {
    const { center, radius } = sphere;
    const r = Math.max(radius, 0.1);
    this.target.position.set(center.x, center.y, center.z);
    this.target.updateMatrixWorld();

    this.key.position.set(center.x + r * 2.2, center.y + r * 4.2, center.z + r * 2.6);
    this.fill.position.set(center.x - r * 3.5, center.y + r * 1.5, center.z + r * 2.0);
    this.rim.position.set(center.x - r * 1.5, center.y + r * 2.5, center.z - r * 4.0);

    const cam = this.key.shadow.camera;
    const extent = r * 1.6;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = r * 0.5;
    cam.far = r * 12;
    cam.updateProjectionMatrix();
  }

  applyQuality(preset: QualityPreset): void {
    this.key.castShadow = preset.shadows;
    this.key.shadow.radius = preset.shadowRadius;
    if (this.key.shadow.mapSize.x !== preset.shadowMapSize) {
      this.key.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      // Force re-allocation of the shadow render target at the new size.
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
    }
    this.rim.intensity = preset.rimIntensity;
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
