#!/usr/bin/env node
// Turbo Maniacs — GLB optimisation (glTF-Transform).
//
// Meshy exports 2K PNG textures and unwelded geometry, which is far too heavy
// for a web racer that loads ~20 models per race. This step:
//   - welds + deduplicates + prunes,
//   - simplifies static meshes that exceed their triangle budget (never skinned ones),
//   - resizes textures to the spec's budget and re-encodes them as WebP,
//   - applies Meshopt compression (decoded in the game with three's MeshoptDecoder).
//
// Usage as CLI (re-optimise everything already downloaded):
//   node scripts/asset-optimization/optimize.mjs [--only id,id]
import { statSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress, meshopt, getBounds } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

async function makeIO() {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
}

function countTriangles(doc) {
  let tris = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      tris += idx ? idx.getCount() / 3 : pos ? pos.getCount() / 3 : 0;
    }
  }
  return Math.round(tris);
}

/**
 * @param {{id:string, category:string, polycount:number, textureSize:number}} spec
 * @param {string} inputPath raw GLB
 * @param {{skinned?:boolean, animationOnly?:boolean}} opts
 */
export async function optimizeAsset(spec, inputPath, opts = {}) {
  const io = await makeIO();
  const doc = await io.read(inputPath);
  const before = countTriangles(doc);

  await doc.transform(dedup(), weld());
  const tris = countTriangles(doc);
  if (!opts.skinned && tris > spec.polycount * 1.15) {
    const ratio = Math.max(0.05, (spec.polycount * 1.0) / tris);
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.004, lockBorder: false }));
  }
  const size = spec.textureSize ?? 1024;
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 82 }),
    prune(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );

  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const bounds = scene ? getBounds(scene) : null;
  const rel = join('models', spec.category, `${spec.id}.glb`);
  const outPath = join(ROOT, 'public', rel);
  mkdirSync(dirname(outPath), { recursive: true });
  await io.write(outPath, doc);
  const bytes = statSync(outPath).size;
  return {
    path: rel.split('\\').join('/'),
    bytes,
    trianglesBefore: before,
    triangles: countTriangles(doc),
    bounds: bounds ? { min: bounds.min.map(round), max: bounds.max.map(round) } : null,
    animations: doc.getRoot().listAnimations().map((a) => a.getName() || 'clip'),
    skinned: doc.getRoot().listSkins().length > 0,
  };
}

const round = (v) => Math.round(v * 1000) / 1000;

// CLI: re-optimise cached raw downloads.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { ASSET_SPECS } = await import('../meshy/asset-specs.mjs');
  const onlyIdx = process.argv.indexOf('--only');
  const only = onlyIdx > 0 ? new Set(process.argv[onlyIdx + 1].split(',')) : null;
  for (const spec of ASSET_SPECS) {
    if (only && !only.has(spec.id)) continue;
    const rigged = join(ROOT, 'scripts', '.cache', 'raw', `${spec.id}__rigged_character.glb`);
    const raw = join(ROOT, 'scripts', '.cache', 'raw', `${spec.id}.glb`);
    const input = existsSync(rigged) ? rigged : raw;
    if (!existsSync(input)) continue;
    const out = await optimizeAsset(spec, input, { skinned: input === rigged });
    console.log(`${spec.id}: ${out.trianglesBefore} → ${out.triangles} tris, ${(out.bytes / 1024).toFixed(0)} KB`);
  }
}
