import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Material,
} from 'three';
import type { AssetLibrary } from '../assets/AssetLibrary';
import { GROUP_GROUND, GROUP_WALL, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityPreset } from '../rendering/Quality';
import type { ThemeVisual } from '../rendering/themes';
import {
  boostPadTexture,
  checkerTexture,
  curbTexture,
  liquidTexture,
  planksTexture,
  rockTexture,
  roadTexture,
  terrainDetailTexture,
  wallTexture,
} from '../rendering/textures';
import { clamp, createRng, mod } from '../utils/math';
import { TerrainField, type RoadQuery } from './TerrainField';
import type { TrackLayout } from './TrackLayout';
import type { TrackPath } from './TrackPath';
import type { RampDef, SurfaceType } from './types';

export interface ItemSpot {
  x: number;
  y: number;
  z: number;
}

export interface BuiltTrack {
  group: Group;
  terrain: TerrainField;
  itemSpots: ItemSpot[];
  capsuleSpots: ItemSpot[];
  /** Animated materials (liquid, boost pads). */
  update(time: number): void;
  dispose(): void;
  stats: { triangles: number; decorInstances: number; colliders: number };
}

const v = new Vector3();
const v2 = new Vector3();
const m4 = new Matrix4();
const q = new Quaternion();
const up = new Vector3(0, 1, 0);

/**
 * Builds the render meshes and Rapier colliders of a circuit from its layout.
 * Road surfaces are spline ribbons; the landscape is a trimesh terrain from
 * TerrainField; Meshy props are instanced in spatial chunks for culling.
 */
export class TrackBuilder {
  private readonly group = new Group();
  private readonly disposables: { dispose(): void }[] = [];
  private readonly animated: { update(t: number): void }[] = [];
  private triangles = 0;
  private colliders = 0;
  private decorInstances = 0;
  private readonly terrain: TerrainField;
  private readonly rq: RoadQuery = { dist: 0, halfWidth: 0, roadY: 0, void: false, onShortcut: false };

  constructor(
    private readonly layout: TrackLayout,
    private readonly theme: ThemeVisual,
    private readonly assets: AssetLibrary,
    private readonly physics: PhysicsWorld,
    private readonly quality: QualityPreset,
  ) {
    this.terrain = new TerrainField(layout);
  }

  build(): BuiltTrack {
    const L = this.layout;
    this.buildRoad(L.path, true, 'road', L.def.width);
    for (const sc of L.shortcuts) this.buildRoad(sc.path, false, sc.def.surface ?? 'road', sc.def.width, sc.gap ?? undefined);
    this.buildWalls();
    this.buildTunnels();
    this.buildTerrain();
    this.buildLiquid();
    for (const r of L.def.ramps) this.buildRamp(L.path, L.s(r.at), r);
    for (const g of L.gaps) {
      this.buildRamp(L.path, g.fromS - 9, { at: 0, offset: 0, width: L.path.widthAt(g.fromS) - 1, length: 9, height: g.rampHeight, kick: g.kick, style: 'wood' });
    }
    for (const sc of L.shortcuts) {
      if (sc.gap) this.buildRamp(sc.path, sc.gap.fromS - 8, { at: 0, offset: 0, width: sc.def.width - 1, length: 8, height: sc.gap.rampHeight, kick: sc.gap.kick, style: 'wood' });
    }
    this.buildSurfacePatches();
    this.buildBoostPads();
    this.buildStartLine();
    this.buildDecor();
    const itemSpots = this.itemSpots();
    const capsuleSpots = this.capsuleSpots();
    const group = this.group;
    const disposables = this.disposables;
    const animated = this.animated;
    return {
      group,
      terrain: this.terrain,
      itemSpots,
      capsuleSpots,
      update: (t) => {
        for (const a of animated) a.update(t);
      },
      dispose: () => {
        for (const d of disposables) d.dispose();
        group.clear();
      },
      stats: { triangles: this.triangles, decorInstances: this.decorInstances, colliders: this.colliders },
    };
  }

  // ───────────────────────────── road ─────────────────────────────

  private buildRoad(path: TrackPath, isMain: boolean, surface: SurfaceType, _width: number, gap?: { fromS: number; toS: number }): void {
    const L = this.layout;
    const n = path.count;
    const segs = isMain ? n : n - 1;
    const inGap = (s: number) => (isMain ? L.inGap(s, 0) : gap ? s >= gap.fromS && s <= gap.toS : false);
    const isBridge = (s: number) => isMain && L.isVoid(s) && !L.inGap(s, 0);
    // road: 2 columns (left/right edge); curbs: separate strips
    const roadPos: number[] = [];
    const roadUv: number[] = [];
    const roadIdxRoad: number[] = [];
    const roadIdxBridge: number[] = [];
    const curbPos: number[] = [];
    const curbUv: number[] = [];
    const curbIdx: number[] = [];
    const colRoad: number[] = [];
    const colBridge: number[] = [];
    const colPos: number[] = [];
    let vAcc = 0;
    for (let i = 0; i < n; i++) {
      const s = i * path.spacing;
      const hw = path.width[i]! / 2;
      const lift = isMain ? 0.02 : 0.05;
      for (const lat of [-hw, hw]) {
        path.pointAt(s, lat, v, lift);
        roadPos.push(v.x, v.y, v.z);
        roadUv.push(lat < 0 ? 0 : 1, vAcc);
        colPos.push(v.x, v.y, v.z);
      }
      // curbs (1.4 m strips outside the edges, raised a little)
      for (const [a, b] of [[-hw - 1.4, -hw], [hw, hw + 1.4]] as const) {
        path.pointAt(s, a, v, lift + 0.06);
        curbPos.push(v.x, v.y, v.z);
        curbUv.push(0, vAcc * 2);
        path.pointAt(s, b, v, lift + 0.06);
        curbPos.push(v.x, v.y, v.z);
        curbUv.push(1, vAcc * 2);
      }
      vAcc += path.spacing / (hw * 2);
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n;
      const s = (i + 0.5) * path.spacing;
      if (inGap(s) || (isMain && L.inCrumble(s))) continue;
      const a = i * 2, b = i * 2 + 1, c = j * 2, d = j * 2 + 1;
      const target = isBridge(s) ? roadIdxBridge : roadIdxRoad;
      target.push(a, b, c, b, d, c);
      (isBridge(s) ? colBridge : colRoad).push(a, b, c, b, d, c);
      if (!isBridge(s)) {
        for (const k of [0, 1]) {
          const ca = i * 4 + k * 2, cb = ca + 1, cc = j * 4 + k * 2, cd = cc + 1;
          curbIdx.push(ca, cb, cc, cb, cd, cc);
        }
      }
    }
    const roadMat = new MeshStandardMaterial({ map: roadTexture(this.theme), roughness: 0.85, metalness: 0.0 });
    if (!isMain && surface !== 'road') roadMat.color.set(surface === 'ice' ? '#d8f0ff' : surface === 'sticky' ? '#8a5a3a' : surface === 'bridge' ? '#ffffff' : '#e8d8b8');
    this.addMesh(roadPos, roadUv, roadIdxRoad, roadMat, true);
    if (roadIdxBridge.length) {
      const deck = new MeshStandardMaterial({ map: planksTexture(), roughness: 0.8 });
      this.addMesh(roadPos, roadUv.map((u, k) => (k % 2 ? u * 2 : u * 3)), roadIdxBridge, deck, true);
      this.buildBridgeSupports(path);
    }
    if (curbIdx.length) {
      const curbMat = new MeshStandardMaterial({ map: curbTexture(this.theme), roughness: 0.6 });
      this.addMesh(curbPos, curbUv, curbIdx, curbMat, true);
    }
    // colliders (curbs included in the drivable trimesh via a wider ribbon)
    const wide: number[] = [];
    for (let i = 0; i < n; i++) {
      const s = i * path.spacing;
      const hw = path.width[i]! / 2 + 1.4;
      path.pointAt(s, -hw, v, 0.04);
      wide.push(v.x, v.y, v.z);
      path.pointAt(s, hw, v, 0.04);
      wide.push(v.x, v.y, v.z);
    }
    const surf: SurfaceType = isMain ? 'road' : surface;
    if (colRoad.length) this.addCollider(wide, colRoad, surf);
    if (colBridge.length) this.addCollider(wide, colBridge, 'bridge');
  }

  private buildBridgeSupports(path: TrackPath): void {
    const L = this.layout;
    const wood = new MeshStandardMaterial({ map: planksTexture(), color: '#8a6a4a', roughness: 0.9 });
    const geo = new BufferGeometry();
    const pos: number[] = [];
    const idx: number[] = [];
    const deckIdx: number[] = [];
    // deck thickness skirt + posts every 10 m
    const liquid = L.def.terrain.liquidLevel;
    for (let i = 0; i < path.count; i++) {
      const s = i * path.spacing;
      if (!L.isVoid(s) || L.inGap(s, 0)) continue;
      const hw = path.width[i]! / 2;
      if (i % 5 === 0) {
        for (const lat of [-hw + 0.6, hw - 0.6]) {
          path.pointAt(s, lat, v, 0);
          const base = pos.length / 3;
          const h = v.y - (liquid - 3);
          const x = v.x, y = v.y - 0.1, z = v.z;
          const r = 0.35;
          pos.push(x - r, y, z - r, x + r, y, z - r, x + r, y, z + r, x - r, y, z + r);
          pos.push(x - r, y - h, z - r, x + r, y - h, z - r, x + r, y - h, z + r, x - r, y - h, z + r);
          for (let k = 0; k < 4; k++) {
            const a = base + k, b = base + ((k + 1) % 4), c = base + 4 + k, d = base + 4 + ((k + 1) % 4);
            idx.push(a, c, b, b, c, d);
          }
        }
      }
    }
    void deckIdx;
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new Mesh(geo, wood);
    mesh.castShadow = true;
    this.group.add(mesh);
    this.disposables.push(geo, wood);
    this.triangles += idx.length / 3;
  }

  // ───────────────────────────── walls ─────────────────────────────

  private buildWalls(): void {
    const L = this.layout;
    const path = L.path;
    const mat = new MeshStandardMaterial({ map: wallTexture(this.theme), roughness: 0.7, side: DoubleSide });
    if (this.theme.wall.emissive) {
      mat.emissive = new Color(this.theme.wall.emissive);
      mat.emissiveMap = mat.map;
      mat.emissiveIntensity = 0.9;
    }
    const height = 1.15;
    const thick = 0.5;
    for (const side of [-1, 1]) {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      let run = -1;
      let u = 0;
      for (let i = 0; i <= path.count; i++) {
        const k = i % path.count;
        const s = k * path.spacing;
        const sides = L.wallSides(s);
        const on = (side < 0 ? sides.left : sides.right) || L.isTunnel(s);
        if (!on) { run = -1; continue; }
        const hw = path.width[k]! / 2 + 1.6;
        path.pointAt(s, side * hw, v, -0.2);
        path.pointAt(s, side * (hw + thick), v2, -0.2);
        const base = pos.length / 3;
        // inner bottom, inner top, outer top, outer bottom
        pos.push(v.x, v.y, v.z, v.x, v.y + height, v.z, v2.x, v2.y + height, v2.z, v2.x, v2.y, v2.z);
        uv.push(u, 0, u, 1, u + 0.1, 1, u + 0.1, 0);
        if (run >= 0) {
          const p = run;
          idx.push(p, base, p + 1, p + 1, base, base + 1); // inner face
          idx.push(p + 1, base + 1, p + 2, p + 2, base + 1, base + 2); // top
          idx.push(p + 2, base + 2, p + 3, p + 3, base + 2, base + 3); // outer
          // collider box for this 2 m segment
          const pk = (i - 1 + path.count) % path.count;
          const s0 = pk * path.spacing;
          path.pointAt(s0 + path.spacing / 2, side * (hw + thick / 2), v, 0);
          const yaw = path.headingAt(s0);
          this.physics.addBox(v.x, v.y + 1, v.z, thick / 2 + 0.15, 2.2, path.spacing / 2 + 0.25, yaw, GROUP_WALL);
          this.colliders++;
        }
        run = base;
        u += path.spacing / 3;
      }
      if (idx.length) this.addMesh(pos, uv, idx, mat, false);
    }
  }

  private buildTunnels(): void {
    const L = this.layout;
    const path = L.path;
    const mat = new MeshStandardMaterial({ map: rockTexture(this.theme.wall.a), color: this.theme.id === 'neon' ? '#2a2a44' : '#ffffff', roughness: 0.95, side: DoubleSide });
    const lights = new MeshStandardMaterial({ color: '#ffffff', emissive: new Color(this.theme.id === 'volcano' ? '#ff6a1a' : this.theme.id === 'neon' ? '#ff2bd6' : this.theme.id === 'frozen' ? '#7fd8ff' : '#ffd27a'), emissiveIntensity: 2.2 });
    const segs = 12;
    for (const r of L.def.tunnels) {
      const a = L.s(r.from);
      let b = L.s(r.to);
      if (b < a) b += path.length;
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      const lpos: number[] = [];
      const lidx: number[] = [];
      let ring = 0;
      for (let s = a; s <= b; s += path.spacing) {
        const hw = path.widthAt(s) / 2 + 2.6;
        for (let k = 0; k <= segs; k++) {
          const ang = Math.PI * (k / segs);
          const lat = -Math.cos(ang) * hw;
          const h = Math.sin(ang) * 8.5 + (k === 0 || k === segs ? -0.3 : 0);
          path.pointAt(s, lat, v, h);
          pos.push(v.x, v.y, v.z);
          uv.push(k / 3, s / 6);
        }
        if (ring > 0) {
          const p0 = (ring - 1) * (segs + 1);
          const p1 = ring * (segs + 1);
          for (let k = 0; k < segs; k++) idx.push(p0 + k, p1 + k, p0 + k + 1, p0 + k + 1, p1 + k, p1 + k + 1);
        }
        // ceiling light strip
        const lb = lpos.length / 3;
        path.pointAt(s, -0.6, v, 8.3);
        path.pointAt(s, 0.6, v2, 8.3);
        lpos.push(v.x, v.y, v.z, v2.x, v2.y, v2.z);
        if (ring > 0) lidx.push(lb - 2, lb, lb - 1, lb - 1, lb, lb + 1);
        ring++;
      }
      this.addMesh(pos, uv, idx, mat, false, true);
      this.addMesh(lpos, lpos.map(() => 0).slice(0, (lpos.length / 3) * 2), lidx, lights, false);
    }
  }

  // ───────────────────────────── terrain ─────────────────────────────

  private buildTerrain(): void {
    const L = this.layout;
    const b = L.path.bounds(220);
    const res = this.quality.terrainResolution;
    const nx = Math.ceil((b.maxX - b.minX) / res);
    const nz = Math.ceil((b.maxZ - b.minZ) / res);
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const col = new Float32Array((nx + 1) * (nz + 1) * 3);
    const uv = new Float32Array((nx + 1) * (nz + 1) * 2);
    const t = this.theme.terrain;
    const cLow = new Color(t.low), cMid = new Color(t.mid), cHigh = new Color(t.high), cNear = new Color(t.near);
    const c = new Color();
    const td = L.def.terrain;
    let k = 0;
    for (let iz = 0; iz <= nz; iz++) {
      for (let ix = 0; ix <= nx; ix++) {
        const x = b.minX + ix * res;
        const z = b.minZ + iz * res;
        const h = this.terrain.height(x, z);
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
        uv[k * 2] = x * 0.08; uv[k * 2 + 1] = z * 0.08;
        const rq = this.terrain.road(x, z, this.rq, 60);
        const rel = (h - td.base) / Math.max(4, td.amplitude);
        if (h < td.liquidLevel + 1.2 && td.liquid !== 'none') c.copy(cLow);
        else if (rel > 0.7) c.copy(cMid).lerp(cHigh, clamp((rel - 0.7) / 0.6, 0, 1));
        else c.copy(cLow).lerp(cMid, clamp((rel + 0.4) / 1.1, 0, 1));
        if (rq.dist < rq.halfWidth + 9) c.lerp(cNear, 1 - clamp((rq.dist - rq.halfWidth - 2) / 7, 0, 1));
        const jitter = ((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1) * 0.06;
        col[k * 3] = c.r * (0.97 + jitter); col[k * 3 + 1] = c.g * (0.97 + jitter); col[k * 3 + 2] = c.b * (0.97 + jitter);
        k++;
      }
    }
    const idx = new Uint32Array(nx * nz * 6);
    let p = 0;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * (nx + 1) + ix;
        const bb = a + 1;
        const cc = a + nx + 1;
        const d = cc + 1;
        idx[p++] = a; idx[p++] = cc; idx[p++] = bb;
        idx[p++] = bb; idx[p++] = cc; idx[p++] = d;
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setIndex(new BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const mat = new MeshStandardMaterial({ vertexColors: true, map: terrainDetailTexture(), roughness: 0.95, metalness: 0 });
    const mesh = new Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.disposables.push(geo, mat);
    this.triangles += idx.length / 3;
    this.physics.addTrimesh(pos, idx, 'offroad', GROUP_GROUND);
    this.colliders++;
  }

  private buildLiquid(): void {
    const td = this.layout.def.terrain;
    if (td.liquid === 'none') return;
    const b = this.layout.path.bounds(260);
    const geo = new PlaneGeometry(b.maxX - b.minX, b.maxZ - b.minZ, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const lava = td.liquid === 'lava';
    const mat = new ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        map: { value: liquidTexture(this.theme) },
        deep: { value: new Color(this.theme.liquid.deep) },
        glow: { value: lava ? 1.6 : td.liquid === 'ice' ? 0 : 0.05 },
        flow: { value: td.liquid === 'ice' ? 0 : 1 },
        fogColor: { value: new Color(this.theme.fogColor) },
        fogNear: { value: this.theme.fogNear },
        fogFar: { value: this.theme.fogFar },
      },
      transparent: !lava && td.liquid !== 'chocolate',
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vWorld; varying float vDepth;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          vUv = w.xz * 0.03;
          vec4 mv = viewMatrix * w;
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float time; uniform sampler2D map; uniform vec3 deep; uniform float glow; uniform float flow;
        uniform vec3 fogColor; uniform float fogNear; uniform float fogFar;
        varying vec2 vUv; varying vec3 vWorld; varying float vDepth;
        void main() {
          vec2 uv1 = vUv + vec2(time * 0.012, time * 0.008) * flow;
          vec2 uv2 = vUv * 1.7 - vec2(time * 0.01, -time * 0.014) * flow;
          vec3 a = texture2D(map, uv1).rgb;
          vec3 b = texture2D(map, uv2).rgb;
          vec3 col = mix(a, b, 0.5);
          float ripple = sin(vWorld.x * 0.25 + time * 1.3 * flow) * sin(vWorld.z * 0.21 - time * flow);
          col = mix(deep, col, 0.75 + ripple * 0.12);
          col += col * glow * (0.6 + 0.4 * ripple);
          float f = smoothstep(fogNear, fogFar, vDepth);
          gl_FragColor = vec4(mix(col, fogColor, f), ${lava || td.liquid === 'chocolate' ? '1.0' : '0.86'});
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new Mesh(geo, mat);
    const c = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    mesh.position.set(c, td.liquidLevel, cz);
    this.group.add(mesh);
    this.disposables.push(geo, mat);
    this.animated.push({ update: (t) => (mat.uniforms.time!.value = t) });
  }

  // ───────────────────────────── features ─────────────────────────────

  private buildRamp(path: TrackPath, s0: number, r: RampDef): void {
    const steps = 6;
    const pos: number[] = [];
    const idx: number[] = [];
    const uv: number[] = [];
    // ribbon from s0 to s0+length rising linearly; front lip + sides
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const s = s0 + t * r.length;
      const h = t * r.height;
      for (const side of [-1, 1]) {
        path.pointAt(s, r.offset + (side * r.width) / 2, v, 0.06 + h);
        pos.push(v.x, v.y, v.z);
        uv.push(side < 0 ? 0 : 1, t * 2);
      }
    }
    for (let k = 0; k < steps; k++) {
      const a = k * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    // vertical back face + sides
    const top = steps * 2;
    const base = pos.length / 3;
    for (const side of [-1, 1]) {
      path.pointAt(s0 + r.length, r.offset + (side * r.width) / 2, v, 0.02);
      pos.push(v.x, v.y, v.z);
      uv.push(0, 0);
    }
    idx.push(top, base, top + 1, top + 1, base, base + 1);
    for (const side of [0, 1]) {
      const sb = pos.length / 3;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const s = s0 + t * r.length;
        const lat = r.offset + ((side ? 1 : -1) * r.width) / 2;
        path.pointAt(s, lat, v, 0.02);
        pos.push(v.x, v.y, v.z);
        uv.push(t, 0);
        path.pointAt(s, lat, v, 0.06 + t * r.height);
        pos.push(v.x, v.y, v.z);
        uv.push(t, 1);
      }
      for (let k = 0; k < steps; k++) {
        const a = sb + k * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const style = r.style ?? 'wood';
    const color = style === 'jelly' ? '#ff4fa8' : style === 'metal' ? '#8a93a6' : style === 'rock' ? '#7a6a5a' : style === 'ice' ? '#bfe8ff' : '#ffffff';
    const mat = new MeshStandardMaterial({
      map: style === 'wood' ? planksTexture() : style === 'rock' ? rockTexture('#8a7a6a') : null,
      color,
      roughness: style === 'metal' ? 0.35 : style === 'jelly' ? 0.2 : 0.8,
      metalness: style === 'metal' ? 0.7 : 0,
      side: DoubleSide,
      transparent: style === 'jelly',
      opacity: style === 'jelly' ? 0.85 : 1,
      emissive: new Color(style === 'jelly' ? '#ff2a8a' : '#000000'),
      emissiveIntensity: style === 'jelly' ? 0.35 : 0,
    });
    this.addMesh(pos, uv, idx, mat, true);
    // collider: just the sloped surface
    const cIdx: number[] = [];
    for (let k = 0; k < steps; k++) {
      const a = k * 2;
      cIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const c = this.physics.addTrimesh(new Float32Array(pos.slice(0, (steps + 1) * 6)), new Uint32Array(cIdx), style === 'jelly' ? 'jelly' : 'ramp', GROUP_GROUND);
    this.physics.setKick(c, r.kick ?? 4);
    this.colliders++;
  }

  private buildSurfacePatches(): void {
    const L = this.layout;
    for (const p of L.def.surfaces) {
      const a = L.s(p.from);
      let b = L.s(p.to);
      if (b < a) b += L.path.length;
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      let k = 0;
      for (let s = a; s <= b; s += L.path.spacing) {
        L.path.pointAt(s, p.min, v, 0.07);
        L.path.pointAt(s, p.max, v2, 0.07);
        pos.push(v.x, v.y, v.z, v2.x, v2.y, v2.z);
        uv.push(0, s / 8, (p.max - p.min) / 8, s / 8);
        if (k > 0) {
          const q0 = (k - 1) * 2;
          idx.push(q0, q0 + 1, q0 + 2, q0 + 1, q0 + 3, q0 + 2);
        }
        k++;
      }
      const color = p.type === 'sticky' ? '#5a2e14' : p.type === 'slick' ? '#ffffff' : p.type === 'ice' ? '#d9f3ff' : '#999999';
      const mat = new MeshStandardMaterial({
        color,
        roughness: p.type === 'sticky' ? 0.35 : 0.08,
        metalness: p.type === 'ice' ? 0.2 : 0,
        transparent: true,
        opacity: p.type === 'ice' ? 0.7 : 0.92,
      });
      this.addMesh(pos, uv, idx, mat, true);
      this.addCollider(pos, idx, p.type);
    }
  }

  private buildBoostPads(): void {
    const L = this.layout;
    const tex = boostPadTexture();
    const mat = new MeshStandardMaterial({ map: tex, emissive: new Color('#ff9a00'), emissiveMap: tex, emissiveIntensity: 1.6, roughness: 0.4 });
    this.animated.push({ update: (t) => (tex.offset.y = -t * 1.5) });
    for (const pad of L.def.boostPads) {
      const s0 = L.s(pad.at);
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      const len = 7;
      const w = 4;
      for (let k = 0; k <= 4; k++) {
        const s = s0 + (k / 4) * len;
        L.path.pointAt(s, pad.offset - w / 2, v, 0.09);
        L.path.pointAt(s, pad.offset + w / 2, v2, 0.09);
        pos.push(v.x, v.y, v.z, v2.x, v2.y, v2.z);
        uv.push(0, (k / 4) * 2, 1, (k / 4) * 2);
        if (k > 0) {
          const q0 = (k - 1) * 2;
          idx.push(q0, q0 + 1, q0 + 2, q0 + 1, q0 + 3, q0 + 2);
        }
      }
      this.addMesh(pos, uv, idx, mat, true);
      this.addCollider(pos, idx, 'boost');
    }
  }

  private buildStartLine(): void {
    const path = this.layout.path;
    const hw = path.width[0]! / 2;
    // checkered strip
    const pos: number[] = [];
    const uv: number[] = [];
    for (const s of [-1.2, 1.2]) {
      path.pointAt(s, -hw, v, 0.08);
      path.pointAt(s, hw, v2, 0.08);
      pos.push(v.x, v.y, v.z, v2.x, v2.y, v2.z);
      uv.push(0, s < 0 ? 0 : 1, 1, s < 0 ? 0 : 1);
    }
    const mat = new MeshStandardMaterial({ map: checkerTexture(), roughness: 0.6 });
    this.addMesh(pos, uv, [0, 1, 2, 1, 3, 2], mat, true);
    // grid slot markers
    const markMat = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 });
    for (let i = 0; i < 8; i++) {
      const g = this.layout.gridSlot(i);
      const lat = (i % 2 === 0 ? -1 : 1) * path.widthAt(g.s) * 0.22;
      const mp: number[] = [];
      for (const ds of [1.3, 1.6]) {
        path.pointAt(g.s + ds, lat - 1.1, v, 0.08);
        path.pointAt(g.s + ds, lat + 1.1, v2, 0.08);
        mp.push(v.x, v.y, v.z, v2.x, v2.y, v2.z);
      }
      this.addMesh(mp, [0, 0, 1, 0, 0, 1, 1, 1], [0, 1, 2, 1, 3, 2], markMat, true);
    }
    // gantry: two pillars + banner
    const g = new Group();
    const pillarMat = new MeshStandardMaterial({ color: this.theme.curb[0], roughness: 0.4, metalness: 0.3 });
    const bannerMat = new MeshStandardMaterial({ map: checkerTexture(), roughness: 0.5, side: DoubleSide });
    const glow = new MeshStandardMaterial({ color: '#ffffff', emissive: new Color(this.theme.curb[0]), emissiveIntensity: 1.4 });
    const p0 = path.pointAt(0, -hw - 2.5, new Vector3(), 0);
    const p1 = path.pointAt(0, hw + 2.5, new Vector3(), 0);
    const pillarGeo = new BufferGeometry();
    void pillarGeo;
    for (const p of [p0, p1]) {
      const pillar = new Mesh(boxGeo(1.2, 9, 1.2), pillarMat);
      pillar.position.set(p.x, p.y + 4.5, p.z);
      pillar.castShadow = true;
      g.add(pillar);
      this.physics.addCylinder(p.x, p.y + 4.5, p.z, 0.8, 4.5, GROUP_WALL);
      this.colliders++;
    }
    const mid = p0.clone().lerp(p1, 0.5);
    const span = p0.distanceTo(p1);
    const banner = new Mesh(boxGeo(span, 2.2, 0.4), bannerMat);
    banner.position.set(mid.x, mid.y + 8.4, mid.z);
    banner.rotation.y = path.headingAt(0) + Math.PI / 2;
    banner.castShadow = true;
    const strip = new Mesh(boxGeo(span, 0.25, 0.5), glow);
    strip.position.set(mid.x, mid.y + 7.15, mid.z);
    strip.rotation.y = banner.rotation.y;
    g.add(banner, strip);
    this.group.add(g);
  }

  // ───────────────────────────── decoration ─────────────────────────────

  private buildDecor(): void {
    const L = this.layout;
    const rand = createRng(L.def.id.length * 7919 + 13);
    const density = this.quality.decorDensity;
    const placed: { x: number; z: number; r: number }[] = [];
    const byAsset = new Map<string, Matrix4[]>();
    const td = L.def.terrain;
    for (const rule of L.def.decor) {
      const size = this.assets.size(rule.asset);
      const footprint = Math.max(size.x, size.z) * 0.5;
      const count = Math.max(rule.count === 1 ? 1 : 2, Math.round(rule.count * density));
      let made = 0;
      for (let attempt = 0; attempt < count * 12 && made < count; attempt++) {
        let s = rand() * L.path.length;
        if (rule.range) {
          const a = L.s(rule.range.from);
          let b = L.s(rule.range.to);
          if (b < a) b += L.path.length;
          s = mod(a + rand() * (b - a), L.path.length);
        }
        const side = rand() < 0.5 ? -1 : 1;
        const scale = rule.scale ? rule.scale[0] + rand() * (rule.scale[1] - rule.scale[0]) : 1;
        const fr = footprint * scale;
        const dist = rule.near + rand() * (rule.far - rule.near);
        const hw = L.path.widthAt(s) / 2;
        L.path.pointAt(s, side * (hw + 1.6 + dist + fr), v, 0);
        // keep clear of every road (main + shortcuts) and other props
        this.terrain.road(v.x, v.z, this.rq, 80);
        if (this.rq.dist < this.rq.halfWidth + 1.8 + fr) continue;
        if (this.rq.void && !rule.allowVoid && this.rq.dist < this.rq.halfWidth + 50) continue;
        if (placed.some((p) => (p.x - v.x) ** 2 + (p.z - v.z) ** 2 < (p.r + fr) ** 2)) continue;
        // keep the start gantry area clear
        if (Math.abs(L.path.delta(s, 0)) < 12 && dist < 6) continue;
        let y = this.terrain.height(v.x, v.z);
        if (td.liquid !== 'none' && y < td.liquidLevel) {
          if (!rule.allowVoid) continue;
          y = td.liquidLevel - fr * 0.25;
        }
        placed.push({ x: v.x, z: v.z, r: fr });
        const yaw = rand() * Math.PI * 2;
        q.setFromAxisAngle(up, yaw);
        const m = new Matrix4().compose(new Vector3(v.x, y - 0.1, v.z), q, new Vector3(scale, scale, scale));
        let list = byAsset.get(rule.asset);
        if (!list) byAsset.set(rule.asset, (list = []));
        list.push(m);
        made++;
        // collider when it can actually be reached by a kart
        const entry = this.assets.entry(rule.asset);
        const kind = entry?.collider ?? 'none';
        if (kind !== 'none' && dist < 20) {
          const r = kind === 'cylinder' ? Math.max(0.35, Math.min(size.x, size.z) * 0.18 * scale) : Math.max(size.x, size.z) * 0.42 * scale;
          if (kind === 'box') this.physics.addBox(v.x, y + 1.5, v.z, size.x * 0.42 * scale, 3, size.z * 0.42 * scale, yaw, GROUP_WALL);
          else this.physics.addCylinder(v.x, y + 2, v.z, r, 3, GROUP_WALL);
          this.colliders++;
        }
      }
    }
    // instanced meshes in spatial chunks (per-chunk frustum culling)
    const chunk = 140;
    for (const [asset, mats] of byAsset) {
      const parts = this.assets.parts(asset);
      const chunks = new Map<string, Matrix4[]>();
      for (const m of mats) {
        v.setFromMatrixPosition(m);
        const key = `${Math.floor(v.x / chunk)},${Math.floor(v.z / chunk)}`;
        let list = chunks.get(key);
        if (!list) chunks.set(key, (list = []));
        list.push(m);
      }
      for (const list of chunks.values()) {
        for (const part of parts) {
          const im = new InstancedMesh(part.geometry, part.material as Material, list.length);
          list.forEach((m, i) => im.setMatrixAt(i, m4.multiplyMatrices(m, part.matrix)));
          im.instanceMatrix.needsUpdate = true;
          im.castShadow = true;
          im.receiveShadow = true;
          im.computeBoundingSphere();
          this.group.add(im);
          this.triangles += ((part.geometry.index?.count ?? part.geometry.attributes.position!.count) / 3) * list.length;
        }
        this.decorInstances += list.length;
      }
    }
  }

  // ───────────────────────────── pickups ─────────────────────────────

  private itemSpots(): ItemSpot[] {
    const L = this.layout;
    const out: ItemSpot[] = [];
    for (const at of L.def.itemRows) {
      const s = L.s(at);
      const w = L.path.widthAt(s);
      const n = w > 20 ? 5 : 4;
      for (let k = 0; k < n; k++) {
        const lat = (k - (n - 1) / 2) * Math.min(4, (w - 4) / (n - 1));
        L.path.pointAt(s, lat, v, 1.1);
        out.push({ x: v.x, y: v.y, z: v.z });
      }
    }
    return out;
  }

  private capsuleSpots(): ItemSpot[] {
    const L = this.layout;
    const out: ItemSpot[] = [];
    for (const line of L.def.capsuleLines) {
      const a = L.s(line.from);
      let b = L.s(line.to);
      if (b < a) b += L.path.length;
      for (let k = 0; k < line.count; k++) {
        const s = a + ((k + 0.5) / line.count) * (b - a);
        L.path.pointAt(s, line.offset, v, 0.9);
        out.push({ x: v.x, y: v.y, z: v.z });
      }
    }
    // a few on each shortcut as a reward
    for (const sc of L.shortcuts) {
      for (let k = 1; k <= 3; k++) {
        const s = (k / 4) * sc.path.length;
        if (sc.gap && s > sc.gap.fromS - 10 && s < sc.gap.toS + 4) continue;
        sc.path.pointAt(s, 0, v, 0.9);
        out.push({ x: v.x, y: v.y, z: v.z });
      }
    }
    return out;
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private addMesh(pos: number[], uv: number[], idx: number[], mat: Material, receive: boolean, cast = false): Mesh {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    if (uv.length) geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new Mesh(geo, mat);
    mesh.receiveShadow = receive;
    mesh.castShadow = cast;
    this.group.add(mesh);
    this.disposables.push(geo, mat);
    this.triangles += idx.length / 3;
    return mesh;
  }

  private addCollider(pos: number[], idx: number[], surface: SurfaceType): void {
    this.physics.addTrimesh(new Float32Array(pos), new Uint32Array(idx), surface, GROUP_GROUND);
    this.colliders++;
  }
}

function boxGeo(w: number, h: number, d: number): BufferGeometry {
  const g = new BufferGeometry();
  const x = w / 2, y = h / 2, z = d / 2;
  const p = [
    -x, -y, z, x, -y, z, x, y, z, -x, y, z, // front
    x, -y, -z, -x, -y, -z, -x, y, -z, x, y, -z, // back
    -x, -y, -z, -x, -y, z, -x, y, z, -x, y, -z, // left
    x, -y, z, x, -y, -z, x, y, -z, x, y, z, // right
    -x, y, z, x, y, z, x, y, -z, -x, y, -z, // top
    -x, -y, -z, x, -y, -z, x, -y, z, -x, -y, z, // bottom
  ];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let f = 0; f < 6; f++) {
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    const b = f * 4;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export { Object3D };
