import {
  AnimationAction,
  AnimationMixer,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  LoopOnce,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PointLight,
  Scene,
  Texture,
} from 'three';
import type { AssetLibrary } from '../assets/AssetLibrary';
import { CharacterRig } from '../characters/CharacterRig';
import type { CharacterDef } from '../characters/roster';
import type { GameRenderer } from '../core/Renderer';
import { Sky } from '../rendering/Sky';
import { THEMES } from '../rendering/themes';
import { KartPhysics } from '../vehicles/KartPhysics';
import { KartVisual } from '../vehicles/KartVisual';

/**
 * 3D showroom behind the menus: a turntable with the selected kart + seated
 * driver, the same character standing next to it playing its Meshy-rigged
 * animation clips, drag-to-rotate and a celebration on selection.
 */
export class MenuStage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(38, 1, 0.1, 3000);
  private readonly table = new Group();
  private readonly sky: Sky;
  private env: Texture | null = null;
  private kart: KartVisual | null = null;
  private kartState = new KartPhysics({ speed: 5, accel: 5, handling: 5, weight: 5, turbo: 5, drift: 5 });
  private standing: Object3D | null = null;
  private mixer: AnimationMixer | null = null;
  private walk: AnimationAction | null = null;
  private run: AnimationAction | null = null;
  private rig: CharacterRig | null = null;
  private current = '';
  private angle = 0.6;
  private spin = 0.25;
  private dragging = false;
  private lastX = 0;
  private hop = 0;
  private time = 0;
  private focus: 'kart' | 'wide' = 'wide';
  private token = 0;

  constructor(private readonly gfx: GameRenderer, private readonly assets: AssetLibrary, canvas: HTMLCanvasElement) {
    const th = THEMES.neon;
    this.sky = new Sky({ ...th, skyTop: '#140c33', skyHorizon: '#5a2a8a', skyBottom: '#1a1030', stars: true, clouds: 0 });
    this.scene.add(this.sky.group);
    this.scene.background = new Color('#1a1030');
    this.scene.add(new HemisphereLight('#c9b8ff', '#2a1a40', 1.3));
    const key = new DirectionalLight('#fff1dd', 2.6);
    key.position.set(5, 9, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const c = key.shadow.camera;
    c.left = -5; c.right = 5; c.top = 5; c.bottom = -5;
    this.scene.add(key);
    const rim = new PointLight('#ff4fd8', 30, 20);
    rim.position.set(-4, 3, -4);
    const rim2 = new PointLight('#36f0ff', 30, 20);
    rim2.position.set(4, 2.5, -3);
    this.scene.add(rim, rim2);
    // turntable
    const base = new Mesh(new CylinderGeometry(3.4, 3.6, 0.35, 64), new MeshStandardMaterial({ color: '#2a2440', metalness: 0.6, roughness: 0.35 }));
    base.position.y = -0.18;
    base.receiveShadow = true;
    const ring = new Mesh(new CylinderGeometry(3.45, 3.45, 0.06, 64, 1, true), new MeshStandardMaterial({ color: '#ffb000', emissive: new Color('#ff8a00'), emissiveIntensity: 2 }));
    ring.position.y = -0.02;
    const floor = new Mesh(new CircleGeometry(40, 48), new MeshStandardMaterial({ color: '#120c24', roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.36;
    floor.receiveShadow = true;
    this.scene.add(base, ring, floor, this.table);
    this.env = this.sky.createEnvironment(gfx.renderer);
    this.scene.environment = this.env;
    // drag to rotate
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
    });
    window.addEventListener('pointerup', () => (this.dragging = false));
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.angle += (e.clientX - this.lastX) * 0.01;
      this.lastX = e.clientX;
      this.spin = 0;
    });
  }

  setFocus(f: 'kart' | 'wide'): void {
    this.focus = f;
  }

  /** Show a character + kart (assets must be loaded). */
  async show(def: CharacterDef, paint: string | null): Promise<void> {
    const key = `${def.id}:${paint}`;
    if (key === this.current) return;
    const token = ++this.token;
    const sameChar = this.current.startsWith(`${def.id}:`);
    this.current = key;
    if (sameChar && this.kart) {
      this.kart.setPaint(paint);
      return;
    }
    this.clear();
    const kart = new KartVisual(def, this.assets, true);
    kart.setPaint(paint);
    kart.snap(this.kartState);
    kart.root.position.set(-0.5, 0, 0);
    this.table.add(kart.root);
    this.kart = kart;
    // standing character with its rigged animation clips
    const ch = this.assets.instance(def.characterAsset);
    ch.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    ch.position.set(1.75, 0, 0.6);
    ch.rotation.y = -0.35;
    this.table.add(ch);
    this.standing = ch;
    const clips = await this.assets.clips(def.characterAsset);
    if (token !== this.token) return;
    const walk = clips.find((c) => c.name === 'walking');
    const run = clips.find((c) => c.name === 'running');
    if (walk || run) {
      this.mixer = new AnimationMixer(ch);
      if (walk) {
        this.walk = this.mixer.clipAction(walk);
        this.walk.timeScale = 0.75;
        this.walk.play();
      }
      if (run) {
        this.run = this.mixer.clipAction(run);
        this.run.setLoop(LoopOnce, 2);
        this.run.clampWhenFinished = false;
      }
      this.mixer.addEventListener('finished', () => {
        if (this.run && this.walk) {
          this.walk.reset().play();
          this.run.crossFadeTo(this.walk, 0.25, false);
        }
      });
    } else {
      // no clips: procedural idle via the rig
      const rig = new CharacterRig(ch);
      if (rig.valid) {
        rig.stand();
        this.rig = rig;
      }
    }
  }

  /** Selection animation: driver cheers, kart hops, character runs. */
  celebrate(): void {
    this.hop = 1;
    this.kart?.rig?.triggerCheer();
    if (this.run && this.walk) {
      this.run.reset();
      this.run.timeScale = 1.2;
      this.run.play();
      this.walk.crossFadeTo(this.run, 0.15, false);
    }
    this.rig?.triggerCheer();
  }

  private clear(): void {
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.walk = this.run = null;
    this.rig = null;
    if (this.kart) {
      this.table.remove(this.kart.root);
      this.kart.dispose();
      this.kart = null;
    }
    if (this.standing) {
      this.table.remove(this.standing);
      this.standing = null;
    }
  }

  frame(dt: number): void {
    this.time += dt;
    if (!this.dragging) {
      this.spin = Math.min(0.25, this.spin + dt * 0.1);
      this.angle += this.spin * dt;
    }
    this.table.rotation.y = this.angle;
    this.mixer?.update(dt);
    this.rig?.update(dt, 0, 0, false);
    if (this.kart) {
      const k = this.kartState;
      this.hop = Math.max(0, this.hop - dt * 1.6);
      k.wheelSpin += dt * 6;
      k.steerVisual = Math.sin(this.time * 0.8) * 0.3;
      k.lastSteer = Math.sin(this.time * 0.8) * 0.5;
      k.suspension = Math.sin(this.time * 3) * 0.05 + 0.05;
      k.y = Math.sin(this.hop * Math.PI) * 0.6;
      k.grounded = this.hop <= 0;
      k.speed = 12;
      this.kart.pushState(k);
      this.kart.update(k, dt, 1, this.time);
      this.kart.root.position.set(-0.5, k.y, 0);
    }
    const aspect = this.gfx.width / this.gfx.height;
    const portrait = aspect < 1;
    const wide = this.focus === 'wide';
    const dist = (portrait ? 12 : 8.6) + (wide ? 0.8 : 0);
    // shift the stage right in landscape so the left-hand menu panel doesn't cover it:
    // aim the turntable at a fraction of the screen width (further right on short
    // phone-landscape screens, where the panels take most of the width)
    const shortLandscape = !portrait && this.gfx.height <= 500;
    const target = portrait ? 0.5 : shortLandscape ? 0.8 : wide ? 0.65 : 0.68;
    const halfWidth = Math.tan((this.camera.fov * Math.PI) / 360) * dist * aspect;
    const shift = -(target - 0.5) * 2 * halfWidth;
    // in portrait the menus fill the lower part of the screen: lift the turntable
    // into the top fifth by translating the camera down (same view direction)
    const lift = portrait ? 0.3 * 2 * Math.tan((this.camera.fov * Math.PI) / 360) * dist : 0;
    this.camera.position.set(shift, (portrait ? 3.6 : 2.6) - lift, dist);
    this.camera.lookAt(shift, (portrait ? 0.3 : 0.65) - lift, 0);
    this.sky.follow(this.camera.position);
    this.gfx.render(this.scene, this.camera);
  }

  dispose(): void {
    this.clear();
    this.sky.dispose();
    this.env?.dispose();
  }
}
