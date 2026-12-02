import { MOUSE, PerspectiveCamera, Sphere, TOUCH, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { computeFramingDistance, computeZoomLimits, easeInOutCubic, orbitOffset } from './framing';

export interface CameraHomePose {
  /** Horizontal angle around the object, radians. */
  azimuth: number;
  /** Angle from vertical, radians (π/2 = level with the object). */
  polar: number;
}

const DEFAULT_HOME: CameraHomePose = { azimuth: 0.55, polar: 1.12 };

/**
 * Orbit inspection camera: one-finger/left-drag rotate, pinch/wheel zoom,
 * damping, zoom limits, framing, smooth reset and optional turntable.
 */
export class InspectionCameraController {
  readonly controls: OrbitControls;

  private readonly home = new Sphere(new Vector3(0, 0.5, 0), 1);
  private homePose: CameraHomePose = { ...DEFAULT_HOME };
  private transition: {
    fromPos: Vector3;
    toPos: Vector3;
    fromTarget: Vector3;
    toTarget: Vector3;
    t: number;
    duration: number;
  } | null = null;
  private reduceMotion = false;
  private interacting = false;
  /** True once the user moved the camera away from the framed home view. */
  private userMoved = false;
  private readonly tmp = new Vector3();

  constructor(
    readonly camera: PerspectiveCamera,
    domElement: HTMLElement,
    private readonly onChange: () => void,
  ) {
    const c = new OrbitControls(camera, domElement);
    c.enableDamping = true;
    c.dampingFactor = 0.085;
    c.rotateSpeed = 0.75;
    c.zoomSpeed = 0.9;
    c.enablePan = false;
    c.screenSpacePanning = true;
    c.autoRotateSpeed = 1.6;
    // Keep the camera above the bench surface.
    c.minPolarAngle = 0.12;
    c.maxPolarAngle = Math.PI * 0.53;
    c.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
    // One finger rotates, two fingers pinch-zoom (pan disabled above).
    c.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    c.addEventListener('start', this.onStart);
    c.addEventListener('end', this.onEnd);
    c.addEventListener('change', this.onControlsChange);
    this.controls = c;
  }

  get autoRotate(): boolean {
    return this.controls.autoRotate;
  }

  setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled;
    this.onChange();
  }

  setReduceMotion(enabled: boolean): void {
    this.reduceMotion = enabled;
  }

  /** Frame a bounding sphere and make it the new home position. */
  frame(sphere: Sphere, animate = true, pose: CameraHomePose = DEFAULT_HOME): void {
    this.home.copy(sphere);
    this.homePose = { ...pose };
    this.updateLimits();
    this.goHome(animate);
  }

  /** Return to the framed home view. */
  reset(animate = true): void {
    this.goHome(animate);
  }

  /** Recompute distance limits when the viewport aspect changes. */
  handleResize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
    this.updateLimits();
    // Keep the object framed while the layout settles (panels, rotation),
    // unless the user has taken control of the camera.
    if (!this.userMoved && !this.transition) this.goHome(false);
  }

  /** Returns true while the camera is still moving (damping, autorotate, tween). */
  update(delta: number): boolean {
    if (this.transition) {
      const tr = this.transition;
      tr.t = Math.min(tr.t + delta / tr.duration, 1);
      const k = easeInOutCubic(tr.t);
      this.camera.position.lerpVectors(tr.fromPos, tr.toPos, k);
      this.controls.target.lerpVectors(tr.fromTarget, tr.toTarget, k);
      if (tr.t >= 1) this.transition = null;
      this.camera.lookAt(this.controls.target);
      // Keep OrbitControls' internal spherical state in sync.
      this.controls.update();
      return true;
    }
    const changed = this.controls.update(delta);
    return changed || this.controls.autoRotate || this.interacting;
  }

  dispose(): void {
    this.controls.removeEventListener('start', this.onStart);
    this.controls.removeEventListener('end', this.onEnd);
    this.controls.removeEventListener('change', this.onControlsChange);
    this.controls.dispose();
  }

  private homeDistance(): number {
    return computeFramingDistance(this.home.radius, this.camera.fov, this.camera.aspect, 1.12);
  }

  private updateLimits(): void {
    const distance = this.homeDistance();
    const limits = computeZoomLimits(this.home.radius, distance);
    this.controls.minDistance = limits.min;
    this.controls.maxDistance = limits.max;
    this.camera.near = Math.max(limits.min * 0.05, 0.005);
    this.camera.far = Math.max(limits.max * 20, 60);
    this.camera.updateProjectionMatrix();
  }

  private goHome(animate: boolean): void {
    this.userMoved = false;
    const distance = this.homeDistance();
    const [x, y, z] = orbitOffset(distance, this.homePose.azimuth, this.homePose.polar);
    const toPos = new Vector3(x, y, z).add(this.home.center);
    const toTarget = this.home.center.clone();

    if (!animate || this.reduceMotion) {
      this.transition = null;
      this.camera.position.copy(toPos);
      this.controls.target.copy(toTarget);
      this.camera.lookAt(toTarget);
      this.controls.update();
    } else {
      const travel = this.tmp.copy(this.camera.position).distanceTo(toPos);
      this.transition = {
        fromPos: this.camera.position.clone(),
        toPos,
        fromTarget: this.controls.target.clone(),
        toTarget,
        t: 0,
        duration: Math.min(0.9, 0.35 + travel * 0.08),
      };
    }
    this.onChange();
  }

  private readonly onStart = (): void => {
    this.interacting = true;
    this.userMoved = true;
    this.transition = null; // user input always wins over a running tween
    this.onChange();
  };

  private readonly onEnd = (): void => {
    this.interacting = false;
    this.onChange(); // let damping settle
  };

  private readonly onControlsChange = (): void => this.onChange();
}
