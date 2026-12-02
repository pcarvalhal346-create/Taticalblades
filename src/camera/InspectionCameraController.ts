import { Box3, MOUSE, PerspectiveCamera, Sphere, Spherical, TOUCH, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { computeBoxFramingDistance, computeZoomLimits, easeInOutCubic, orbitOffset, VIEW_PRESETS, type ViewPresetId } from './framing';

export interface CameraHomePose {
  /** Horizontal angle around the object, radians. */
  azimuth: number;
  /** Angle from vertical, radians (π/2 = level with the object). */
  polar: number;
  /** Distance relative to the framing distance (1 = framed). */
  zoom?: number;
}

export const DEFAULT_HOME: CameraHomePose = { azimuth: 0.55, polar: 1.12, zoom: 1 };

/**
 * Orbit inspection camera: one-finger/left-drag rotate, pinch/wheel zoom,
 * damping, zoom limits, framing, smooth reset and optional turntable.
 */
export class InspectionCameraController {
  readonly controls: OrbitControls;

  private readonly home = new Sphere(new Vector3(0, 0.5, 0), 1);
  private readonly homeSize = new Vector3(2, 1, 1);
  private framingMargin = 1.12;
  /** Pixels of the viewport covered by sheets (bottom) / side panels (right). */
  private inset = { bottom: 0, right: 0 };
  private viewSize = { width: 1, height: 1 };
  private homePose: CameraHomePose = { ...DEFAULT_HOME };
  /** Camera tweens interpolate in spherical coordinates so they orbit around, never through, the object. */
  private transition: {
    from: Spherical;
    to: Spherical;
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
  private readonly tweenSph = new Spherical();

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

  /** Frame a world-space box and make it the new home position. */
  frame(box: Box3, animate = true, pose: CameraHomePose = DEFAULT_HOME, margin = 1.12): void {
    box.getBoundingSphere(this.home);
    box.getSize(this.homeSize);
    this.homePose = { zoom: 1, ...pose };
    this.framingMargin = margin;
    this.updateLimits();
    this.goHome(animate);
  }

  /** Smoothly move to a named presentation view of the current object. */
  goToView(view: ViewPresetId): void {
    const v = VIEW_PRESETS[view];
    this.moveTo({ azimuth: v.azimuth, polar: this.clampPolar(v.polar), zoom: 1 }, true);
  }

  /** Current camera pose relative to the framed object (for saving a default view). */
  currentPose(): CameraHomePose {
    const offset = this.tmp.copy(this.camera.position).sub(this.controls.target);
    const distance = offset.length();
    const polar = Math.acos(Math.min(1, Math.max(-1, offset.y / Math.max(distance, 1e-6))));
    const azimuth = Math.atan2(offset.x, offset.z);
    const framed = this.distanceFor(azimuth, polar);
    return { azimuth, polar, zoom: distance / framed };
  }

  /**
   * Keep the object centred in the part of the viewport that is not covered
   * by a bottom sheet or side panel (phones), and frame it to fit there.
   */
  setViewInset(bottom: number, right: number): void {
    const b = Math.max(0, Math.round(bottom));
    const r = Math.max(0, Math.round(right));
    if (b === this.inset.bottom && r === this.inset.right) return;
    this.inset = { bottom: b, right: r };
    this.applyViewOffset();
    this.camera.updateProjectionMatrix();
    this.updateLimits();
    if (!this.userMoved) this.goHome(true);
    this.onChange();
  }

  private applyViewOffset(): void {
    const { width, height } = this.viewSize;
    const { bottom, right } = this.inset;
    if (bottom > 0 || right > 0) this.camera.setViewOffset(width, height, right / 2, bottom / 2, width, height);
    else this.camera.clearViewOffset();
  }

  /** Limit how far below the horizon the camera may go (bench vs floating). */
  setPolarLimit(maxPolar: number): void {
    this.controls.maxPolarAngle = maxPolar;
    this.onChange();
  }

  /** Return to the framed home view. */
  reset(animate = true): void {
    this.goHome(animate);
  }

  /** Recompute distance limits when the viewport aspect changes. */
  handleResize(width: number, height: number): void {
    this.viewSize = { width, height };
    this.camera.aspect = width / Math.max(height, 1);
    this.applyViewOffset();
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
      this.tweenSph.set(
        tr.from.radius + (tr.to.radius - tr.from.radius) * k,
        tr.from.phi + (tr.to.phi - tr.from.phi) * k,
        tr.from.theta + (tr.to.theta - tr.from.theta) * k,
      );
      this.controls.target.lerpVectors(tr.fromTarget, tr.toTarget, k);
      this.camera.position.setFromSpherical(this.tweenSph).add(this.controls.target);
      if (tr.t >= 1) this.transition = null;
      this.camera.lookAt(this.controls.target);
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

  private distanceFor(azimuth: number, polar: number): number {
    // Frame into the visible (uncovered) part of the viewport.
    const { width, height } = this.viewSize;
    const visibleH = Math.max(height - this.inset.bottom, height * 0.25);
    const visibleW = Math.max(width - this.inset.right, width * 0.25);
    const vHalf = (this.camera.fov * Math.PI) / 360;
    const fov = ((2 * Math.atan(Math.tan(vHalf) * (visibleH / Math.max(height, 1)))) * 180) / Math.PI;
    return computeBoxFramingDistance(this.homeSize.toArray() as [number, number, number], azimuth, polar, fov, visibleW / visibleH, this.framingMargin);
  }

  private clampPolar(polar: number): number {
    return Math.min(Math.max(polar, this.controls.minPolarAngle), this.controls.maxPolarAngle);
  }

  private updateLimits(): void {
    const distance = this.distanceFor(this.homePose.azimuth, this.homePose.polar);
    const limits = computeZoomLimits(this.home.radius, distance);
    this.controls.minDistance = limits.min;
    this.controls.maxDistance = limits.max;
    this.camera.near = Math.max(limits.min * 0.05, 0.005);
    this.camera.far = Math.max(limits.max * 20, 60);
    this.camera.updateProjectionMatrix();
  }

  private goHome(animate: boolean): void {
    this.userMoved = false;
    this.moveTo(this.homePose, animate);
  }

  private moveTo(pose: CameraHomePose, animate: boolean): void {
    const polar = this.clampPolar(pose.polar);
    const distance = Math.min(
      Math.max(this.distanceFor(pose.azimuth, polar) * (pose.zoom ?? 1), this.controls.minDistance),
      this.controls.maxDistance,
    );
    const toTarget = this.home.center.clone();

    if (!animate || this.reduceMotion) {
      this.transition = null;
      const [x, y, z] = orbitOffset(distance, pose.azimuth, polar);
      this.camera.position.set(x, y, z).add(toTarget);
      this.controls.target.copy(toTarget);
      this.camera.lookAt(toTarget);
      this.controls.update();
    } else {
      const from = new Spherical().setFromVector3(this.tmp.copy(this.camera.position).sub(this.controls.target));
      const to = new Spherical(distance, polar, pose.azimuth);
      // Shortest way around.
      let dTheta = to.theta - from.theta;
      dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
      to.theta = from.theta + dTheta;
      const travel = Math.abs(dTheta) + Math.abs(to.phi - from.phi) + Math.abs(Math.log(to.radius / Math.max(from.radius, 1e-4)));
      this.transition = {
        from,
        to,
        fromTarget: this.controls.target.clone(),
        toTarget,
        t: 0,
        duration: Math.min(1, 0.35 + travel * 0.25),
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
