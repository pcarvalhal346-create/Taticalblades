#!/usr/bin/env node
// Turbo Maniacs — Meshy production pipeline.
//
//   MESHY_API_KEY=... node scripts/meshy/generate.mjs [--priority 2] [--only id,id] [--concurrency 6]
//                                                     [--reserve 100] [--regen id,id] [--status] [--dry-run]
//
// Runs offline, in the asset-production phase only (never at runtime, never in
// the browser). For each spec in asset-specs.mjs:
//   1. text-to-3d preview (geometry, target polycount, triangle topology)
//   2. text-to-3d refine  (PBR textures from the texture prompt)
//   3. rigging            (characters only)
//   4. download GLB(s) to scripts/.cache/raw
//   5. optimise with glTF-Transform into public/models/<category>/<id>.glb
//   6. record provenance (task ids, credits, timestamps) in scripts/meshy/state.json
// Finally public/assets/manifest.json is rebuilt. The script is resumable: re-running
// it continues from the recorded task ids and never pays twice for a finished stage.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSET_SPECS } from './asset-specs.mjs';
import { optimizeAsset } from '../asset-optimization/optimize.mjs';
import { buildManifest } from '../asset-optimization/build-manifest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STATE_PATH = join(ROOT, 'scripts', 'meshy', 'state.json');
const RAW_DIR = join(ROOT, 'scripts', '.cache', 'raw');
const API = 'https://api.meshy.ai/openapi';

const args = parseArgs(process.argv.slice(2));
const KEY = process.env.MESHY_API_KEY;

const state = existsSync(STATE_PATH) ? JSON.parse(readFileSync(STATE_PATH, 'utf8')) : { version: 1, assets: {} };
const saveState = () => writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');

if (args.status) {
  printStatus();
  process.exit(0);
}
if (!KEY && !args['dry-run']) {
  console.error('MESHY_API_KEY is not set. Generation needs a Meshy API key (never commit it, never ship it to the browser).');
  process.exit(1);
}

const maxPriority = Number(args.priority ?? 9);
const only = args.only ? new Set(String(args.only).split(',')) : null;
const regen = args.regen ? new Set(String(args.regen).split(',')) : new Set();
const concurrency = Number(args.concurrency ?? 6);
const reserve = Number(args.reserve ?? 50);

for (const id of regen) delete state.assets[id];

const queue = ASSET_SPECS.filter((s) => s.priority <= maxPriority && (!only || only.has(s.id)))
  .sort((a, b) => a.priority - b.priority);

console.log(`[meshy] ${queue.length} asset(s) queued, concurrency ${concurrency}`);
if (args['dry-run']) {
  for (const s of queue) console.log(` - ${s.id} (${s.kind}, p${s.priority})\n   ${s.prompt}`);
  process.exit(0);
}

mkdirSync(RAW_DIR, { recursive: true });
let stopCreating = false;
let cursor = 0;
const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
  while (cursor < queue.length) {
    const spec = queue[cursor++];
    try {
      await runAsset(spec);
    } catch (err) {
      console.error(`[meshy] ${spec.id} failed: ${err.message}`);
      record(spec.id, { error: err.message });
    }
  }
});
await Promise.all(workers);
buildManifest();
printStatus();

// ───────────────────────────────────────────────────────────────────────────

async function runAsset(spec) {
  const a = (state.assets[spec.id] ??= { id: spec.id, stages: {} });
  a.prompt = spec.prompt;
  a.texturePrompt = spec.texturePrompt;
  delete a.error;

  // 1. preview
  if (!a.stages.preview?.status || a.stages.preview.status === 'FAILED') {
    await ensureCredits(5);
    const body = {
      mode: 'preview',
      prompt: spec.prompt.slice(0, 600),
      art_style: 'realistic',
      ai_model: spec.kind === 'kart-body' || spec.kind === 'character' || spec.kind === 'wheel' ? 'latest' : 'meshy-6-lite',
      topology: 'triangle',
      target_polycount: spec.polycount,
      should_remesh: true,
      symmetry_mode: spec.kind === 'kart-body' || spec.kind === 'character' || spec.kind === 'wheel' ? 'on' : 'auto',
    };
    if (spec.pose === 'a-pose') body.pose_mode = 'a-pose';
    const id = await create('/v2/text-to-3d', body);
    a.stages.preview = { taskId: id, status: 'PENDING', createdAt: new Date().toISOString() };
    saveState();
    log(spec, `preview task ${id}`);
  }
  const preview = await waitFor(`/v2/text-to-3d/${a.stages.preview.taskId}`, spec, 'preview');
  a.stages.preview.status = preview.status;
  a.stages.preview.credits = preview.consumed_credits ?? null;
  saveState();
  if (preview.status !== 'SUCCEEDED') throw new Error(`preview ${preview.status}: ${preview.task_error?.message ?? ''}`);

  // 2. refine (textures)
  if (!a.stages.refine?.status || a.stages.refine.status === 'FAILED') {
    await ensureCredits(10);
    const id = await create('/v2/text-to-3d', {
      mode: 'refine',
      preview_task_id: a.stages.preview.taskId,
      enable_pbr: true,
      texture_prompt: spec.texturePrompt.slice(0, 600),
    });
    a.stages.refine = { taskId: id, status: 'PENDING', createdAt: new Date().toISOString() };
    saveState();
    log(spec, `refine task ${id}`);
  }
  const refine = await waitFor(`/v2/text-to-3d/${a.stages.refine.taskId}`, spec, 'refine');
  a.stages.refine.status = refine.status;
  a.stages.refine.credits = refine.consumed_credits ?? null;
  a.thumbnail = refine.thumbnail_url ?? null;
  saveState();
  if (refine.status !== 'SUCCEEDED') throw new Error(`refine ${refine.status}: ${refine.task_error?.message ?? ''}`);
  const glbUrl = refine.model_urls?.glb;
  if (!glbUrl) throw new Error('refine succeeded but returned no GLB url');
  const rawPath = join(RAW_DIR, `${spec.id}.glb`);
  await download(glbUrl, rawPath);
  await downloadOptional(refine.thumbnail_url, join(RAW_DIR, `${spec.id}.png`));

  // 3. rigging (characters)
  let riggedRaw = null;
  const animationRaws = {};
  if (spec.rig) {
    try {
      if (!a.stages.rig?.status || a.stages.rig.status === 'FAILED') {
        await ensureCredits(5);
        const id = await create('/v1/rigging', { input_task_id: a.stages.refine.taskId, height_meters: 1.7 });
        a.stages.rig = { taskId: id, status: 'PENDING', createdAt: new Date().toISOString() };
        saveState();
        log(spec, `rigging task ${id}`);
      }
      const rig = await waitFor(`/v1/rigging/${a.stages.rig.taskId}`, spec, 'rig');
      a.stages.rig.status = rig.status;
      a.stages.rig.credits = rig.consumed_credits ?? null;
      saveState();
      if (rig.status === 'SUCCEEDED') {
        const urls = collectGlbUrls(rig.result ?? rig);
        a.stages.rig.outputs = Object.keys(urls);
        for (const [key, url] of Object.entries(urls)) {
          const name = key.replace(/_glb_url$/, '');
          const p = join(RAW_DIR, `${spec.id}__${name}.glb`);
          await download(url, p);
          if (/rigged_character/.test(key)) riggedRaw = p;
          else animationRaws[name] = p;
        }
      } else {
        a.stages.rig.error = rig.task_error?.message ?? rig.status;
      }
    } catch (err) {
      // Rigging is optional: an un-rigged character still loads (posed procedurally as a static mesh).
      a.stages.rig = { ...(a.stages.rig ?? {}), status: 'FAILED', error: err.message };
      log(spec, `rigging failed (${err.message}); keeping static mesh`);
    }
    saveState();
  }

  // 4. optimise into public/
  const out = await optimizeAsset(spec, riggedRaw ?? rawPath, { skinned: !!riggedRaw });
  a.output = out;
  a.rigged = !!riggedRaw;
  a.animations = {};
  for (const [name, p] of Object.entries(animationRaws)) {
    const animOut = await optimizeAsset({ ...spec, id: `${spec.id}__${name}` }, p, { skinned: true, animationOnly: true });
    a.animations[name] = animOut.path;
  }
  a.completedAt = new Date().toISOString();
  a.status = 'generated';
  saveState();
  log(spec, `done → ${out.path} (${(out.bytes / 1024).toFixed(0)} KB, ${out.triangles} tris)`);
}

async function create(path, body) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(API + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (res.ok) {
      const json = JSON.parse(text);
      if (!json.result) throw new Error(`no task id in response: ${text.slice(0, 200)}`);
      return json.result;
    }
    if (res.status === 400 && body.ai_model && /ai_model/i.test(text) && /retired|must be one of/i.test(text)) {
      delete body.ai_model; // older API revisions reject the alias; use the server default
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 8) {
      await sleep(5000 * (attempt + 1));
      continue;
    }
    if (res.status === 402) stopCreating = true;
    throw new Error(`POST ${path} → ${res.status}: ${text.slice(0, 300)}`);
  }
}

async function waitFor(path, spec, stage) {
  let last = -1;
  for (let i = 0; i < 400; i++) {
    const res = await fetch(API + path, { headers: { Authorization: `Bearer ${KEY}` } });
    if (!res.ok) {
      if (res.status >= 500 || res.status === 429) { await sleep(8000); continue; }
      throw new Error(`GET ${path} → ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const t = await res.json();
    if (t.status === 'SUCCEEDED' || t.status === 'FAILED' || t.status === 'CANCELED' || t.status === 'EXPIRED') return t;
    if (t.progress !== last && t.progress % 25 === 0) log(spec, `${stage} ${t.status} ${t.progress ?? 0}%`);
    last = t.progress;
    await sleep(7000);
  }
  throw new Error(`${stage} timed out`);
}

async function ensureCredits(needed) {
  if (stopCreating) throw new Error('out of Meshy credits');
  const res = await fetch(`${API}/v1/balance`, { headers: { Authorization: `Bearer ${KEY}` } });
  if (!res.ok) return; // balance endpoint unavailable — let the create call decide
  const { balance } = await res.json();
  if (balance - needed < reserve) {
    stopCreating = true;
    throw new Error(`credit reserve reached (balance ${balance}, reserve ${reserve})`);
  }
}

async function download(url, path) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url);
    if (res.ok) {
      writeFileSync(path, Buffer.from(await res.arrayBuffer()));
      return;
    }
    await sleep(3000 * (attempt + 1));
  }
  throw new Error(`download failed: ${url.split('?')[0]}`);
}

async function downloadOptional(url, path) {
  if (!url) return;
  try { await download(url, path); } catch { /* thumbnails are optional */ }
}

function collectGlbUrls(obj, out = {}, prefix = '') {
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' && /_glb_url$/.test(k) && v.startsWith('https://')) out[prefix + k] = v;
    else if (v && typeof v === 'object') collectGlbUrls(v, out, '');
  }
  return out;
}

function record(id, patch) {
  state.assets[id] = { ...(state.assets[id] ?? { id, stages: {} }), ...patch };
  saveState();
}

function printStatus() {
  let done = 0;
  let credits = 0;
  for (const spec of ASSET_SPECS) {
    const a = state.assets[spec.id];
    const st = a?.status === 'generated' ? 'generated' : a?.error ? `error: ${a.error}` : a ? 'in progress' : 'missing';
    if (a?.status === 'generated') done++;
    for (const s of Object.values(a?.stages ?? {})) credits += s.credits ?? 0;
    console.log(`${spec.id.padEnd(24)} p${spec.priority} ${st}${a?.rigged ? ' (rigged)' : ''}`);
  }
  console.log(`[meshy] ${done}/${ASSET_SPECS.length} generated, ${credits} credits recorded`);
}

function log(spec, msg) {
  console.log(`[meshy] ${spec.id}: ${msg}`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}
