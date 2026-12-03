#!/usr/bin/env node
// Post-process Meshy kart GLBs into "chassis + 4 independent wheels".
//
// Meshy returned every kart as a single remeshed surface with the wheels fused
// to the body (even though the prompt asked for no wheels). To get independent
// wheel rotation/steering we cut the wheel triangles out geometrically:
//   1. detect the four wheel cylinders (axis = Z, the kart's lateral axis),
//      from the lowest outer vertices at each corner, optionally refined by
//      per-kart overrides in wheel-overrides.json;
//   2. move every triangle whose vertices all lie inside a cylinder into a new
//      primitive, re-centred so the node origin is the wheel hub;
//   3. write wheel nodes named wheel_<xSign><zSign> plus metadata used by the game.
// A side/top SVG preview per kart is written to scripts/.cache/wheels/ for review.
//
// Usage: node scripts/asset-optimization/split-kart-wheels.mjs [--only kart_id]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { prune } from '@gltf-transform/functions';
import { ASSET_SPECS } from '../meshy/asset-specs.mjs';
import { optimizeAsset } from './optimize.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OVERRIDES_PATH = join(ROOT, 'scripts', 'asset-optimization', 'wheel-overrides.json');
const PREVIEW_DIR = join(ROOT, 'scripts', '.cache', 'wheels');

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

const onlyIdx = process.argv.indexOf('--only');
const only = onlyIdx > 0 ? new Set(process.argv[onlyIdx + 1].split(',')) : null;
const overrides = existsSync(OVERRIDES_PATH) ? JSON.parse(readFileSync(OVERRIDES_PATH, 'utf8')) : {};
const statePath = join(ROOT, 'scripts', 'meshy', 'state.json');
const state = JSON.parse(readFileSync(statePath, 'utf8'));
mkdirSync(PREVIEW_DIR, { recursive: true });

const ids = Object.keys(state.assets).filter((id) => id.startsWith('kart_') && state.assets[id].status === 'generated');
for (const id of ids) {
  if (only && !only.has(id)) continue;
  // start from the raw Meshy download (unquantised positions); re-runnable
  const src = join(ROOT, 'scripts', '.cache', 'raw', `${id}.glb`);
  if (!existsSync(src)) {
    console.warn(`${id}: raw download missing; run the Meshy pipeline first`);
    continue;
  }
  const splitPath = join(ROOT, 'scripts', '.cache', 'split', `${id}.glb`);
  mkdirSync(dirname(splitPath), { recursive: true });
  const doc = await io.read(src);
  const root = doc.getRoot();
  const prims = [];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) prims.push({ node, mesh, prim });
  }
  if (prims.length !== 1) {
    console.warn(`${id}: expected one primitive, found ${prims.length}; skipping`);
    continue;
  }
  const { node, mesh, prim } = prims[0];
  const pos = prim.getAttribute('POSITION');
  const n = pos.getCount();
  const P = new Float32Array(n * 3);
  const tmp = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    pos.getElement(i, tmp);
    P[i * 3] = tmp[0]; P[i * 3 + 1] = tmp[1]; P[i * 3 + 2] = tmp[2];
  }
  // node transform must be identity for the simple maths below
  const m = node.getMatrix();
  const ident = m.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-6);
  if (!ident) console.warn(`${id}: node has a transform; wheels are computed in mesh space`);

  const wheels = detectWheels(P, overrides[id] ?? {});
  const idx = prim.getIndices();
  const triCount = idx.getCount() / 3;
  const assign = new Int8Array(triCount).fill(-1);
  const cutAbove = overrides[id]?.cutAbove;
  for (let t = 0; t < triCount; t++) {
    if (cutAbove !== undefined) {
      // optional: remove an enclosed canopy so the driver has an open seat
      let above = true;
      for (let k = 0; k < 3 && above; k++) above = P[idx.getScalar(t * 3 + k) * 3 + 1] > cutAbove;
      if (above) { assign[t] = -2; continue; }
    }
    for (let w = 0; w < wheels.length; w++) {
      let inside = true;
      for (let k = 0; k < 3 && inside; k++) {
        const v = idx.getScalar(t * 3 + k);
        inside = insideWheel(wheels[w], P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      }
      if (inside) { assign[t] = w; break; }
    }
  }
  // Build new primitives: body + 4 wheels.
  const attrNames = prim.listSemantics();
  const buildPrim = (filter, offset) => {
    const map = new Map();
    const newIdx = [];
    for (let t = 0; t < triCount; t++) {
      if (!filter(assign[t])) continue;
      for (let k = 0; k < 3; k++) {
        const v = idx.getScalar(t * 3 + k);
        if (!map.has(v)) map.set(v, map.size);
        newIdx.push(map.get(v));
      }
    }
    const np = doc.createPrimitive().setMaterial(prim.getMaterial()).setMode(prim.getMode());
    const order = [...map.keys()];
    for (const sem of attrNames) {
      const a = prim.getAttribute(sem);
      const size = a.getElementSize();
      const arr = new Float32Array(order.length * size);
      const el = new Array(size).fill(0);
      order.forEach((v, i) => {
        a.getElement(v, el);
        for (let c = 0; c < size; c++) arr[i * size + c] = el[c] - (sem === 'POSITION' && offset ? offset[c] : 0);
      });
      np.setAttribute(sem, doc.createAccessor().setType(a.getType()).setArray(arr).setBuffer(root.listBuffers()[0]));
    }
    np.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(newIdx)).setBuffer(root.listBuffers()[0]));
    return { prim: np, tris: newIdx.length / 3 };
  };
  const body = buildPrim((a) => a === -1, null);
  mesh.removePrimitive(prim);
  mesh.addPrimitive(body.prim);
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const meta = [];
  wheels.forEach((w, i) => {
    const wp = buildPrim((a) => a === i, [w.cx, w.cy, w.cz]);
    const wm = doc.createMesh(`wheel_${w.name}`).addPrimitive(wp.prim);
    const wn = doc.createNode(`wheel_${w.name}`).setMesh(wm).setTranslation([w.cx, w.cy, w.cz]);
    scene.addChild(wn);
    meta.push({ name: `wheel_${w.name}`, x: r3(w.cx), y: r3(w.cy), z: r3(w.cz), radius: r3(w.r), halfWidth: r3(w.hw), tris: wp.tris });
  });
  await doc.transform(prune());
  await io.write(splitPath, doc);
  const spec = ASSET_SPECS.find((a) => a.id === id);
  const outInfo = await optimizeAsset(spec, splitPath, { skinned: true });
  state.assets[id].output = outInfo;
  state.assets[id].wheels = meta;
  state.assets[id].bodyTris = body.tris;
  writeFileSync(join(PREVIEW_DIR, `${id}.svg`), preview(P, idx, assign, wheels));
  console.log(`${id}: body ${body.tris} tris, wheels ${meta.map((w) => w.tris).join('/')}`);
}
writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');

function r3(v) {
  return Math.round(v * 1000) / 1000;
}

function insideWheel(w, x, y, z) {
  const d = Math.hypot(x - w.cx, y - w.cy);
  return d <= w.r && Math.abs(z - w.cz) <= w.hw;
}

/** Find the 4 wheels: corners of the kart (x = length, z = width), lowest outer geometry. */
function detectWheels(P, ov) {
  const n = P.length / 3;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, P[i * 3]); maxX = Math.max(maxX, P[i * 3]);
    minY = Math.min(minY, P[i * 3 + 1]); maxY = Math.max(maxY, P[i * 3 + 1]);
    minZ = Math.min(minZ, P[i * 3 + 2]); maxZ = Math.max(maxZ, P[i * 3 + 2]);
  }
  const out = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const key = `${sx < 0 ? 'n' : 'p'}${sz < 0 ? 'n' : 'p'}`;
      const o = { ...(ov.all ?? {}), ...(ov[key] ?? {}) };
      // outer, low vertices in this corner
      const zEdge = sz > 0 ? maxZ : minZ;
      const width = maxZ - minZ;
      const cand = [];
      for (let i = 0; i < n; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        if (Math.sign(x) !== sx || Math.abs(x) < (maxX - minX) * 0.12) continue;
        if (Math.abs(z - zEdge) > width * (o.zBand ?? 0.3)) continue;
        if (y > minY + (maxY - minY) * (o.yBand ?? 0.75)) continue;
        cand.push(i);
      }
      // contact patch: lowest point; centre x is the mean x of the lowest 3%
      cand.sort((a, b) => P[a * 3 + 1] - P[b * 3 + 1]);
      const low = cand.slice(0, Math.max(5, Math.floor(cand.length * 0.03)));
      const groundY = P[low[0] * 3 + 1];
      let cx = low.reduce((s, i) => s + P[i * 3], 0) / low.length;
      // radius: horizontal half-extent of the tyre near hub height ~ extent of candidates within a band
      let r = o.r ?? 0;
      if (!r) {
        // grow radius until the circle profile stops matching outer vertices
        const pts = cand.map((i) => [P[i * 3], P[i * 3 + 1]]);
        let best = 0.2, bestScore = -Infinity;
        for (let rr = 0.12; rr <= (maxY - minY) * 0.75; rr += 0.01) {
          const cy = groundY + rr;
          let inside = 0, ring = 0;
          for (const [x, y] of pts) {
            const d = Math.hypot(x - cx, y - cy);
            if (d < rr) inside++;
            if (Math.abs(d - rr) < 0.03) ring++;
          }
          const score = inside * 0.15 + ring - rr * 40;
          if (score > bestScore) { bestScore = score; best = rr; }
        }
        r = best;
      }
      if (o.cx !== undefined) cx = o.cx * sx;
      const cy = o.cy ?? groundY + r;
      // lateral extent of the tyre: outer vertices near the hub
      const zs = cand.filter((i) => Math.hypot(P[i * 3] - cx, P[i * 3 + 1] - cy) < r).map((i) => P[i * 3 + 2]);
      const zOut = sz > 0 ? Math.max(...zs) : Math.min(...zs);
      const hw = o.hw ?? Math.min(width * 0.18, Math.max(0.06, Math.abs(zOut - (sz > 0 ? maxZ - width * 0.25 : minZ + width * 0.25)) / 2));
      const cz = o.cz !== undefined ? o.cz * sz : zOut - sz * hw;
      out.push({ name: key, cx, cy, cz, r: r * (o.rScale ?? 1.04), hw: hw * (o.hwScale ?? 1.25) });
    }
  }
  return out;
}

function preview(P, idx, assign, wheels) {
  const colors = ['#e33', '#3a3', '#33e', '#e9e'];
  const tri = idx.getCount() / 3;
  const view = (ax, ay, ox, oy, flip) => {
    let s = '';
    for (let t = 0; t < tri; t++) {
      const v = [0, 1, 2].map((k) => idx.getScalar(t * 3 + k));
      const pts = v.map((i) => `${(ox + P[i * 3 + ax] * 200).toFixed(1)},${(oy - flip * P[i * 3 + ay] * 200).toFixed(1)}`).join(' ');
      if (assign[t] === -2) continue;
      s += `<polygon points="${pts}" fill="${assign[t] >= 0 ? colors[assign[t]] : '#bbb'}" fill-opacity="0.35" stroke="none"/>`;
    }
    return s;
  };
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="100%" height="100%" fill="#111"/>`;
  svg += `<text x="10" y="20" fill="#fff" font-size="14">side (x right, y up)</text>` + view(0, 1, 250, 160, 1);
  svg += `<text x="10" y="330" fill="#fff" font-size="14">top (x right, z down)</text>` + view(0, 2, 250, 450, -1);
  for (const w of wheels) svg += `<circle cx="${250 + w.cx * 200}" cy="${160 - w.cy * 200}" r="${w.r * 200}" fill="none" stroke="#ff0" stroke-width="1"/>`;
  svg += `<text x="560" y="160" fill="#ff0" font-size="16">+X →</text></svg>`;
  return svg;
}
