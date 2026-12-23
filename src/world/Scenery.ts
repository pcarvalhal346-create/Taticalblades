import {
  ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry,
  Quaternion, SphereGeometry, Vector3, type BufferGeometry, type Material,
} from 'three';
import { createRng, noise2 } from '../core/math';
import { MeshBuilder, trs, type Surf } from '../render/MeshBuilder';
import { billboardTexture } from '../render/textures';
import type { Track } from '../track/TrackGenerator';
import { makeFrame } from '../track/TrackPath';
import type { Terrain } from './Terrain';

const SECTORS = 14;
const WALL: Surf = { color: 0xfaf5ea, rough: 0.75, flat: true };
const ROOF: Surf = { color: 0xd06a3c, rough: 0.8, flat: true };
const BLUE: Surf = { color: 0x1f5fc0, rough: 0.6, flat: true };

type Kind = 'pine' | 'cypress' | 'agave' | 'bush' | 'rock' | 'house' | 'houseTall' | 'chevronL' | 'chevronR' | 'post' | 'mill' | 'boat' | 'stack' | 'palm';

/** Cenário instanciado por setores: só os setores próximos da câmara são desenhados. */
export class Scenery {
  readonly group = new Group();
  private readonly sectors: { group: Group; center: Vector3 }[] = [];
  private readonly spots = new Map<Kind, Matrix4[][]>();
  private readonly f = makeFrame();
  private readonly rng = createRng(77);
  readonly sails: Mesh[] = [];

  constructor(private readonly track: Track, private readonly terrain: Terrain, private readonly surface: Material, posts: { x: number; y: number; z: number; yaw: number }[], density: number) {
    for (let i = 0; i < SECTORS; i++) {
      const g = new Group();
      const s = ((i + 0.5) / SECTORS) * track.length;
      track.main.frameAt(s, this.f);
      this.sectors.push({ group: g, center: new Vector3(this.f.x, this.f.y, this.f.z) });
      this.group.add(g);
    }
    for (const p of posts) this.put('post', p.x, p.y, p.z, p.yaw, 1);
    this.vegetation(density);
    this.village();
    this.signs();
    this.landmarks();
    this.commit();
  }

  update(camera: Vector3, range: number, time: number): void {
    for (const s of this.sectors) s.group.visible = s.center.distanceTo(camera) < range;
    for (const m of this.sails) m.rotation.z = time * 0.5;
  }

  private sectorOf(x: number, z: number): number {
    let b = 0, bd = Infinity;
    this.sectors.forEach((s, i) => { const d = (s.center.x - x) ** 2 + (s.center.z - z) ** 2; if (d < bd) { bd = d; b = i; } });
    return b;
  }

  private put(k: Kind, x: number, y: number, z: number, yaw: number, scale: number, sy = scale): void {
    let arr = this.spots.get(k);
    if (!arr) this.spots.set(k, (arr = Array.from({ length: SECTORS }, () => [])));
    arr[this.sectorOf(x, z)]!.push(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw), new Vector3(scale, sy, scale)));
  }

  /** Distância livre a qualquer faixa conduzível. */
  private clear(x: number, z: number, margin: number): boolean {
    for (const p of this.track.paths) for (let i = 0; i < p.n; i += 2) {
      const lim = Math.max(p.limL[i]!, p.limR[i]!) + margin;
      if ((p.x[i]! - x) ** 2 + (p.z[i]! - z) ** 2 < lim * lim) return false;
    }
    return true;
  }

  private vegetation(density: number): void {
    const { track, rng } = this;
    const n = Math.round(1500 * density);
    for (let i = 0; i < n; i++) {
      const s = rng() * track.length, side = rng() < 0.5 ? -1 : 1;
      track.main.frameAt(s, this.f);
      const off = 13 + rng() ** 1.7 * 130;
      const x = this.f.x + this.f.rx * side * off, z = this.f.z + this.f.rz * side * off;
      const y = this.terrain.heightAt(x, z);
      if (y < 4 || !this.clear(x, z, 4.5)) continue;
      const slope = Math.abs(this.terrain.heightAt(x + 4, z) - y) + Math.abs(this.terrain.heightAt(x, z + 4) - y);
      const grove = noise2(x * 0.012, z * 0.012);
      const yaw = rng() * 6.28, r = rng();
      const tun = s > 1500 && s < 1780 && off < 60;
      if (tun) continue;
      if (slope > 6) { if (r < 0.3) this.put('rock', x, y - 0.6, z, yaw, 1 + rng() * 2.5); continue; }
      if (grove > 0.1 && r < 0.5) this.put('pine', x, y - 0.4, z, yaw, 0.85 + rng() * 0.6);
      else if (grove < -0.35 && r < 0.4) this.put('cypress', x, y - 0.3, z, yaw, 0.8 + rng() * 0.5);
      else if (r < 0.62) this.put('bush', x, y - 0.15, z, yaw, 0.7 + rng() * 1.3);
      else if (r < 0.84) this.put('agave', x, y - 0.05, z, yaw, 0.7 + rng() * 0.8);
      else this.put('rock', x, y - 0.3, z, yaw, 0.5 + rng() * 1.2);
    }
    // Palmeiras ao longo da reta da partida.
    for (let s = 20; s < 420; s += 26) {
      track.main.frameAt(s, this.f);
      const off = 15.5;
      const x = this.f.x + this.f.rx * off, z = this.f.z + this.f.rz * off;
      this.put('palm', x, this.terrain.heightAt(x, z) - 0.3, z, rng() * 6.28, 0.9 + rng() * 0.35);
    }
  }

  private village(): void {
    const { track, rng } = this;
    const sc = track.shortcuts[0]!;
    for (let s = 34; s < sc.path.length - 34; s += 13.5) for (const side of [-1, 1]) {
      sc.path.frameAt(s, this.f);
      const off = 5.1 + 6.4;
      const x = this.f.x + this.f.rx * side * off, z = this.f.z + this.f.rz * side * off;
      if (!this.clear(x, z, 4.4)) continue;
      const yaw = Math.atan2(-this.f.rx * side, -this.f.rz * side);
      this.put(rng() < 0.4 ? 'houseTall' : 'house', x, this.f.y - 1.0, z, yaw, 1);
    }
    // Casario disperso no interior e junto à baía.
    for (let i = 0; i < 90; i++) {
      const s = rng() * track.length, side = rng() < 0.75 ? 1 : -1;
      track.main.frameAt(s, this.f);
      const off = 26 + rng() * 80;
      const x = this.f.x + this.f.rx * side * off, z = this.f.z + this.f.rz * side * off;
      const y = this.terrain.heightAt(x, z);
      const flat = Math.max(...[[6, 0], [-6, 0], [0, 6], [0, -6]].map(([a, b]) => Math.abs(this.terrain.heightAt(x + a!, z + b!) - y)));
      if (y < 5 || flat > 2.4 || !this.clear(x, z, 9) || (s > 1480 && s < 1800)) continue;
      const yaw = Math.atan2(-this.f.rx * side, -this.f.rz * side) + (rng() - 0.5) * 0.5;
      this.put(rng() < 0.3 ? 'houseTall' : 'house', x, y - 1.4, z, yaw, 1 + rng() * 0.25);
    }
  }

  private signs(): void {
    const { track } = this;
    const p = track.main;
    for (let i = 0; i < p.n; i += 4) {
      const c = p.curv[i]!;
      if (Math.abs(c) < 0.0075) continue;
      const side = c > 0 ? -1 : 1;
      const lim = (side < 0 ? p.limL[i]! : p.limR[i]!) + 0.9;
      p.frameAt(i * p.ds, this.f);
      if (track.sectionAt(this.f.s) || track.isOpenAt(0, this.f.x + this.f.rx * lim * side, this.f.z + this.f.rz * lim * side, -2)) continue;
      this.put(c > 0 ? 'chevronR' : 'chevronL', this.f.x + this.f.rx * lim * side, this.f.y - lim * side * this.f.bank - 0.2, this.f.z + this.f.rz * lim * side, this.f.yaw + Math.PI - side * 0.35, 1);
    }
    // Cartazes publicitários de marcas fictícias.
    const map = billboardTexture();
    const mat = new MeshStandardMaterial({ map, roughness: 0.6, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 });
    [[90, -1, 0], [395, 1, 1], [1450, 1, 2], [1975, 1, 3], [2560, 1, 1], [3180, 1, 0]].forEach(([s, side, ad]) => {
      p.frameAt(s!, this.f);
      const off = (side! < 0 ? this.f.limL : this.f.limR) + 6.5;
      const x = this.f.x + this.f.rx * side! * off, z = this.f.z + this.f.rz * side! * off;
      const g = new PlaneGeometry(13, 6.5);
      const uv = g.getAttribute('uv');
      for (let i = 0; i < 4; i++) uv.setXY(i, (uv.getX(i) + (ad! % 2)) / 2, (uv.getY(i) + 1 - Math.floor(ad! / 2)) / 2);
      const m = new Mesh(g, mat);
      const yaw = this.f.yaw + Math.PI - side! * -0.42;
      m.position.set(x, this.f.y + 6.4, z); m.rotation.y = yaw;
      const b = new MeshBuilder();
      b.box([13.6, 7.1, 0.3], { color: 0x20252f, rough: 0.7 }, [0, 0, -0.2]);
      for (const e of [-4, 4]) b.bar([e, -11, -0.4], [e, -3, -0.4], 0.22, { color: 0x3a404c, metal: 0.4 });
      const back = new Mesh(b.build(), this.surface);
      back.castShadow = true;
      m.add(back);
      this.sectors[this.sectorOf(x, z)]!.group.add(m);
    });
  }

  private landmarks(): void {
    const { track, rng } = this;
    // Farol no promontório norte.
    const lh = new MeshBuilder();
    for (let i = 0; i < 6; i++) lh.add(new CylinderGeometry(3 - (i + 1) * 0.24, 3 - i * 0.24, 4, 18), { color: i % 2 ? 0xf0432a : 0xfaf5ea, rough: 0.6 }, trs([0, 2 + i * 4, 0]));
    lh.add(new CylinderGeometry(2.5, 2.2, 0.6, 18), { color: 0x20252f }, trs([0, 24.3, 0]));
    lh.add(new CylinderGeometry(1.2, 1.2, 2.6, 12), { color: 0xffe9b0, glow: 1.6 }, trs([0, 25.8, 0]));
    lh.add(new ConeGeometry(1.9, 1.8, 16), { color: 0xf0432a }, trs([0, 28, 0]));
    lh.box([9, 4, 7], WALL, [6, 1.6, 2]); lh.box([9.6, 1.6, 7.6], ROOF, [6, 4.3, 2], [0, 0, 0], [0.7, 0.05]);
    const lm = new Mesh(lh.build(), this.surface);
    lm.castShadow = true;
    track.main.frameAt(1195, this.f);
    const lx = this.f.x - this.f.rx * 24, lz = this.f.z - this.f.rz * 24;
    lm.position.set(lx, this.f.y - 2.2, lz);
    this.group.add(lm);
    // Rochedos e arcos no mar.
    for (let i = 0; i < 26; i++) {
      const s = rng() < 0.75 ? rng() * 1300 : 2700 + rng() * 400;
      track.main.frameAt(s, this.f);
      const off = 75 + rng() * 170;
      const x = this.f.x - this.f.rx * off, z = this.f.z - this.f.rz * off;
      if (this.terrain.heightAt(x, z) > -2) continue;
      this.put('stack', x, -3, z, rng() * 6.28, 0.7 + rng() * 1.5, 0.7 + rng() * 1.6);
    }
    for (let i = 0; i < 16; i++) {
      const x = 130 + rng() * 260, z = i % 3 === 0 ? 560 + rng() * 40 : 690 + rng() * 150;
      if (this.terrain.heightAt(x, z) < -3 && this.clear(x, z, 12)) this.put('boat', x, 0.1, z, rng() * 6.28, 1 + rng() * 0.6);
    }
    // Moinhos de vento nas colinas.
    const sail = new MeshBuilder();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const e: [number, number, number] = [Math.cos(a) * 5.4, Math.sin(a) * 5.4, 0];
      sail.bar([0, 0, 0], e, 0.1, { color: 0x5c4630 }, 0.06, 5);
      const pl = new PlaneGeometry(3.2, 1.7).translate(3.4, 0.9, 0.05).rotateZ(a);
      sail.add(pl, { color: 0xfbf6ea, rough: 0.9 }); sail.add(pl.clone().rotateY(Math.PI).rotateZ(Math.PI - 2 * a), { color: 0xfbf6ea, rough: 0.9 });
    }
    const sg = sail.build();
    for (const [s, side, off] of [[640, 1, 46], [1450, -1, 60], [2140, -1, 70], [2470, -1, 55]] as const) {
      track.main.frameAt(s, this.f);
      const x = this.f.x + this.f.rx * side * off, z = this.f.z + this.f.rz * side * off;
      const y = this.terrain.heightAt(x, z) - 1;
      const yaw = Math.atan2(-this.f.rx * side - this.f.tx * 0.6, -this.f.rz * side - this.f.tz * 0.6);
      this.put('mill', x, y, z, yaw, 1);
      const holder = new Group();
      holder.position.set(x, y + 8.4, z); holder.rotation.y = yaw;
      const m = new Mesh(sg, this.surface);
      m.position.z = 3.9; m.castShadow = true;
      holder.add(m);
      this.sails.push(m);
      this.sectors[this.sectorOf(x, z)]!.group.add(holder);
    }
  }

  private commit(): void {
    const cast = new Set<Kind>(['pine', 'cypress', 'house', 'houseTall', 'mill', 'palm', 'rock']);
    for (const [kind, sectors] of this.spots) {
      const geo = GEOMETRY[kind]();
      sectors.forEach((list, i) => {
        if (!list.length) return;
        const im = new InstancedMesh(geo, this.surface, list.length);
        list.forEach((m, k) => im.setMatrixAt(k, m));
        im.castShadow = cast.has(kind); im.receiveShadow = kind === 'house' || kind === 'houseTall';
        im.computeBoundingSphere();
        this.sectors[i]!.group.add(im);
      });
    }
  }
}

const blob = (r: number, seed: number, squash = 1, detail = 1): BufferGeometry => {
  const g = new IcosahedronGeometry(r, detail);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + noise2(x * 1.7 / r + seed, (z + y * 1.3) * 1.7 / r) * 0.24;
    p.setXYZ(i, x * k, y * k * squash, z * k);
  }
  return g;
};
const chevron = (dir: 1 | -1) => (): BufferGeometry => {
  const b = new MeshBuilder();
  b.bar([0, -0.4, -0.05], [0, 1, -0.05], 0.05, { color: 0x6d737b, metal: 0.6 }, 0.05, 5);
  b.box([1.5, 1.1, 0.05], { color: 0xf0432a, rough: 0.5, glow: 0.15 }, [0, 1.45, 0]);
  for (const x of [-0.35, 0.3]) for (const e of [1, -1]) b.box([0.62, 0.2, 0.03], { color: 0xfff6e2, rough: 0.5, glow: 0.35 }, [x * 1, 1.45 + e * 0.2, 0.04], [0, 0, e * dir * -0.85]);
  return b.build();
};
const house = (floors: number) => (): BufferGeometry => {
  const b = new MeshBuilder();
  const h = floors * 3.1 + 0.6, w = 9.6, d = 8;
  b.box([w, h + 3, d], WALL, [0, h / 2 - 1.5, 0]);
  b.box([w + 0.08, 0.9, d + 0.08], floors > 1 ? { ...BLUE, color: 0xe8a823 } : BLUE, [0, 0.55, 0]);
  for (const x of [-w / 2, w / 2]) b.box([0.4, h, d + 0.1], floors > 1 ? { ...BLUE, color: 0xe8a823 } : BLUE, [x, h / 2, 0]);
  b.box([w + 0.9, 2.1, d + 0.9], ROOF, [0, h + 0.95, 0], [0, 0, 0], [0.62, 0.04]);
  b.box([1, 1.9, 1], WALL, [w * 0.26, h + 1.7, -d * 0.15]); b.box([1.2, 0.3, 1.2], ROOF, [w * 0.26, h + 2.7, -d * 0.15]);
  for (let f = 0; f < floors; f++) for (const x of [-3, 0, 3]) {
    const y = 2.1 + f * 3.1;
    if (f === 0 && x === 0) {
      b.box([1.5, 2.7, 0.12], BLUE, [0, 1.65, d / 2]); b.box([1.15, 2.4, 0.16], { color: 0x2c4a3a, rough: 0.6 }, [0, 1.55, d / 2]);
      continue;
    }
    b.box([1.45, 1.75, 0.1], BLUE, [x, y, d / 2]); b.box([1.1, 1.4, 0.14], { color: 0x2a3c50, rough: 0.12, metal: 0.6, glow: 0.05 }, [x, y, d / 2]);
    if (f) { b.box([1.9, 0.1, 0.6], WALL, [x, y - 0.95, d / 2 + 0.3]); b.box([1.9, 0.7, 0.05], { color: 0x22262e, metal: 0.4 }, [x, y - 0.55, d / 2 + 0.58]); }
  }
  return b.build();
};
const LEAF = [0x4f7a35, 0x6b9440, 0x3f6a38];

const GEOMETRY: Record<Kind, () => BufferGeometry> = {
  pine: () => {
    // Pinheiro-manso: tronco alto e copa em guarda-sol.
    const b = new MeshBuilder();
    b.bar([0, 0, 0], [0.25, 5.4, 0.1], 0.32, { color: 0x7d5538, rough: 0.95 }, 0.2, 6);
    for (const [x, z] of [[1.5, 0.6], [-1.3, 0.7], [0.3, -1.5]] as const) b.bar([0.2, 4.6, 0.1], [x, 6.4, z], 0.13, { color: 0x7d5538, rough: 0.95 }, 0.08, 5);
    b.add(blob(3.4, 1, 0.42), { color: LEAF[0]!, rough: 0.95, flat: true }, trs([0.2, 6.9, 0]));
    b.add(blob(2.2, 4, 0.45), { color: LEAF[1]!, rough: 0.95, flat: true }, trs([1.3, 7.7, 0.7]));
    b.add(blob(1.9, 7, 0.45), { color: LEAF[1]!, rough: 0.95, flat: true }, trs([-1.3, 7.5, -0.5]));
    return b.build();
  },
  cypress: () => {
    const b = new MeshBuilder();
    b.bar([0, 0, 0], [0, 1.4, 0], 0.2, { color: 0x6d4a32 }, 0.18, 5);
    b.add(blob(1.1, 2, 3.6), { color: LEAF[2]!, rough: 0.95, flat: true }, trs([0, 4.6, 0]));
    return b.build();
  },
  bush: () => new MeshBuilder()
    .add(blob(1, 3, 0.72), { color: 0x7d9640, rough: 0.95, flat: true }, trs([0, 0.4, 0]))
    .add(blob(0.7, 6, 0.8), { color: 0xa9a848, rough: 0.95, flat: true }, trs([0.9, 0.3, 0.3])).build(),
  agave: () => {
    const b = new MeshBuilder();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283, t = i % 2 ? 0.5 : 0.95;
      b.add(new ConeGeometry(0.17, 1.5, 4).translate(0, 0.75, 0).scale(1, 1, 0.4), { color: i % 2 ? 0x7fae9a : 0x5f9486, rough: 0.7, flat: true }, trs([0, 0, 0], [0, a, 0]).multiply(trs([0, 0, 0], [t, 0, 0])));
    }
    return b.build();
  },
  rock: () => new MeshBuilder().add(blob(1, 9, 0.8), { color: 0xd8a566, rough: 0.95, flat: true }, trs([0, 0.3, 0]))
    .add(blob(0.55, 12, 0.8), { color: 0xe9c48c, rough: 0.95, flat: true }, trs([0.9, 0.1, 0.4])).build(),
  stack: () => {
    const b = new MeshBuilder();
    for (let i = 0; i < 6; i++) {
      const r = 8.5 - i * 0.75 + (i % 2 ? 0.9 : 0);
      b.add(new CylinderGeometry(r * 0.93, r, 3, 9), { color: [0xb8683a, 0xe8a45c, 0xf3cf94][i % 3]!, rough: 0.95, flat: true }, trs([Math.sin(i * 1.7) * 0.7, i * 2.9, Math.cos(i * 2.1) * 0.7], [0, i * 0.5, 0]));
    }
    b.add(blob(6, 3, 0.25), { color: 0x9aa84c, rough: 0.95, flat: true }, trs([0, 16.4, 0]));
    return b.build();
  },
  house: house(1), houseTall: house(2),
  chevronL: chevron(-1), chevronR: chevron(1),
  post: () => new MeshBuilder().box([0.1, 1.2, 0.14], { color: 0x8b9198, metal: 0.7, rough: 0.5 }, [0, 0.2, 0]).box([0.03, 0.12, 0.1], { color: 0xff9a2a, glow: 0.8 }, [0, 0.86, 0]).build(),
  mill: () => new MeshBuilder()
    .add(new CylinderGeometry(2.6, 3.4, 8, 14), WALL, trs([0, 4, 0])).add(new CylinderGeometry(3.45, 3.5, 1.1, 14), BLUE, trs([0, 0.9, 0]))
    .add(new ConeGeometry(3.1, 2.8, 14), ROOF, trs([0, 9.4, 0])).bar([0, 8.4, 0], [0, 8.4, 4], 0.16, { color: 0x5c4630 })
    .box([1.2, 2.3, 0.3], BLUE, [0, 1.4, 3.2]).build(),
  boat: () => {
    const b = new MeshBuilder();
    b.box([1.9, 0.9, 5.6], { color: 0x1f5fc0, rough: 0.6 }, [0, 0.35, 0], [Math.PI, 0, 0], [0.55, 0.8]);
    b.box([2.0, 0.16, 5.7], { color: 0xffc21a }, [0, 0.72, 0]); b.box([1.6, 0.1, 5], { color: 0xb98a56 }, [0, 0.8, 0]);
    b.box([1.2, 1.2, 1.4], WALL, [0, 1.4, -1]); b.box([1.4, 0.14, 1.7], { color: 0xf0432a }, [0, 2.05, -1]);
    b.bar([0, 0.8, 0.9], [0, 4.2, 0.9], 0.05, { color: 0x5c4630 });
    return b.build();
  },
  palm: () => {
    const b = new MeshBuilder();
    let p: [number, number, number] = [0, 0, 0];
    for (let i = 1; i <= 7; i++) { const q: [number, number, number] = [Math.sin(i * 0.2) * 0.5, i * 1.05, 0]; b.bar(p, q, 0.24 - i * 0.012, { color: i % 2 ? 0x9b7a50 : 0x86663f, rough: 0.95 }, 0.2 - i * 0.012, 6); p = q; }
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * 6.283;
      let q = p;
      for (let k = 1; k <= 4; k++) {
        const t = k / 4, r = t * 3.3;
        const n: [number, number, number] = [p[0] + Math.cos(a) * r, p[1] + 0.75 * Math.sin(t * 2.2) - t * t * 1.7 + (i % 2) * 0.4, p[2] + Math.sin(a) * r];
        b.beam(q, n, 0.62 * (1.15 - t * 0.8), 0.05, { color: i % 2 ? 0x6b9440 : 0x568237, rough: 0.8 }, 0.7);
        q = n;
      }
    }
    b.add(new SphereGeometry(0.4, 7, 5), { color: 0xc98a2e }, trs([p[0], p[1] - 0.25, 0]));
    return b.build();
  },
};
