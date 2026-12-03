import {
  AdditiveBlending,
  BackSide,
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
  PlaneGeometry,
  PointLight,
  RepeatWrapping,
  SphereGeometry,
  type Material,
  type Scene,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LevelDefinition, Obstacle } from '../../game/mission/level';
import { createMissionTextures, radialTexture, spotTexture, zoneTexture, type MissionTextures } from './missionTextures';

/** Muted container paints (rust, olive, slate). */
const CONTAINER_TINTS = ['#6a3d2e', '#46563f', '#3f4b5a'];
const SKY_ZENITH = new Color('#0b0f16');
const SKY_HORIZON = new Color('#3b4250');
export const FOG_COLOR = new Color('#262b33');

/**
 * Box with world-space UVs (texture density independent of size) and a
 * vertex-colour gradient that darkens the base of walls: a cheap ambient
 * occlusion that also reads well on LOW quality without shadow maps.
 */
function worldBox(cx: number, cy: number, cz: number, w: number, h: number, d: number, tile: number, aoHeight = 1.4): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  g.translate(cx, cy, cz);
  const pos = g.attributes.position as BufferAttribute;
  const nrm = g.attributes.normal as BufferAttribute;
  const uv = g.attributes.uv as BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    if (ny > 0.5) uv.setXY(i, x / tile, z / tile);
    else if (nx > 0.5) uv.setXY(i, z / tile, y / tile);
    else uv.setXY(i, x / tile, y / tile);
    const ao = ny > 0.5 && nrm.getY(i) > 0 ? 1 : 0.42 + 0.58 * Math.min(1, y / aoHeight);
    colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = ao;
  }
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return g;
}

function obstacleBox(o: Obstacle, tile: number, inset = 0): BufferGeometry {
  const w = o.maxX - o.minX - inset * 2;
  const d = o.maxZ - o.minZ - inset * 2;
  return worldBox((o.minX + o.maxX) / 2, o.height / 2, (o.minZ + o.maxZ) / 2, w, o.height, d, tile, Math.min(1.6, o.height));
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

  constructor(scene: Scene, private readonly level: LevelDefinition, textureSize: number) {
    this.root.name = 'MissionWorld';
    this.textures = createMissionTextures(textureSize);
    for (const t of this.textures.all()) {
      t.wrapS = t.wrapT = RepeatWrapping;
      this.ownedTextures.push(t);
    }
    scene.background = SKY_HORIZON.clone().lerp(FOG_COLOR, 0.5);
    scene.fog = new FogExp2(FOG_COLOR.getHex(), 0.024);

    this.buildGround();
    this.buildObstacles();
    this.buildSky();
    this.lights = this.buildLights();
    this.extractionMaterial = this.buildExtraction();
    scene.add(this.root);
  }

  /** Number of real point lights for the quality level (glows always show). */
  setLampLightCount(count: number): void {
    this.lampLights.forEach((l, i) => (l.visible = i < count));
  }

  dispose(): void {
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    this.root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      geometries.add(m.geometry);
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) materials.add(mat);
    });
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
    this.lights.moon.shadow.map?.dispose();
    this.lights.moon.dispose();
    this.root.removeFromParent();
  }

  private texture<T extends Texture>(t: T): T {
    this.ownedTextures.push(t);
    return t;
  }

  private buildGround(): void {
    const b = this.level.bounds;
    const w = b.maxX - b.minX + 40;
    const d = b.maxZ - b.minZ + 40;
    const g = new PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv as BufferAttribute;
    const pos = g.attributes.position as BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 6, pos.getZ(i) / 6);
    const t = this.textures.asphalt;
    const ground = new Mesh(
      g,
      new MeshStandardMaterial({ name: 'ground', map: t.map, normalMap: t.normal, roughnessMap: t.roughness, roughness: 1, metalness: 0, color: '#8a8b8c' }),
    );
    ground.receiveShadow = true;
    ground.name = 'Ground';
    this.root.add(ground);

    // Painted walkway lines for scale and orientation.
    const lines: BufferGeometry[] = [];
    for (let z = b.minZ + 6; z < b.maxZ; z += 12) lines.push(worldBox(0, 0.006, z, b.maxX - b.minX - 4, 0.012, 0.12, 4));
    const lineMesh = new Mesh(mergeGeometries(lines)!, new MeshStandardMaterial({ name: 'paint', color: '#8c8466', roughness: 0.8 }));
    for (const l of lines) l.dispose();
    lineMesh.receiveShadow = true;
    this.root.add(lineMesh);
  }

  private buildObstacles(): void {
    const groups = new Map<string, BufferGeometry[]>();
    const add = (key: string, g: BufferGeometry) => {
      const list = groups.get(key) ?? [];
      list.push(g);
      groups.set(key, list);
    };
    const glowSpots: Array<{ x: number; z: number }> = [];
    this.level.obstacles.forEach((o, index) => {
      const cx = (o.minX + o.maxX) / 2;
      const cz = (o.minZ + o.maxZ) / 2;
      const w = o.maxX - o.minX;
      const d = o.maxZ - o.minZ;
      switch (o.kind) {
        case 'wall':
          add('concrete', obstacleBox(o, 3));
          add('trim', worldBox(cx, o.height + 0.06, cz, w + 0.1, 0.12, d + 0.1, 2));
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
          }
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
          break;
        }
        case 'pole':
          add('metal', worldBox(cx, o.height / 2, cz, 0.14, o.height, 0.14, 2));
          add('metal', worldBox(cx, o.height - 0.05, cz + 0.45, 0.1, 0.1, 0.9, 2));
          add('lampHead', worldBox(cx, o.height - 0.16, cz + 0.85, 0.36, 0.1, 0.22, 2));
          glowSpots.push({ x: cx, z: cz + 0.85 });
          break;
      }
    });

    const t = this.textures;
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
      bin: std('bin', { normalMap: t.corrugated.normal, roughnessMap: t.corrugated.roughness, color: '#34403a', roughness: 0.9, metalness: 0.4 }),
      lampHead: std('lampHead', { color: '#2a2a28', emissive: '#ffbf78', emissiveIntensity: 2.2, roughness: 0.4 }),
    };
    CONTAINER_TINTS.forEach((c, i) => {
      materials[`container${i}`] = std(`container${i}`, { normalMap: t.corrugated.normal, roughnessMap: t.corrugated.roughness, color: c, roughness: 1, metalness: 0.35 });
    });

    for (const [key, list] of groups) {
      const merged = mergeGeometries(list);
      for (const g of list) g.dispose();
      if (!merged) continue;
      const mesh = new Mesh(merged, materials[key]);
      mesh.name = `obstacles:${key}`;
      const emissiveOnly = key === 'lampHead' || key === 'windowLit';
      mesh.castShadow = !emissiveOnly;
      mesh.receiveShadow = true;
      this.root.add(mesh);
    }
    for (const [key, m] of Object.entries(materials)) if (!groups.has(key)) m.dispose();

    // Warm light pools under lamps (additive decals; real lights are optional).
    const glowTex = this.texture(radialTexture(128, 0, 1));
    const glowMat = new MeshBasicMaterial({ name: 'lampGlow', map: glowTex, color: '#ffb066', transparent: true, opacity: 0.32, blending: AdditiveBlending, depthWrite: false, fog: true });
    const glowGeo = new PlaneGeometry(9, 9);
    glowGeo.rotateX(-Math.PI / 2);
    for (const s of glowSpots) {
      const glow = new Mesh(glowGeo, glowMat);
      glow.position.set(s.x, 0.02, s.z);
      glow.renderOrder = 1;
      this.root.add(glow);
    }
  }

  private buildSky(): void {
    const g = new SphereGeometry(220, 24, 12);
    const pos = g.attributes.position as BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new Color();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, pos.getY(i) / 220);
      c.copy(SKY_HORIZON).lerp(SKY_ZENITH, Math.pow(t, 0.6));
      colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new Float32BufferAttribute(colors, 3));
    const sky = new Mesh(g, new MeshBasicMaterial({ name: 'sky', vertexColors: true, side: BackSide, fog: false, depthWrite: false }));
    sky.name = 'Sky';
    sky.renderOrder = -1;
    sky.frustumCulled = false;
    this.root.add(sky);
  }

  private buildLights(): WorldLights {
    const hemi = new HemisphereLight('#8796ad', '#2b2723', 1.15);
    this.root.add(hemi);
    const moon = new DirectionalLight('#c3cee0', 1.7);
    const b = this.level.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const half = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 4;
    moon.position.set(cx - 22, 34, cz - 14);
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
      const p = new PointLight('#ffb36b', 9, 13, 2);
      p.position.set(l.x, 3.9, l.z + 0.85);
      this.lampLights.push(p);
      this.root.add(p);
    }
    return { hemi, moon, lamps: this.lampLights };
  }

  private buildExtraction(): MeshBasicMaterial {
    const e = this.level.extraction;
    const g = new PlaneGeometry(e.maxX - e.minX, e.maxZ - e.minZ);
    g.rotateX(-Math.PI / 2);
    const tex: CanvasTexture = this.texture(zoneTexture());
    const mat = new MeshBasicMaterial({ name: 'extraction', map: tex, transparent: true, opacity: 0.35, depthWrite: false });
    const zone = new Mesh(g, mat);
    zone.position.set((e.minX + e.maxX) / 2, 0.03, (e.minZ + e.maxZ) / 2);
    zone.renderOrder = 2;
    zone.name = 'Extraction';
    this.root.add(zone);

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
}
