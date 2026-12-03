#!/usr/bin/env node
// Builds public/assets/manifest.json from asset-specs.mjs + scripts/meshy/state.json.
// The game only trusts this manifest: an asset is loaded from disk only when its
// status is "generated" and the file exists; otherwise the procedural placeholder
// is used and the asset is reported as missing in the developer overlay.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ASSET_SPECS } from '../meshy/asset-specs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function buildManifest() {
  const statePath = join(ROOT, 'scripts', 'meshy', 'state.json');
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { assets: {} };
  const ovPath = join(ROOT, 'scripts', 'asset-optimization', 'wheel-overrides.json');
  const overrides = existsSync(ovPath) ? JSON.parse(readFileSync(ovPath, 'utf8')) : {};
  const assets = ASSET_SPECS.map((spec) => {
    const a = state.assets[spec.id];
    const file = a?.output?.path ? join(ROOT, 'public', a.output.path) : null;
    const generated = a?.status === 'generated' && file !== null && existsSync(file);
    return {
      id: spec.id,
      category: spec.category,
      kind: spec.kind,
      theme: spec.theme ?? null,
      status: generated ? 'generated' : a?.error ? 'failed' : 'missing',
      path: generated ? a.output.path : null,
      fit: spec.fit,
      collider: spec.collider,
      rigged: generated ? !!a.rigged : false,
      animations: generated ? a.animations ?? {} : {},
      triangles: generated ? a.output.triangles : null,
      bytes: generated ? a.output.bytes : null,
      bounds: generated ? a.output.bounds : null,
      // karts: wheel nodes split out by split-kart-wheels.mjs and the mesh axis the kart faces
      wheels: generated && a.wheels ? a.wheels : null,
      forward: overrides[spec.id]?.forward ?? null,
      meshy: a
        ? {
            previewTaskId: a.stages?.preview?.taskId ?? null,
            refineTaskId: a.stages?.refine?.taskId ?? null,
            rigTaskId: a.stages?.rig?.taskId ?? null,
            generatedAt: a.completedAt ?? null,
          }
        : null,
      prompt: spec.prompt,
      source: generated ? 'Meshy AI text-to-3D (generated for this project)' : null,
    };
  });
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    summary: {
      total: assets.length,
      generated: assets.filter((a) => a.status === 'generated').length,
      missing: assets.filter((a) => a.status !== 'generated').map((a) => a.id),
    },
    assets,
  };
  const out = join(ROOT, 'public', 'assets', 'manifest.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`[manifest] ${manifest.summary.generated}/${manifest.summary.total} generated → public/assets/manifest.json`);
  return manifest;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) buildManifest();
