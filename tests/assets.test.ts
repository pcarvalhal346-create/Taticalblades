import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { inspectModelBuffer, externalResourceUris } from '../src/assets/glbValidation';
import { computeAutoOrientation, countTriangles, prepareModel } from '../src/assets/ModelPreparer';
import { applyCosmeticVariant } from '../src/assets/MaterialVariants';
import { fetchWithProgress } from '../src/assets/fetchWithProgress';
import { AssetLoadError } from '../src/assets/AssetErrors';

function glb(version = 2, declaredLength?: number): ArrayBuffer {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"}}  ');
  const total = 12 + 8 + json.byteLength;
  const buf = new ArrayBuffer(total);
  const v = new DataView(buf);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, version, true);
  v.setUint32(8, declaredLength ?? total, true);
  v.setUint32(12, json.byteLength, true);
  v.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buf, 20).set(json);
  return buf;
}
const text = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe('inspectModelBuffer', () => {
  it('accepts GLB 2.0 and glTF JSON', () => {
    expect(inspectModelBuffer(glb())).toEqual({ ok: true, format: 'glb' });
    expect(inspectModelBuffer(text('{"asset":{"version":"2.0"},"meshes":[]}'))).toEqual({ ok: true, format: 'gltf' });
  });

  it('rejects wrong files with readable reasons', () => {
    const reason = (b: ArrayBuffer) => {
      const r = inspectModelBuffer(b);
      return r.ok ? '' : r.reason;
    };
    expect(reason(new ArrayBuffer(4))).toMatch(/empty or too small/);
    expect(reason(glb(1))).toMatch(/version 1/);
    expect(reason(glb(2, 99999))).toMatch(/truncated/);
    expect(reason(text('\x89PNG this is an image file ......'))).toMatch(/not a glTF/);
    expect(reason(text('{"asset":{"version":"1.0"},"x":1}'))).toMatch(/glTF 2.0/);
    expect(reason(text('{ broken json ....................'))).toMatch(/invalid JSON/);
  });

  it('lists external resources of a .gltf', () => {
    const buf = text('{"asset":{"version":"2.0"},"buffers":[{"uri":"model.bin"},{"uri":"data:abc"}],"images":[{"uri":"tex.png"}]}');
    expect(externalResourceUris(buf)).toEqual(['model.bin', 'tex.png']);
  });
});

describe('prepareModel', () => {
  const makeModel = (w: number, h: number, d: number, offset = new Vector3(5, 3, -2)) => {
    const root = new Group();
    const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshStandardMaterial());
    mesh.position.copy(offset);
    root.add(mesh);
    return root;
  };

  it('centres, scales to display size and reports stats', () => {
    const prepared = prepareModel(makeModel(0.2, 0.04, 0.01), { displaySize: 2 });
    expect(prepared.size.x).toBeCloseTo(2);
    expect(prepared.size.y).toBeCloseTo(0.4);
    expect(prepared.stats.triangles).toBe(12);
    expect(prepared.stats.meshes).toBe(1);
    expect(prepared.stats.sourceSize[0]).toBeCloseTo(0.2);
    const center = new Vector3();
    prepared.pivot.updateMatrixWorld(true);
    // The mesh centre must land on the pivot origin.
    prepared.root.children[0].getWorldPosition(center);
    expect(center.length()).toBeLessThan(1e-6);
  });

  it('auto-orients an upright model so the longest axis is horizontal and thinnest faces the camera', () => {
    const prepared = prepareModel(makeModel(0.01, 0.3, 0.05), { displaySize: 3, autoOrient: true });
    expect(prepared.size.x).toBeCloseTo(3);
    expect(prepared.size.y).toBeCloseTo(0.5);
    expect(prepared.size.z).toBeCloseTo(0.1);
    expect(computeAutoOrientation(new Vector3(3, 1, 0.2))).toBeNull();
    expect(computeAutoOrientation(new Vector3(1, 1.05, 1))).toBeNull();
  });

  it('detach() restores the original model root', () => {
    const root = makeModel(1, 1, 1);
    const prepared = prepareModel(root, { displaySize: 1 });
    prepared.detach();
    expect(root.parent).toBeNull();
    expect(root.position.length()).toBe(0);
  });

  it('counts indexed and non-indexed triangles', () => {
    const indexed = new BoxGeometry();
    expect(countTriangles(indexed)).toBe(12);
    expect(countTriangles(indexed.toNonIndexed())).toBe(12);
  });
});

describe('applyCosmeticVariant', () => {
  it('applies matching overrides and restores originals', () => {
    const body = new MeshStandardMaterial({ name: 'Blade_Body', color: 0x112233, metalness: 0.2, roughness: 0.7 });
    const other = new MeshStandardMaterial({ name: 'handle', color: 0x445566 });
    const root = new Group().add(new Mesh(new BoxGeometry(), body), new Mesh(new BoxGeometry(), other));
    const variant = { id: 'v', name: 'V', swatch: '#ffffff', overrides: [{ materialMatch: 'blade', color: '#ffffff', metalness: 1 }] };
    expect(applyCosmeticVariant(root, variant)).toBe(1);
    expect(body.metalness).toBe(1);
    expect(other.color.getHex()).toBe(0x445566);
    applyCosmeticVariant(root, null);
    expect(body.color.getHex()).toBe(0x112233);
    expect(body.metalness).toBe(0.2);
  });
});

describe('fetchWithProgress', () => {
  const streamResponse = (chunks: Uint8Array[], total: number) =>
    new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(x)); c.close(); } }), {
      headers: { 'content-length': String(total) },
    });

  it('streams with progress', async () => {
    const progress: number[] = [];
    const buf = await fetchWithProgress('x.glb', {
      fetchImpl: async () => streamResponse([new Uint8Array(3), new Uint8Array(5)], 8),
      onProgress: ({ loaded }) => progress.push(loaded),
    });
    expect(buf.byteLength).toBe(8);
    expect(progress).toEqual([0, 3, 8]);
  });

  it('maps 404 and network errors', async () => {
    await expect(fetchWithProgress('x', { fetchImpl: async () => new Response('', { status: 404 }) })).rejects.toMatchObject({ kind: 'not-found' });
    await expect(fetchWithProgress('x', { fetchImpl: async () => new Response('', { status: 503 }) })).rejects.toMatchObject({ kind: 'http', retryable: true });
    await expect(fetchWithProgress('x', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } })).rejects.toMatchObject({ kind: 'network' });
    const spaFallback = async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
    await expect(fetchWithProgress('x', { fetchImpl: spaFallback })).rejects.toMatchObject({ kind: 'not-found' });
  });

  it('times out a stalled download', async () => {
    vi.useFakeTimers();
    const hanging: typeof fetch = (_url, init) =>
      new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const promise = fetchWithProgress('x', { fetchImpl: hanging, stallTimeoutMs: 1000 });
    const assertion = expect(promise).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(1100);
    await assertion;
    vi.useRealTimers();
  });

  it('reports user cancellation as aborted', async () => {
    const controller = new AbortController();
    const hanging: typeof fetch = (_url, init) =>
      new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const promise = fetchWithProgress('x', { fetchImpl: hanging, signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(AssetLoadError);
    await expect(promise).rejects.toMatchObject({ kind: 'aborted' });
  });
});
