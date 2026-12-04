import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Float32BufferAttribute,
  FogExp2,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  DoubleSide,
  PlaneGeometry,
  PointLight,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  type Material,
  type ShaderMaterial,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInRect, type Rect, type Solid } from '../../game/mission/geometry';
import type { LevelDefinition } from '../../game/mission/level';
import { createBeamGeometry, createBeamMaterial, createDustMotes, createSky, type SkyOptions } from './atmosphere';
import { bakeGround, type BakeLamp } from './groundBake';
import { applyGroundShading, type GroundShading } from './groundShading';
import { applyWaterline, applyWaterShading, type WaterShading } from './waterShading';
import { applyWeathering } from './weathering';
import { cylinderFace, obstacleBox, withColor, worldBox } from './worldGeometry';
import type { SoundSources } from '../../audio/MissionAudio';
import { buildingDetail, containerDetail, overheadCables, poleDetail, vehicleDetail, wallDetail, rod, type GreebleAnchors } from './greebles';
import { AmbientFx, sparkOffset, type FlickerTube } from './ambientFx';
import { createDecalAtlas, createDecalMesh, placeDecals } from './groundDecals';
import { installHeightFog } from './heightFog';
import { chainLinkTexture, createMissionTextures, radialTexture, spotTexture, zoneTexture, type MissionTextures } from './missionTextures';

/** Muted container paints (rust, olive, slate). */
const CONTAINER_TINTS = ['#6a3d2e', '#46563f', '#3f4b5a'];
const SKY_ZENITH = new Color('#070a11');
const SKY_HORIZON = new Color('#323a48');
export const FOG_COLOR = new Color('#262b33');
const FOG_DENSITY = 0.019;
/** Toward the moon: the moonlight comes from here, and the sky draws the moon here. */
const MOON_DIRECTION = new Vector3(-24, 25, -15).normalize();

/** Lamp heads: height and offset from the post (matches the simulation's light pools). */
const LAMP_HEAD_Y = 3.9;
const LAMP_HEAD_DZ = 0.85;
const LAMP_COLOR = '#ffb36b';
/** Overall ground wetness (puddles); 0 = dry. */
const GROUND_WETNESS = 0.9;

/** Water surface height (below the quay). */
const WATER_Y = -0.35;

/** Emergency exit pictogram (green panel, white figure and arrow), drawn in code. */
function exitSignTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0d8a43';
  g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#e9fff1';
  g.strokeStyle = '#e9fff1';
  g.lineWidth = 6;
  g.lineCap = 'round';
  // Running figure: head, body, limbs.
  g.beginPath();
  g.arc(34, 14, 6, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(32, 22);
  g.lineTo(26, 38);
  g.moveTo(26, 38);
  g.lineTo(36, 50);
  g.moveTo(26, 38);
  g.lineTo(16, 52);
  g.moveTo(30, 26);
  g.lineTo(42, 32);
  g.moveTo(30, 26);
  g.lineTo(20, 30);
  g.stroke();
  // Door frame and arrow.
  g.lineWidth = 4;
  g.strokeRect(56, 10, 22, 44);
  g.beginPath();
  g.moveTo(88, 32);
  g.lineTo(116, 32);
  g.moveTo(106, 22);
  g.lineTo(116, 32);
  g.lineTo(106, 42);
  g.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** What the world shows from the simulation each frame (Phase M4). */
export interface WorldState {
  unlockedDoors: ReadonlySet<string>;
  intelFound: ReadonlySet<string>;
  revealedRoutines: ReadonlySet<string>;
}

interface DoorVisual {
  id: string;
  shutter: Group;
  keypad: Mesh;
  open: number;
}

interface IntelVisual {
  id: string;
  root: Group;
  marker: Mesh;
  baseY: number;
}

export interface WorldLights {
  hemi: HemisphereLight;
  moon: DirectionalLight;
  lamps: PointLight[];
}

/**
 * Builds the static environment of a mission from level data: ground,
 * obstacles (merged per material), lamp posts, sky, fog and lights.
 */
export class MissionWorld {
  readonly root = new Group();
  readonly lights: WorldLights;
  readonly extractionMaterial: MeshBasicMaterial;
  private readonly textures: MissionTextures;
  private readonly ownedTextures: Texture[] = [];
  private readonly lampLights: PointLight[] = [];
  private readonly extraMaterials: Material[] = [];
  private readonly doors: DoorVisual[] = [];
  private readonly intel: IntelVisual[] = [];
  private readonly routineMarkers = new Map<string, Group>();
  private waterNormal: Texture | null = null;
  private waterShading: WaterShading | null = null;
  private sounds: SoundSources = { lamps: [], steam: [], fans: [], sparks: [], tubes: [], water: [], roofs: [], doors: [] };
  private skyMaterial: ShaderMaterial | null = null;
  private groundShading: GroundShading | null = null;
  private dust: ShaderMaterial | null = null;
  private ambient: AmbientFx | null = null;
  /** Sway clock for the overhead cables. */
  private readonly cableTime = { value: 0 };
  private keypadLocked!: Material;
  private keypadOpen!: Material;

  constructor(scene: Scene, private readonly level: LevelDefinition, textureSize: number) {
    this.root.name = 'MissionWorld';
    this.textures = createMissionTextures(textureSize);
    for (const t of this.textures.all()) {
      t.wrapS = t.wrapT = RepeatWrapping;
      this.ownedTextures.push(t);
    }
    scene.background = SKY_HORIZON.clone().lerp(FOG_COLOR, 0.5);
    scene.fog = new FogExp2(FOG_COLOR.getHex(), FOG_DENSITY);
    installHeightFog();

    this.buildGround();
    this.buildObstacles();
    this.buildDecals();
    this.buildSky();
    this.lights = this.buildLights();
    this.extractionMaterial = this.buildExtraction();
    this.buildDoors();
    this.buildIntel();
    this.buildRoutineMarkers();
    scene.add(this.root);
  }

  /**
   * Animate water and doors, show/hide intel and routine markers. Returns
   * true while a door is still moving.
   */
  update(dt: number, time: number, state: WorldState, reduceMotion: boolean): boolean {
    if (this.skyMaterial && !reduceMotion) this.skyMaterial.uniforms.uTime.value = time;
    if (this.dust && !reduceMotion) this.dust.uniforms.uTime.value = time;
    this.ambient?.update(time, reduceMotion);
    if (!reduceMotion) this.cableTime.value = time;
    if (this.waterShading && !reduceMotion) this.waterShading.setTime(time);
    if (this.waterNormal && dt > 0) {
      this.waterNormal.offset.x = (this.waterNormal.offset.x + dt * 0.012) % 1;
      this.waterNormal.offset.y = (this.waterNormal.offset.y + dt * 0.007) % 1;
    }
    let moving = false;
    for (const d of this.doors) {
      const target = state.unlockedDoors.has(d.id) ? 1 : 0;
      if (d.open === target) continue;
      d.open = reduceMotion ? target : Math.min(1, d.open + dt / 1.4);
      if (target === 0) d.open = 0;
      d.shutter.scale.y = 1 - 0.86 * d.open;
      d.keypad.material = target ? this.keypadOpen : this.keypadLocked;
      moving = d.open !== target;
    }
    for (const it of this.intel) {
      it.root.visible = !state.intelFound.has(it.id);
      if (!it.root.visible || reduceMotion) continue;
      it.marker.rotation.y = time * 1.4;
      it.marker.position.y = it.baseY + Math.sin(time * 2.2) * 0.05;
    }
    for (const [id, g] of this.routineMarkers) g.visible = state.revealedRoutines.has(id);
    return moving;
  }

  /** Where the level's ambient and event sounds come from (MissionAudio). */
  soundSources(): SoundSources {
    return this.sounds;
  }

  /** Number of real point lights for the quality level (glows always show). */
  setLampLightCount(count: number): void {
    this.lampLights.forEach((l, i) => (l.visible = i < count));
  }

  /** Without shadow maps the ground uses its baked moon shadows. */
  setBakedMoonShadows(on: boolean): void {
    this.groundShading?.setBakedMoonShadows(on);
  }

  /** Lamp heads in world space (also used for the environment map). */
  lampHeads(): BakeLamp[] {
    return this.level.lamps.map((l) => ({ x: l.x, y: LAMP_HEAD_Y, z: l.z + LAMP_HEAD_DZ }));
  }

  dispose(): void {
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    this.root.traverse((o) => {
      const m = o as Mesh;
      // Meshes and the dust points (sprites share three's global geometry).
      if (!m.isMesh && !(o as { isPoints?: boolean }).isPoints) return;
      geometries.add(m.geometry);
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) materials.add(mat);
    });
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const m of this.extraMaterials) if (!materials.has(m)) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
    this.ambient?.dispose();
    this.groundShading?.dispose();
    this.groundShading = null;
    this.lights.moon.shadow.map?.dispose();
    this.lights.moon.dispose();
    this.root.removeFromParent();
  }

  private texture<T extends Texture>(t: T): T {
    this.ownedTextures.push(t);
    return t;
  }

  /**
   * Ground at y = 0 everywhere except harbour water, which sits lower behind
   * concrete quay edges. Water rects touching the bounds continue outward,
   * and a bounds side mostly lined with water opens onto the sea.
   */
  private buildGround(): void {
    const b = this.level.bounds;
    const O: Rect = { minX: b.minX - 20, minZ: b.minZ - 20, maxX: b.maxX + 20, maxZ: b.maxZ + 20 };
    const waters = this.level.obstacles.filter((o) => o.kind === 'water');
    const sea: Rect[] = waters.map((w) => ({
      minX: w.minX <= b.minX ? O.minX : w.minX,
      maxX: w.maxX >= b.maxX ? O.maxX : w.maxX,
      minZ: w.minZ <= b.minZ ? O.minZ : w.minZ,
      maxZ: w.maxZ >= b.maxZ ? O.maxZ : w.maxZ,
    }));
    const lined = (side: 'minX' | 'maxX' | 'minZ' | 'maxZ') => {
      const alongX = side === 'minZ' || side === 'maxZ';
      let covered = 0;
      for (const w of waters) {
        const touches = side === 'minX' ? w.minX <= b.minX : side === 'maxX' ? w.maxX >= b.maxX : side === 'minZ' ? w.minZ <= b.minZ : w.maxZ >= b.maxZ;
        if (touches) covered += alongX ? w.maxX - w.minX : w.maxZ - w.minZ;
      }
      return covered >= (alongX ? b.maxX - b.minX : b.maxZ - b.minZ) * 0.5;
    };
    if (lined('maxZ')) sea.push({ minX: O.minX, maxX: O.maxX, minZ: b.maxZ, maxZ: O.maxZ });
    if (lined('minZ')) sea.push({ minX: O.minX, maxX: O.maxX, minZ: O.minZ, maxZ: b.minZ });
    if (lined('maxX')) sea.push({ minX: b.maxX, maxX: O.maxX, minZ: O.minZ, maxZ: O.maxZ });
    if (lined('minX')) sea.push({ minX: O.minX, maxX: b.minX, minZ: O.minZ, maxZ: O.maxZ });

    // Grid of cells split at every water edge; each cell is land or sea.
    const xs = [...new Set([O.minX, O.maxX, ...sea.flatMap((r) => [r.minX, r.maxX])])].sort((p, q) => p - q);
    const zs = [...new Set([O.minZ, O.maxZ, ...sea.flatMap((r) => [r.minZ, r.maxZ])])].sort((p, q) => p - q);
    const isSea = (i: number, j: number) => {
      if (i < 0 || j < 0 || i >= xs.length - 1 || j >= zs.length - 1) return false;
      const cx = (xs[i] + xs[i + 1]) / 2;
      const cz = (zs[j] + zs[j + 1]) / 2;
      return sea.some((r) => pointInRect(cx, cz, r));
    };
    const land: BufferGeometry[] = [];
    const kerbs: BufferGeometry[] = [];
    const KERB = 0.3;
    for (let j = 0; j < zs.length - 1; j++) {
      for (let i = 0; i < xs.length - 1; i++) {
        if (isSea(i, j)) continue;
        const w = xs[i + 1] - xs[i];
        const d = zs[j + 1] - zs[j];
        const cx = (xs[i] + xs[i + 1]) / 2;
        const cz = (zs[j] + zs[j + 1]) / 2;
        const g = new PlaneGeometry(w, d);
        g.rotateX(-Math.PI / 2);
        g.translate(cx, 0, cz);
        land.push(g);
        // Quay edge on every side that faces water.
        const kerb = (kx: number, kz: number, kw: number, kd: number) => kerbs.push(worldBox(kx, -0.34, kz, kw, 0.8, kd, 2, 0.01));
        if (isSea(i, j + 1)) kerb(cx, zs[j + 1] - KERB / 2, w, KERB);
        if (isSea(i, j - 1)) kerb(cx, zs[j] + KERB / 2, w, KERB);
        if (isSea(i + 1, j)) kerb(xs[i + 1] - KERB / 2, cz, KERB, d);
        if (isSea(i - 1, j)) kerb(xs[i] + KERB / 2, cz, KERB, d);
      }
    }
    const g = mergeGeometries(land)!;
    for (const l of land) l.dispose();
    const uv = g.attributes.uv as BufferAttribute;
    const pos = g.attributes.position as BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 6, pos.getZ(i) / 6);
    const t = this.textures.asphalt;
    const groundMat = new MeshStandardMaterial({ name: 'ground', map: t.map, normalMap: t.normal, normalScale: new Vector2(0.4, 0.4), roughnessMap: t.roughness, roughness: 1, metalness: 0, color: '#8a8b8c' });
    // Baked lamp pools, contact occlusion, moon shadows and puddles (realism pass).
    const area: Rect = { minX: b.minX - 6, minZ: b.minZ - 6, maxX: b.maxX + 6, maxZ: b.maxZ + 6 };
    const lamps = this.lampHeads();
    const solids: Solid[] = [
      ...this.level.obstacles.filter((o) => o.kind !== 'water' && o.kind !== 'fence'),
      ...(this.level.roofs ?? []).map((r) => ({ ...r, base: r.height - 0.3 })),
    ];
    const bake = bakeGround({ area, density: 3, lamps, solids, moonDirection: MOON_DIRECTION });
    this.groundShading = applyGroundShading(groundMat, { bake, area, lamps, lampColor: LAMP_COLOR, lampIntensity: 7, wetness: GROUND_WETNESS });
    const ground = new Mesh(g, groundMat);
    ground.receiveShadow = true;
    ground.name = 'Ground';
    this.root.add(ground);

    if (sea.length) {
      const c = this.textures.concrete;
      const kerbMat = new MeshStandardMaterial({ name: 'kerb', vertexColors: true, map: c.map, normalMap: c.normal, roughnessMap: c.roughness, color: '#8f8e88', roughness: 1 });
      applyWaterline(kerbMat, WATER_Y);
      const kerbMesh = new Mesh(mergeGeometries(kerbs)!, kerbMat);
      for (const k of kerbs) k.dispose();
      kerbMesh.receiveShadow = true;
      kerbMesh.name = 'QuayEdge';
      this.root.add(kerbMesh);
      const water = new PlaneGeometry(O.maxX - O.minX + 200, O.maxZ - O.minZ + 200);
      water.rotateX(-Math.PI / 2);
      water.translate((O.minX + O.maxX) / 2, WATER_Y, (O.minZ + O.maxZ) / 2);
      const wuv = water.attributes.uv as BufferAttribute;
      const wpos = water.attributes.position as BufferAttribute;
      for (let i = 0; i < wuv.count; i++) wuv.setXY(i, wpos.getX(i) / 9, wpos.getZ(i) / 9);
      const ws = this.textures.water;
      this.waterNormal = ws.normal;
      // Glossy dark water: swell, the night sky's reflection, glints from every quay lamp.
      const waterMat = new MeshStandardMaterial({ name: 'water', color: '#0b1417', normalMap: ws.normal, normalScale: new Vector2(1.1, 1.1), roughnessMap: ws.roughness, roughness: 1, metalness: 0 });
      this.waterShading = applyWaterShading(waterMat, { lamps, lampColor: LAMP_COLOR, lampIntensity: 7 });
      const waterMesh = new Mesh(water, waterMat);
      waterMesh.receiveShadow = true;
      waterMesh.name = 'Water';
      this.root.add(waterMesh);
    }

    // Painted walkway lines for scale and orientation (on land only).
    const lines: BufferGeometry[] = [];
    for (let z = b.minZ + 6; z < b.maxZ; z += 12) {
      const j = zs.findIndex((v, k) => k < zs.length - 1 && z >= v && z < zs[k + 1]);
      let start: number | null = null;
      for (let i = 0; i <= xs.length - 1; i++) {
        const isLand = i < xs.length - 1 && !isSea(i, j);
        if (isLand && start === null) start = xs[i];
        if (!isLand && start !== null) {
          const x0 = Math.max(start, b.minX + 2);
          const x1 = Math.min(xs[i], b.maxX - 2);
          if (x1 - x0 > 1) lines.push(worldBox((x0 + x1) / 2, 0.006, z, x1 - x0, 0.012, 0.12, 4));
          start = null;
        }
      }
    }
    if (lines.length) {
      const lineMesh = new Mesh(mergeGeometries(lines)!, new MeshStandardMaterial({ name: 'paint', color: '#8c8466', roughness: 0.8 }));
      for (const l of lines) l.dispose();
      lineMesh.receiveShadow = true;
      this.root.add(lineMesh);
    }
  }

  private buildObstacles(): void {
    const groups = new Map<string, BufferGeometry[]>();
    const add = (key: string, g: BufferGeometry) => {
      const list = groups.get(key) ?? [];
      list.push(g);
      groups.set(key, list);
    };
    const glowSpots: Array<{ x: number; y: number; z: number }> = [];
    const anchors: GreebleAnchors = { steam: [], fans: [], sparks: [] };
    const tubes: FlickerTube[] = [];
    this.level.obstacles.forEach((o, index) => {
      const cx = (o.minX + o.maxX) / 2;
      const cz = (o.minZ + o.maxZ) / 2;
      const w = o.maxX - o.minX;
      const d = o.maxZ - o.minZ;
      switch (o.kind) {
        case 'wall':
          add('concrete', obstacleBox(o, 3));
          add('trim', worldBox(cx, o.height + 0.06, cz, w + 0.1, 0.12, d + 0.1, 2));
          wallDetail(add, o);
          break;
        case 'building': {
          add('building', obstacleBox(o, 4));
          add('trim', worldBox(cx, o.height + 0.25, cz, w + 0.2, 0.5, d + 0.2, 2));
          // Doors and window strips (visual only, on the longer faces).
          const alongX = w >= d;
          const face = alongX ? o.maxZ : o.maxX;
          const len = alongX ? w : d;
          const doorAt = (index % 3) / 3 - 0.3;
          const door = alongX ? worldBox(cx + doorAt * len, 1.25, face + 0.04, 2.4, 2.5, 0.12, 2) : worldBox(face + 0.04, 1.25, cz + doorAt * len, 0.12, 2.5, 2.4, 2);
          add('door', door);
          for (let k = 0; k < Math.floor(len / 4); k++) {
            const off = -len / 2 + 2 + k * 4;
            if (Math.abs(off - doorAt * len) < 2) continue;
            const win = alongX ? worldBox(cx + off, o.height - 1.6, face + 0.03, 2.2, 0.8, 0.08, 2) : worldBox(face + 0.03, o.height - 1.6, cz + off, 0.08, 0.8, 2.2, 2);
            add((index + k) % 4 === 0 ? 'windowLit' : 'window', win);
            // Frame, mullions and a sill so the glass reads as a window, not a panel.
            const wy = o.height - 1.6;
            const fb = (u: number, y: number, lu: number, ly: number, out: number) =>
              alongX ? worldBox(cx + u, y, face + out, lu, ly, 0.1, 2) : worldBox(face + out, y, cz + u, 0.1, ly, lu, 2);
            add('trim', fb(off, wy + 0.44, 2.36, 0.08, 0.05));
            add('trim', fb(off, wy - 0.46, 2.5, 0.08, 0.09));
            for (const m of [-1.14, -0.37, 0.37, 1.14]) add('trim', fb(off + m, wy, 0.07, 0.86, 0.05));
            add('trim', fb(off, wy + 0.08, 2.2, 0.05, 0.06));
          }
          buildingDetail(add, o, index, anchors);
          break;
        }
        case 'booth':
          add('building', obstacleBox(o, 3));
          add('window', worldBox(cx, 1.6, cz, w + 0.04, 0.7, d + 0.04, 2));
          add('trim', worldBox(cx, o.height + 0.08, cz, w + 0.3, 0.16, d + 0.3, 2));
          break;
        case 'container': {
          const tint = (o.tint ?? 0) % CONTAINER_TINTS.length;
          const levels = Math.max(1, Math.round(o.height / 2.6));
          for (let k = 0; k < levels; k++) {
            const h = o.height / levels;
            add(`container${(tint + k) % CONTAINER_TINTS.length}`, worldBox(cx, h * k + h / 2, cz, w, h - 0.04, d, 2.6, 1.6));
          }
          containerDetail(add, o, index, (k) => `container${(tint + k) % CONTAINER_TINTS.length}`);
          break;
        }
        case 'crate':
          add('crate', obstacleBox(o, 1.2));
          break;
        case 'bin':
          // Waste bin (body hiding spot): body plus a slightly wider lid.
          add('bin', obstacleBox(o, 1.2));
          add('trim', worldBox(cx, o.height + 0.04, cz, w + 0.08, 0.08, d + 0.08, 2));
          break;
        case 'vehicle': {
          // Cargo body, cab and wheels inside the collision footprint.
          const alongZ = d >= w;
          const len = alongZ ? d : w;
          const cabLen = Math.min(1.8, len * 0.3);
          const s = (v: number) => (alongZ ? { x: cx, z: cz + v } : { x: cx + v, z: cz });
          const cargo = s(cabLen / 2);
          const cab = s(-len / 2 + cabLen / 2);
          add('vehicle', alongZ ? worldBox(cargo.x, 1.6, cargo.z, w, 2.4, len - cabLen - 0.1, 2) : worldBox(cargo.x, 1.6, cargo.z, len - cabLen - 0.1, 2.4, d, 2));
          add('cab', alongZ ? worldBox(cab.x, 1.2, cab.z, w * 0.96, 1.8, cabLen, 2) : worldBox(cab.x, 1.2, cab.z, cabLen, 1.8, d * 0.96, 2));
          add('window', alongZ ? worldBox(cab.x, 1.65, cab.z - cabLen / 2 - 0.01, w * 0.8, 0.6, 0.04, 2) : worldBox(cab.x - cabLen / 2 - 0.01, 1.65, cab.z, 0.04, 0.6, d * 0.8, 2));
          for (const along of [-len / 2 + cabLen / 2, len / 2 - 0.9, len / 2 - 2]) {
            for (const side of [-1, 1]) {
              const wheel = new CylinderGeometry(0.45, 0.45, 0.3, 14);
              wheel.rotateZ(Math.PI / 2);
              if (!alongZ) wheel.rotateY(Math.PI / 2);
              const p = alongZ ? { x: cx + side * (w / 2 - 0.12), z: cz + along } : { x: cx + along, z: cz + side * (d / 2 - 0.12) };
              wheel.translate(p.x, 0.45, p.z);
              wheel.deleteAttribute('uv');
              const nonIndexed = wheel.toNonIndexed();
              wheel.dispose();
              const colors = new Float32Array(nonIndexed.attributes.position.count * 3).fill(1);
              nonIndexed.setAttribute('color', new Float32BufferAttribute(colors, 3));
              nonIndexed.setAttribute('uv', new Float32BufferAttribute(new Float32Array(nonIndexed.attributes.position.count * 2), 2));
              add('rubber', nonIndexed);
            }
          }
          vehicleDetail(add, o);
          break;
        }
        case 'shell':
          // Cladded wall panel (or the lintel over an opening).
          add('shell', obstacleBox(o, 3));
          if (!o.base) add('trim', worldBox(cx, o.height + 0.05, cz, w + 0.06, 0.1, d + 0.06, 2));
          break;
        case 'rack': {
          // Open shelving: uprights, shelf boards and boxed cargo.
          const alongX = w >= d;
          const len = alongX ? w : d;
          const depth = alongX ? d : w;
          const at = (u: number, v: number) => (alongX ? { x: o.minX + u, z: cz + v } : { x: cx + v, z: o.minZ + u });
          const bays = Math.max(1, Math.round(len / 2.4));
          for (let k = 0; k <= bays; k++) {
            for (const side of [-1, 1]) {
              const p = at((k / bays) * (len - 0.08) + 0.04, side * (depth / 2 - 0.04));
              add('metal', worldBox(p.x, o.height / 2, p.z, 0.08, o.height, 0.08, 2));
            }
          }
          for (const y of [0.12, 0.95, 1.8, o.height - 0.04]) {
            const p = at(len / 2, 0);
            add('shelf', alongX ? worldBox(p.x, y, p.z, len, 0.06, depth, 2) : worldBox(p.x, y, p.z, depth, 0.06, len, 2));
          }
          for (let k = 0; k < bays; k++) {
            for (let level = 0; level < 3; level++) {
              const seed = (index * 31 + k * 7 + level * 13) % 10;
              if (seed > 6) continue;
              const bw = 0.9 + (seed % 3) * 0.25;
              const bh = 0.45 + (seed % 2) * 0.25;
              const p = at(((k + 0.5) / bays) * len + ((seed % 3) - 1) * 0.3, 0);
              const y0 = [0.15, 0.98, 1.83][level];
              add('crate', alongX ? worldBox(p.x, y0 + bh / 2, p.z, bw, bh, depth * 0.8, 1.2) : worldBox(p.x, y0 + bh / 2, p.z, depth * 0.8, bh, bw, 1.2));
            }
          }
          break;
        }
        case 'fence': {
          // Chain-link panel between posts, with a top rail.
          const alongX = w >= d;
          const len = alongX ? w : d;
          add('fence', worldBox(cx, o.height / 2, cz, alongX ? len : 0.03, o.height, alongX ? 0.03 : len, 0.5, 0.01));
          const posts = Math.max(1, Math.round(len / 2.5));
          for (let k = 0; k <= posts; k++) {
            const u = (k / posts) * len;
            const px = alongX ? o.minX + u : cx;
            const pz = alongX ? cz : o.minZ + u;
            add('metal', worldBox(px, o.height / 2, pz, 0.07, o.height, 0.07, 2));
          }
          add('metal', alongX ? worldBox(cx, o.height, cz, len, 0.05, 0.05, 2) : worldBox(cx, o.height, cz, 0.05, 0.05, len, 2));
          break;
        }
        case 'pipe': {
          // Pipe rack over a passage: pipes along the long side, legs at the ends.
          const alongX = w >= d;
          const len = (alongX ? w : d) + 1.6;
          const base = o.base ?? 1.2;
          const top = o.height;
          const across = alongX ? d : w;
          const pipes = [
            { y: base + 0.14, r: 0.14, off: -across * 0.22 },
            { y: base + 0.16, r: 0.16, off: across * 0.24 },
            { y: (base + top) / 2 + 0.1, r: 0.11, off: 0 },
            { y: top - 0.12, r: 0.12, off: across * 0.1 },
          ];
          for (const pp of pipes) {
            const c = cylinderFace(new CylinderGeometry(pp.r, pp.r, len, 12, 1, true), pp.r, pp.r, len);
            if (alongX) c.rotateZ(Math.PI / 2);
            else c.rotateX(Math.PI / 2);
            c.translate(alongX ? cx : cx + pp.off, pp.y, alongX ? cz + pp.off : cz);
            add('pipe', withColor(c));
          }
          // A leaking joint on the second pipe.
          {
            const pp = pipes[1];
            const along = -len * 0.22;
            anchors.steam.push({ x: alongX ? cx + along : cx + pp.off, y: pp.y + pp.r, z: alongX ? cz + pp.off : cz + along, nx: 0, nz: 0, size: 0.55 });
          }
          for (const end of [-1, 1]) {
            const ex = alongX ? cx + end * (len / 2 - 0.1) : cx;
            const ez = alongX ? cz : cz + end * (len / 2 - 0.1);
            for (const side of [-1, 1]) {
              const lx = alongX ? ex : ex + side * (across / 2);
              const lz = alongX ? ez + side * (across / 2) : ez;
              add('metal', worldBox(lx, top / 2, lz, 0.12, top, 0.12, 2));
            }
            add('metal', alongX ? worldBox(ex, top + 0.05, ez, 0.12, 0.1, across + 0.2, 2) : worldBox(ex, top + 0.05, ez, across + 0.2, 0.1, 0.12, 2));
          }
          // Hazard band under the lowest pipe: a readable "duck" cue.
          add('hazard', alongX ? worldBox(cx, base - 0.04, cz, w, 0.08, d * 0.9, 0.4) : worldBox(cx, base - 0.04, cz, w * 0.9, 0.08, d, 0.4));
          break;
        }
        case 'water':
          // Drawn by buildGround (lowered surface + quay edges).
          break;
        case 'bollard': {
          const c = cylinderFace(new CylinderGeometry(Math.min(w, d) * 0.45, Math.min(w, d) * 0.5, o.height, 12), Math.min(w, d) * 0.45, Math.min(w, d) * 0.5, o.height);
          c.translate(cx, o.height / 2, cz);
          add('metal', withColor(c));
          break;
        }
        case 'boat': {
          // Moored launch: hull in the water, small cabin aft.
          const alongZ = d >= w;
          const len = alongZ ? d : w;
          add('hull', alongZ ? worldBox(cx, WATER_Y + 0.25, cz, w, 1.1, len, 2) : worldBox(cx, WATER_Y + 0.25, cz, len, 1.1, d, 2));
          const cab = alongZ ? { x: cx, z: cz + len * 0.18 } : { x: cx + len * 0.18, z: cz };
          add('cab', alongZ ? worldBox(cab.x, WATER_Y + 1.3, cab.z, w * 0.7, 1.0, len * 0.35, 2) : worldBox(cab.x, WATER_Y + 1.3, cab.z, len * 0.35, 1.0, d * 0.7, 2));
          add('window', alongZ ? worldBox(cab.x, WATER_Y + 1.45, cab.z, w * 0.72, 0.35, len * 0.3, 2) : worldBox(cab.x, WATER_Y + 1.45, cab.z, len * 0.3, 0.35, d * 0.72, 2));
          break;
        }
        case 'ship': {
          // Freighter on the horizon: hull, superstructure aft, a few lit windows.
          add('shipHull', worldBox(cx, WATER_Y + o.height * 0.25, cz, w, o.height * 0.6, d, 8, 0.01));
          const sx = o.maxX - w * 0.12;
          add('shipHull', worldBox(sx, o.height * 0.75, cz, w * 0.14, o.height * 0.55, d * 0.8, 8, 0.01));
          for (let k = 0; k < 3; k++) add('windowLit', worldBox(sx, o.height * (0.62 + k * 0.12), cz - d * 0.41, w * 0.12, 0.35, 0.05, 2, 0.01));
          for (let k = 0; k < 4; k++) add('shipHull', worldBox(o.minX + w * (0.15 + k * 0.17), o.height * 0.62, cz, 0.3, o.height * 0.5, 0.3, 2, 0.01));
          break;
        }
        case 'pole':
          add('metal', worldBox(cx, o.height / 2, cz, 0.14, o.height, 0.14, 2));
          add('metal', worldBox(cx, o.height - 0.05, cz + 0.45, 0.1, 0.1, 0.9, 2));
          add('lampHead', worldBox(cx, o.height - 0.16, cz + 0.85, 0.36, 0.1, 0.22, 2));
          glowSpots.push({ x: cx, y: o.height - 0.22, z: cz + 0.85 });
          poleDetail(add, o);
          break;
      }
    });
    overheadCables(
      (_k, g) => add('cableSpan', g),
      this.level.obstacles.filter((o) => o.kind === 'pole'),
      [...this.level.obstacles.filter((o) => o.kind !== 'pole' && o.kind !== 'water'), ...(this.level.roofs ?? [])],
    );
    this.buildInterior(add, tubes);
    for (const r of this.level.roofs ?? []) {
      const rw = r.maxX - r.minX + 0.5;
      const rd = r.maxZ - r.minZ + 0.5;
      add('roof', worldBox((r.minX + r.maxX) / 2, r.height - 0.15, (r.minZ + r.maxZ) / 2, rw, 0.3, rd, 4, 0.01));
    }

    const t = this.textures;
    const exitTex = this.texture(exitSignTexture());
    const std = (name: string, p: ConstructorParameters<typeof MeshStandardMaterial>[0]) => new MeshStandardMaterial({ name, vertexColors: true, ...p });
    const materials: Record<string, Material> = {
      concrete: std('concrete', { map: t.concrete.map, normalMap: t.concrete.normal, roughnessMap: t.concrete.roughness, color: '#9a9a96', roughness: 1 }),
      building: std('building', { map: t.concrete.map, normalMap: t.concrete.normal, roughnessMap: t.concrete.roughness, color: '#6c6f72', roughness: 1 }),
      trim: std('trim', { color: '#3a3c3e', roughness: 0.8, metalness: 0.2 }),
      door: std('door', { color: '#2c3034', roughness: 0.55, metalness: 0.6 }),
      window: std('window', { color: '#11151a', roughness: 0.15, metalness: 0.4 }),
      windowLit: std('windowLit', { color: '#1d1a14', emissive: '#c98a45', emissiveIntensity: 0.55, roughness: 0.3 }),
      crate: std('crate', { map: t.planks.map, normalMap: t.planks.normal, roughnessMap: t.planks.roughness, roughness: 1 }),
      vehicle: std('vehicle', { normalMap: t.corrugated.normal, color: '#4a4e40', roughness: 0.7, metalness: 0.3 }),
      cab: std('cab', { color: '#3d4136', roughness: 0.5, metalness: 0.5 }),
      rubber: std('rubber', { color: '#161718', roughness: 0.95 }),
      metal: std('metal', { color: '#45484b', roughness: 0.5, metalness: 0.8 }),
      steelDark: std('steelDark', { color: '#26292b', roughness: 0.6, metalness: 0.7 }),
      cable: std('cable', { color: '#121314', roughness: 0.75 }),
      cableSpan: std('cableSpan', { color: '#121314', roughness: 0.75 }),
      // Fluorescent tubes switched off for the night (one failing tube flickers, see AmbientFx).
      tubeOff: std('tubeOff', { color: '#8d9599', emissive: '#cfe6f2', emissiveIntensity: 0.04, roughness: 0.3 }),
      exitSign: std('exitSign', { map: exitTex, color: '#ffffff', emissive: '#ffffff', emissiveMap: exitTex, emissiveIntensity: 1.6, roughness: 0.4 }),
      bin: std('bin', { normalMap: t.corrugated.normal, roughnessMap: t.corrugated.roughness, color: '#34403a', roughness: 0.9, metalness: 0.4 }),
      lampHead: std('lampHead', { color: '#2a2a28', emissive: '#ffbf78', emissiveIntensity: 2.2, roughness: 0.4 }),
      shell: std('shell', { normalMap: t.corrugated.normal, roughnessMap: t.corrugated.roughness, color: '#56606a', roughness: 0.9, metalness: 0.35 }),
      shelf: std('shelf', { color: '#3b3f44', roughness: 0.7, metalness: 0.5 }),
      // Thin wires: blended (not alpha-tested) so the mesh still reads at a distance as a haze.
      fence: std('fence', { map: this.texture(chainLinkTexture()), transparent: true, alphaTest: 0.02, depthWrite: false, side: DoubleSide, color: '#9aa0a4', roughness: 0.5, metalness: 0.6 }),
      pipe: std('pipe', { color: '#5e4a3a', roughness: 0.6, metalness: 0.6 }),
      hazard: std('hazard', { color: '#9a7a2c', roughness: 0.7 }),
      hull: std('hull', { color: '#2b3338', roughness: 0.6, metalness: 0.3 }),
      shipHull: std('shipHull', { color: '#20262b', roughness: 0.8, metalness: 0.2 }),
      roof: std('roof', { normalMap: t.corrugated.normal, roughnessMap: t.corrugated.roughness, color: '#3d4349', roughness: 0.9, metalness: 0.3 }),
    };
    CONTAINER_TINTS.forEach((c, i) => {
      materials[`container${i}`] = std(`container${i}`, { normalMap: t.corrugated.normal, roughnessMap: t.corrugated.roughness, color: c, roughness: 1, metalness: 0.35 });
    });

    // Procedural rust streaks, damp stains and grime (realism pass, shader-only).
    const weather = (key: string, o: Parameters<typeof applyWeathering>[1]) => {
      const m = materials[key];
      if (m instanceof MeshStandardMaterial && groups.has(key)) applyWeathering(m, o);
    };
    CONTAINER_TINTS.forEach((_, i) => weather(`container${i}`, { color: '#5b3220', amount: 0.55, grime: 0.6, tier: 2.6, seed: i, edge: { width: 0.05, color: '#5f5d58', metal: true } }));
    weather('shell', { color: '#4e3a2c', amount: 0.35, grime: 0.7, tier: 6.5, seed: 4, edge: { width: 0.035, color: '#6a6c6c', metal: true } });
    weather('roof', { color: '#4a3324', amount: 0.4, grime: 0, tier: 50, seed: 5 });
    weather('bin', { color: '#4f3323', amount: 0.45, grime: 0.5, tier: 1.4, seed: 6, edge: { width: 0.04, color: '#555350', metal: true } });
    weather('pipe', { color: '#5a3422', amount: 0.5, grime: 0, tier: 1, seed: 7, edge: { width: 0.03, color: '#6f6a62', metal: true } });
    weather('vehicle', { color: '#4a3527', amount: 0.25, grime: 0.8, tier: 3, seed: 8, edge: { width: 0.04, color: '#5c5b57', metal: true } });
    weather('concrete', { color: '#3a3b38', amount: 0.4, grime: 0.8, tier: 3, seed: 9, edge: { width: 0.05, color: '#8c8880', metal: false }, cracks: 0.35 });
    weather('metal', { color: '#4d3121', amount: 0.3, grime: 0.4, tier: 2.2, seed: 11, edge: { width: 0.025, color: '#7e807d', metal: true } });
    weather('steelDark', { color: '#45291b', amount: 0.35, grime: 0.3, tier: 1.3, seed: 12, edge: { width: 0.018, color: '#6a6c6a', metal: true } });
    weather('building', { color: '#34363a', amount: 0.45, grime: 0.8, tier: 3.5, seed: 10 , edge: { width: 0.05, color: '#86837c', metal: false }, cracks: 0.3 });

    const span = materials.cableSpan;
    if (span instanceof MeshStandardMaterial) {
      // Overhead cables sway gently in the wind: displacement grows toward
      // mid-span (tube UV.x runs 0…1 along the cable).
      const time = this.cableTime;
      span.onBeforeCompile = (shader) => {
        shader.uniforms.uCableTime = time;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uCableTime;')
          .replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\nfloat tbSpan = sin( 3.14159 * uv.x );\ntransformed += vec3( sin( uCableTime * 0.9 + position.x * 0.21 ), 0.0, cos( uCableTime * 0.75 + position.z * 0.17 ) ) * 0.045 * tbSpan;',
          );
      };
      span.customProgramCacheKey = () => 'tb-cable-sway';
    }

    for (const [key, list] of groups) {
      const merged = mergeGeometries(list);
      for (const g of list) g.dispose();
      if (!merged) continue;
      const mesh = new Mesh(merged, materials[key]);
      mesh.name = `obstacles:${key}`;
      // Emissive strips, alpha-tested fences and the distant ship cast no shadows.
      const noShadow = key === 'lampHead' || key === 'windowLit' || key === 'fence' || key === 'shipHull' || key === 'cableSpan' || key === 'exitSign';
      mesh.castShadow = !noShadow;
      mesh.receiveShadow = true;
      this.root.add(mesh);
    }
    for (const [key, m] of Object.entries(materials)) if (!groups.has(key)) m.dispose();

    // Ambient effects: steam (warm near lamps), fans, sparks, the failing tube.
    const lamps = this.lampHeads();
    const warmth = (x: number, z: number) => Math.max(0, Math.min(1, 1 - Math.min(...lamps.map((l) => Math.hypot(l.x - x, l.z - z)), 99) / 8));
    const wind = { x: 0.8, z: 0.35 };
    this.sounds = {
      lamps: lamps.map((l) => ({ x: l.x, y: l.y, z: l.z })),
      steam: anchors.steam.map((a) => ({ x: a.x, y: a.y, z: a.z })),
      fans: anchors.fans.map((a) => ({ x: a.x, y: a.y, z: a.z })),
      sparks: anchors.sparks.map((a, i) => ({ x: a.x, y: a.y, z: a.z, offset: sparkOffset(i) })),
      tubes: tubes.map((t) => ({ x: t.x, y: t.y, z: t.z })),
      water: this.level.obstacles.filter((o) => o.kind === 'water'),
      roofs: this.level.roofs ?? [],
      doors: (this.level.doors ?? []).map((d) => ({ id: d.id, x: (d.minX + d.maxX) / 2, z: (d.minZ + d.maxZ) / 2 })),
    };
    this.ambient = new AmbientFx({
      steam: anchors.steam.map((a) => ({ x: a.x, y: a.y, z: a.z, dirX: a.nx * 0.6 + wind.x * 0.5, dirZ: a.nz * 0.6 + wind.z * 0.5, warm: warmth(a.x, a.z), size: a.size })),
      sparks: anchors.sparks,
      fans: anchors.fans,
      tubes,
    });
    this.root.add(this.ambient.root);

    // Light pools under the lamps are baked into the ground (groundBake.ts).
    const glowTex = this.texture(radialTexture(128, 0, 1));
    // Soft beams under the lamp heads and a small halo on each head (subtle; no bloom pass).
    const beamMat = createBeamMaterial('#ffb36b', 0.065, FOG_DENSITY);
    const haloMat = new SpriteMaterial({ name: 'lampHalo', map: glowTex, color: '#ffc58a', transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false, fog: true });
    this.extraMaterials.push(haloMat);
    for (const s of glowSpots) {
      const beam = new Mesh(createBeamGeometry(s.y), beamMat);
      beam.position.set(s.x, s.y, s.z);
      beam.renderOrder = 3;
      beam.name = 'lampBeam';
      this.root.add(beam);
      const halo = new Sprite(haloMat);
      halo.position.set(s.x, s.y + 0.02, s.z);
      halo.scale.setScalar(1.3);
      halo.renderOrder = 3;
      this.root.add(halo);
    }
  }

  /**
   * Roofed interiors at night: rows of fluorescent fixtures hung from the
   * roof (switched off; one failing tube flickers without casting light, so
   * the stealth light model stays truthful) and green emergency exit signs
   * over the openings.
   */
  private buildInterior(add: (key: string, g: BufferGeometry) => void, tubes: FlickerTube[]): void {
    let fixture = 0;
    for (const r of this.level.roofs ?? []) {
      const w = r.maxX - r.minX;
      const d = r.maxZ - r.minZ;
      const alongX = w >= d;
      const y = r.height - 1.6;
      const rows = Math.max(1, Math.round((alongX ? d : w) / 5));
      const perRow = Math.max(1, Math.round((alongX ? w : d) / 4.5));
      for (let i = 0; i < rows; i++) {
        for (let k = 0; k < perRow; k++) {
          const a = ((k + 0.5) / perRow - 0.5) * (alongX ? w : d) * 0.9;
          const b = ((i + 0.5) / rows - 0.5) * (alongX ? d : w) * 0.9;
          const x = (r.minX + r.maxX) / 2 + (alongX ? a : b);
          const z = (r.minZ + r.maxZ) / 2 + (alongX ? b : a);
          add('steelDark', worldBox(x, y + 0.06, z, alongX ? 1.4 : 0.2, 0.07, alongX ? 0.2 : 1.4, 2));
          for (const s of [-0.55, 0.55]) {
            const hx = x + (alongX ? s : 0);
            const hz = z + (alongX ? 0 : s);
            add('metal', rod(new Vector3(hx, y + 0.1, hz), new Vector3(hx, r.height - 0.3, hz), 0.006, 4));
          }
          // The fourth fixture has a failing tube.
          if (fixture++ === 3) tubes.push({ x, y: y - 0.01, z, alongX, length: 1.25 });
          else add('tubeOff', worldBox(x, y - 0.01, z, alongX ? 1.25 : 0.045, 0.045, alongX ? 0.045 : 1.25, 2));
        }
      }
      // Exit signs over openings (shell lintels inside this roof).
      for (const o of this.level.obstacles) {
        if (o.kind !== 'shell' || !o.base || o.base > 4) continue;
        const cx = (o.minX + o.maxX) / 2;
        const cz = (o.minZ + o.maxZ) / 2;
        if (cx < r.minX - 0.5 || cx > r.maxX + 0.5 || cz < r.minZ - 0.5 || cz > r.maxZ + 0.5) continue;
        const lintelAlongX = o.maxX - o.minX >= o.maxZ - o.minZ;
        // Inside = toward the roof centre.
        const inX = Math.sign((r.minX + r.maxX) / 2 - cx);
        const inZ = Math.sign((r.minZ + r.maxZ) / 2 - cz);
        const sy = o.base - 0.2;
        const sx = lintelAlongX ? cx : cx + inX * 0.32;
        const sz = lintelAlongX ? cz + inZ * 0.32 : cz;
        add('steelDark', worldBox(sx, sy, sz, lintelAlongX ? 0.42 : 0.08, 0.2, lintelAlongX ? 0.08 : 0.42, 2));
        const face = new PlaneGeometry(0.36, 0.15);
        if (lintelAlongX) face.rotateY(inZ > 0 ? 0 : Math.PI);
        else face.rotateY(inX > 0 ? Math.PI / 2 : -Math.PI / 2);
        face.translate(sx + (lintelAlongX ? 0 : inX * 0.045), sy, sz + (lintelAlongX ? inZ * 0.045 : 0));
        add('exitSign', withColor(face));
      }
    }
  }

  private buildDecals(): void {
    const atlas = createDecalAtlas();
    if (!atlas) return;
    this.texture(atlas);
    const decals = placeDecals(this.level.obstacles, this.level.bounds);
    if (decals.length) this.root.add(createDecalMesh(decals, atlas));
  }

  private skyOptions(): SkyOptions {
    return {
      zenith: SKY_ZENITH,
      horizon: SKY_HORIZON,
      ground: FOG_COLOR,
      glow: '#2a2622',
      moonColor: '#e4e8ee',
      moonDirection: MOON_DIRECTION,
      radius: 220,
    };
  }

  private buildSky(): void {
    const { mesh, material } = createSky(this.skyOptions());
    this.skyMaterial = material;
    mesh.userData.noAo = true;
    this.root.add(mesh);
    if (this.level.lamps.length) {
      const dust = createDustMotes(this.lampHeads());
      this.dust = dust.material;
      this.root.add(dust.points);
    }
  }

  /** Drawing-buffer height and vertical projection scale, for point sizes. */
  setViewport(heightPx: number, projectionY: number): void {
    if (this.dust) this.dust.uniforms.uScale.value = heightPx * 0.5 * projectionY * 0.014;
    this.ambient?.setViewport(heightPx * 0.5 * projectionY);
  }

  /**
   * A scene holding only the night sky, for the environment map (reflections
   * and image-based light). Replaces the studio room used before: metal and
   * puddles now mirror this sky and moon. The caller disposes it after use.
   */
  environmentScene(): { scene: Scene; dispose(): void } {
    const { mesh, material } = createSky(this.skyOptions());
    const scene = new Scene();
    scene.add(mesh);
    return {
      scene,
      dispose: () => {
        mesh.geometry.dispose();
        material.dispose();
      },
    };
  }

  private buildLights(): WorldLights {
    const hemi = new HemisphereLight('#8796ad', '#2b2723', 1.15);
    this.root.add(hemi);
    const moon = new DirectionalLight('#c3cee0', 1.7);
    const b = this.level.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const half = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 4;
    moon.position.set(cx + MOON_DIRECTION.x * 44, MOON_DIRECTION.y * 44, cz + MOON_DIRECTION.z * 44);
    moon.target.position.set(cx, 0, cz);
    moon.castShadow = true;
    const cam = moon.shadow.camera;
    cam.left = cam.bottom = -half;
    cam.right = cam.top = half;
    cam.near = 1;
    cam.far = 90;
    moon.shadow.bias = -0.0006;
    moon.shadow.normalBias = 0.04;
    this.root.add(moon, moon.target);

    for (const l of this.level.lamps) {
      const p = new PointLight(LAMP_COLOR, 9, 13, 2);
      p.position.set(l.x, LAMP_HEAD_Y, l.z + LAMP_HEAD_DZ);
      this.lampLights.push(p);
      this.root.add(p);
    }
    return { hemi, moon, lamps: this.lampLights };
  }

  private buildExtraction(): MeshBasicMaterial {
    const tex: CanvasTexture = this.texture(zoneTexture());
    const mat = new MeshBasicMaterial({ name: 'extraction', map: tex, transparent: true, opacity: 0.35, depthWrite: false });
    for (const e of [this.level.extraction, ...(this.level.exits ?? [])]) {
      const g = new PlaneGeometry(e.maxX - e.minX, e.maxZ - e.minZ);
      g.rotateX(-Math.PI / 2);
      const zone = new Mesh(g, mat);
      zone.position.set((e.minX + e.maxX) / 2, 0.03, (e.minZ + e.maxZ) / 2);
      zone.renderOrder = 2;
      zone.name = 'Extraction';
      this.root.add(zone);
    }

    // Body hiding spots: a faint dashed circle on the ground.
    const spots = this.level.hideSpots ?? [];
    if (spots.length) {
      const spotMat = new MeshBasicMaterial({ name: 'hideSpot', map: this.texture(spotTexture()), transparent: true, opacity: 0.4, depthWrite: false });
      const spotGeo = new PlaneGeometry(2, 2);
      spotGeo.rotateX(-Math.PI / 2);
      for (const h of spots) {
        const m = new Mesh(spotGeo, spotMat);
        m.position.set(h.x, 0.03, h.z);
        m.scale.setScalar(h.radius);
        m.renderOrder = 2;
        m.name = 'HideSpot';
        this.root.add(m);
      }
    }
    return mat;
  }

  /** Roll-up shutters in their openings, with a keypad light (red → green). */
  private buildDoors(): void {
    const doors = this.level.doors ?? [];
    if (!doors.length) return;
    const t = this.textures;
    const shutterMat = new MeshStandardMaterial({ name: 'shutter', normalMap: t.corrugated.normal, roughnessMap: t.corrugated.roughness, color: '#6d7276', roughness: 0.8, metalness: 0.5 });
    this.keypadLocked = new MeshBasicMaterial({ name: 'keypadLocked', color: '#b8483a' });
    this.keypadOpen = new MeshBasicMaterial({ name: 'keypadOpen', color: '#7fae6a' });
    this.extraMaterials.push(shutterMat, this.keypadLocked, this.keypadOpen);
    for (const d of doors) {
      const w = d.maxX - d.minX;
      const depth = d.maxZ - d.minZ;
      const alongX = w >= depth;
      // Slats rotated so the corrugation runs horizontally.
      const g = new BoxGeometry(alongX ? w : depth * 0.6, d.height, alongX ? depth * 0.6 : w);
      g.translate(0, -d.height / 2, 0);
      const shutter = new Group();
      shutter.position.set((d.minX + d.maxX) / 2, d.height, (d.minZ + d.maxZ) / 2);
      const mesh = new Mesh(g, shutterMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      shutter.add(mesh);
      // Keypad beside the opening, on both faces.
      const kg = new BoxGeometry(alongX ? 0.16 : depth + 0.08, 0.22, alongX ? depth + 0.08 : 0.16);
      const keypad = new Mesh(kg, this.keypadLocked);
      keypad.position.set(alongX ? d.maxX + 0.35 : (d.minX + d.maxX) / 2, 1.35, alongX ? (d.minZ + d.maxZ) / 2 : d.maxZ + 0.35);
      shutter.name = `door:${d.id}`;
      this.root.add(shutter, keypad);
      this.doors.push({ id: d.id, shutter, keypad, open: 0 });
    }
  }

  /** Intel: a folder on the surface below it and a small amber marker above. */
  private buildIntel(): void {
    const items = this.level.intel ?? [];
    if (!items.length) return;
    const folderMat = new MeshStandardMaterial({ name: 'intelFolder', color: '#b9ab86', roughness: 0.85 });
    const markerMat = new MeshBasicMaterial({ name: 'intelMarker', color: '#e8ad52', transparent: true, opacity: 0.9 });
    this.extraMaterials.push(folderMat, markerMat);
    const folderGeo = new BoxGeometry(0.34, 0.035, 0.25);
    const markerGeo = new OctahedronGeometry(0.11);
    for (const it of items) {
      const under = this.level.obstacles.find((o) => o.height < 1.6 && !o.base && pointInRect(it.x, it.z, o));
      const top = under ? under.height : 0;
      const root = new Group();
      root.name = `intel:${it.id}`;
      const folder = new Mesh(folderGeo, folderMat);
      folder.position.set(it.x, top + 0.02, it.z);
      folder.rotation.y = (it.x * 7 + it.z * 3) % 1.2;
      folder.castShadow = true;
      const marker = new Mesh(markerGeo, markerMat);
      const baseY = top + 0.55;
      marker.position.set(it.x, baseY, it.z);
      root.add(folder, marker);
      this.root.add(root);
      this.intel.push({ id: it.id, root, marker, baseY });
    }
  }

  /** Floor markings at each labelled routine stop, shown once intel reveals the routine. */
  private buildRoutineMarkers(): void {
    let tex: CanvasTexture | null = null;
    let mat: MeshBasicMaterial | null = null;
    const geo = new PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    for (const npc of this.level.npcs) {
      const stops = npc.patrol.filter((p) => p.label);
      if (!stops.length) continue;
      tex ??= this.texture(spotTexture());
      mat ??= new MeshBasicMaterial({ name: 'routineStop', map: tex, color: '#ffd9a0', transparent: true, opacity: 0.55, depthWrite: false });
      const group = new Group();
      group.name = `routine:${npc.id}`;
      group.visible = false;
      for (const p of stops) {
        const m = new Mesh(geo, mat);
        m.position.set(p.x, 0.035, p.z);
        m.scale.setScalar(0.85);
        m.renderOrder = 2;
        group.add(m);
      }
      this.root.add(group);
      this.routineMarkers.set(npc.id, group);
    }
    if (!mat) geo.dispose();
  }
}
