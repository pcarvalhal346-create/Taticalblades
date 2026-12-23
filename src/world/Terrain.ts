import { BufferAttribute, BufferGeometry, Color, DataTexture, Group, LinearFilter, Mesh, RGBAFormat, type Material } from 'three';
import { clamp, clamp01, fbm2, lerp, noise2, smoothstep } from '../core/math';
import type { Track } from '../track/TrackGenerator';

const CELL = 9;
const CHUNK = 24;

/**
 * Relevo gerado a partir da pista: falésias calcárias do lado do mar, colinas no interior
 * e baía sob a ponte. A altura junto à estrada é sempre nivelada pela própria estrada.
 */
export class Terrain {
  readonly group = new Group();
  readonly minX: number; readonly minZ: number;
  readonly nx: number; readonly nz: number;
  private readonly h: Float32Array;

  constructor(private readonly track: Track, material: Material) {
    const m = track.main;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < m.n; i++) { x0 = Math.min(x0, m.x[i]!); x1 = Math.max(x1, m.x[i]!); z0 = Math.min(z0, m.z[i]!); z1 = Math.max(z1, m.z[i]!); }
    this.minX = x0 - 170; this.minZ = z0 - 230;
    this.nx = Math.ceil((x1 + 330 - this.minX) / CELL);
    this.nz = Math.ceil((z1 + 210 - this.minZ) / CELL);
    this.h = new Float32Array((this.nx + 1) * (this.nz + 1));
    for (let j = 0; j <= this.nz; j++) for (let i = 0; i <= this.nx; i++) {
      // Pequena perturbação horizontal quebra a grelha regular sem afetar a consulta de altura.
      this.h[j * (this.nx + 1) + i] = this.compute(this.minX + i * CELL, this.minZ + j * CELL);
    }
    this.build(material);
  }

  heightAt(x: number, z: number): number {
    const fx = clamp((x - this.minX) / CELL, 0, this.nx - 0.001), fz = clamp((z - this.minZ) / CELL, 0, this.nz - 0.001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const w = this.nx + 1;
    const a = this.h[j * w + i]!, b = this.h[j * w + i + 1]!, c = this.h[(j + 1) * w + i]!, d = this.h[(j + 1) * w + i + 1]!;
    return lerp(lerp(a, b, fx - i), lerp(c, d, fx - i), fz - j);
  }

  private compute(x: number, z: number): number {
    const { main, shortcuts } = this.track;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < main.n; i += 3) {
      const d = (x - main.x[i]!) ** 2 + (z - main.z[i]!) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    for (let k = -3; k <= 3; k++) {
      const i = main.wrap(bi + k);
      const d = (x - main.x[i]!) ** 2 + (z - main.z[i]!) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    const dist = Math.sqrt(bd);
    const s = bi * main.ds;
    const right = (x - main.x[bi]!) * main.rx[bi]! + (z - main.z[bi]!) * main.rz[bi]!;
    const outside = right < 0;
    const roadY = main.y[bi]! - clamp(right, -20, 20) * main.bank[bi]!;
    const sea = 1 - smoothstep(1330, 1430, s) * (1 - smoothstep(2560, 2690, s));
    const n = fbm2(x * 0.011 + 5, z * 0.011);
    let natural: number;
    if (outside) {
      const cliff = main.limL[bi]! + 9 + noise2(x * 0.03, z * 0.03) * 5 + Math.max(0, noise2(x * 0.007 + 9, z * 0.007)) * 26;
      const drop = smoothstep(cliff, cliff + 24, dist);
      const beach = noise2(s * 0.006, 3.3) > 0.05 ? 1.2 - (dist - cliff - 24) * 0.09 : -14;
      const ocean = lerp(roadY - 1 + n * 5, Math.max(-14, beach), drop);
      const hills = roadY - 1 + smoothstep(16, 190, dist) * 52 * (0.72 + n) + n * 9 * smoothstep(14, 50, dist);
      natural = lerp(hills, ocean, sea);
    } else {
      const away = smoothstep(14, 90, dist);
      natural = roadY - 1.4 + away * (n * 24 + 5) - smoothstep(60, 150, dist) * 4;
    }
    // Baía atravessada pela ponte.
    const bay = 1 - smoothstep(0.72, 1.12, Math.hypot((x - 245) / 185, (z - 645) / 118) + noise2(x * 0.02, z * 0.02) * 0.07);
    natural = lerp(natural, -9, bay);
    const onBridge = smoothstep(2690, 2716, s) * (1 - smoothstep(3064, 3090, s));
    const lim = outside ? main.limL[bi]! : main.limR[bi]!;
    const near = (1 - smoothstep(lim + 7, lim + 24, dist)) * (1 - onBridge);
    let y = lerp(natural, roadY - 1.5, near);
    for (const sc of shortcuts) {
      const p = sc.path;
      let sd = Infinity, si = 0;
      for (let i = 0; i < p.n; i += 2) {
        const d = (x - p.x[i]!) ** 2 + (z - p.z[i]!) ** 2;
        if (d < sd) { sd = d; si = i; }
      }
      const w = 1 - smoothstep(p.limL[0]! + 7, p.limL[0]! + 26, Math.sqrt(sd));
      if (w > 0) y = lerp(y, Math.min(p.y[si]! - 1.3, near > 0.6 ? roadY - 1.5 : Infinity), w);
    }
    return y;
  }

  private build(material: Material): void {
    const w = this.nx + 1;
    const jit = (i: number, j: number, k: number): number => (((Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5) % 1) - 0.0) * 2.1;
    const col = new Color(), tmp = new Color();
    const C = {
      grass: new Color(0x8f9a3c), dry: new Color(0xc9a95a), soil: new Color(0xb8834c), cliffA: new Color(0xe8a45c),
      cliffB: new Color(0xf3cf94), cliffC: new Color(0xb8683a), sand: new Color(0xf6dfae), sea: new Color(0x2a8f97),
    };
    for (let cj = 0; cj < this.nz; cj += CHUNK) for (let ci = 0; ci < this.nx; ci += CHUNK) {
      const pos: number[] = [], nor: number[] = [], cols: number[] = [], surf: number[] = [];
      const vert = (i: number, j: number): [number, number, number] => {
        const x = this.minX + i * CELL + jit(i, j, 0), z = this.minZ + j * CELL + jit(i, j, 1);
        return [x, this.heightAt(x, z), z];
      };
      const tri = (a: number[], b: number[], c: number[]): void => {
        const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!, vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        const h = (a[1]! + b[1]! + c[1]!) / 3, x = a[0]!, z = a[2]!;
        const patch = clamp01(noise2(x * 0.02, z * 0.02) * 0.8 + 0.5);
        col.copy(C.grass).lerp(C.dry, patch);
        if (noise2(x * 0.05 + 40, z * 0.05) > 0.45) col.lerp(C.soil, 0.55);
        const steep = 1 - smoothstep(0.62, 0.86, ny);
        if (steep > 0) {
          // Estratos horizontais de calcário.
          const band = Math.sin(h * 1.15 + noise2(x * 0.03, z * 0.03) * 2.4);
          tmp.copy(band > 0.35 ? C.cliffB : band < -0.5 ? C.cliffC : C.cliffA);
          col.lerp(tmp, steep);
        }
        col.lerp(C.sand, 1 - smoothstep(1.4, 4.5, h));
        if (h < -0.8) col.lerp(C.sea, smoothstep(0.8, 5, -h));
        col.offsetHSL(0, 0, (noise2(x * 0.4, z * 0.4)) * 0.025);
        for (const p of [a, b, c]) {
          pos.push(p[0]!, p[1]!, p[2]!); nor.push(nx, ny, nz);
          cols.push(col.r, col.g, col.b); surf.push(0.95, 0, 0, 0);
        }
      };
      let above = false;
      for (let j = cj; j < Math.min(cj + CHUNK, this.nz); j++) for (let i = ci; i < Math.min(ci + CHUNK, this.nx); i++) {
        const H = [this.h[j * w + i]!, this.h[j * w + i + 1]!, this.h[(j + 1) * w + i]!, this.h[(j + 1) * w + i + 1]!];
        if (Math.max(...H) < -7.5) continue;
        above = true;
        const a = vert(i, j), b = vert(i + 1, j), c = vert(i, j + 1), d = vert(i + 1, j + 1);
        if ((i + j) % 2) { tri(a, c, b); tri(b, c, d); } else { tri(a, c, d); tri(a, d, b); }
      }
      if (!above) continue;
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(cols), 3));
      g.setAttribute('aSurf', new BufferAttribute(new Float32Array(surf), 4));
      const mesh = new Mesh(g, material);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  /** Mapa de profundidade para a cor e a espuma do oceano. */
  depthTexture(): DataTexture {
    const S = 160;
    const data = new Uint8Array(S * S * 4);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const y = this.heightAt(this.minX + (i / (S - 1)) * this.nx * CELL, this.minZ + (j / (S - 1)) * this.nz * CELL);
      const v = clamp01((y + 14) / 16) * 255;
      data.set([v, v, v, 255], (j * S + i) * 4);
    }
    const t = new DataTexture(data, S, S, RGBAFormat);
    t.magFilter = t.minFilter = LinearFilter;
    t.needsUpdate = true;
    return t;
  }
  get bounds(): [number, number, number, number] { return [this.minX, this.minZ, this.nx * CELL, this.nz * CELL]; }
}
