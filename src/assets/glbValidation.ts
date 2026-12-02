/**
 * Cheap structural checks run before handing a buffer to GLTFLoader, so a
 * wrong file type produces a clear message instead of a parser stack trace.
 */
export type ModelFileCheck =
  | { ok: true; format: 'glb' | 'gltf' }
  | { ok: false; reason: string };

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"

export function inspectModelBuffer(buffer: ArrayBuffer): ModelFileCheck {
  if (buffer.byteLength < 20) return { ok: false, reason: 'The file is empty or too small to be a 3D model.' };

  const view = new DataView(buffer);
  if (view.getUint32(0, true) === GLB_MAGIC) {
    const version = view.getUint32(4, true);
    if (version !== 2) return { ok: false, reason: `GLB version ${version} is not supported (glTF 2.0 required).` };
    const declared = view.getUint32(8, true);
    if (declared > buffer.byteLength) {
      return { ok: false, reason: 'The GLB file is truncated (incomplete download or corrupted file).' };
    }
    if (view.getUint32(16, true) !== CHUNK_JSON) return { ok: false, reason: 'The GLB file has no JSON chunk.' };
    return { ok: true, format: 'glb' };
  }

  // Not binary glTF: maybe a .gltf JSON file.
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 64));
  const firstChar = head.find((b) => b !== 0x20 && b !== 0x0a && b !== 0x0d && b !== 0x09 && b !== 0xef && b !== 0xbb && b !== 0xbf);
  if (firstChar !== 0x7b /* { */) {
    return { ok: false, reason: 'This is not a glTF/GLB model. Export the model as .glb (glTF 2.0 binary).' };
  }
  let json: { asset?: { version?: string }; buffers?: Array<{ uri?: string }>; images?: Array<{ uri?: string }> };
  try {
    json = JSON.parse(new TextDecoder().decode(buffer));
  } catch {
    return { ok: false, reason: 'The .gltf file contains invalid JSON.' };
  }
  if (!json.asset?.version?.startsWith('2')) {
    return { ok: false, reason: 'Only glTF 2.0 files are supported.' };
  }
  return { ok: true, format: 'gltf' };
}

/** URIs a .gltf references that are not embedded (data:) — unusable for local import. */
export function externalResourceUris(buffer: ArrayBuffer): string[] {
  try {
    const json = JSON.parse(new TextDecoder().decode(buffer)) as {
      buffers?: Array<{ uri?: string }>;
      images?: Array<{ uri?: string }>;
    };
    return [...(json.buffers ?? []), ...(json.images ?? [])]
      .map((r) => r.uri)
      .filter((uri): uri is string => typeof uri === 'string' && !uri.startsWith('data:'));
  } catch {
    return [];
  }
}
