import type { AssetReport } from '../assets/AssetAnalyzer';
import type { CatalogEntry } from '../data/catalogTypes';
import { sanitizePresentation, type AssetPresentation } from '../data/presentation';
import { Database, StorageError, toStorageError } from './db/Database';

/** Compact statistics stored alongside an imported asset. */
export interface StoredAssetStats {
  triangles: number;
  vertices: number;
  meshes: number;
  materials: number;
  textures: number;
  maxTextureSize: number;
  textureMemoryBytes: number;
  boundsSize: [number, number, number];
}

export interface StoredAssetRecord {
  id: string;
  fileName: string;
  byteLength: number;
  importedAt: number;
  updatedAt: number;
  /** Catalog metadata including provenance/licence fields. */
  entry: CatalogEntry;
  presentation: AssetPresentation;
  stats: StoredAssetStats;
  /** Small preview image (PNG/WebP), if one was generated. */
  thumbnail: Blob | null;
}

interface BlobRecord {
  id: string;
  data: Blob;
}

export function statsFromReport(report: AssetReport): StoredAssetStats {
  return {
    triangles: report.triangles,
    vertices: report.vertices,
    meshes: report.meshes,
    materials: report.materials,
    textures: report.textures.length,
    maxTextureSize: report.maxTextureSize,
    textureMemoryBytes: report.textureMemoryBytes,
    boundsSize: report.boundsSize,
  };
}

/**
 * Browser-local library of imported GLB assets (IndexedDB). Metadata and
 * binary data are written in one transaction so a record never exists
 * without its file.
 */
export class AssetLibrary {
  private readonly listeners = new Set<() => void>();

  constructor(private readonly db: Database) {}

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async list(): Promise<StoredAssetRecord[]> {
    const records = await this.db.getAll<StoredAssetRecord>('assets');
    return records
      .map((r) => ({ ...r, presentation: sanitizePresentation(r.presentation) }))
      .sort((a, b) => b.importedAt - a.importedAt);
  }

  async get(id: string): Promise<StoredAssetRecord | undefined> {
    const record = await this.db.get<StoredAssetRecord>('assets', id);
    return record && { ...record, presentation: sanitizePresentation(record.presentation) };
  }

  async getFile(id: string): Promise<Blob> {
    const record = await this.db.get<BlobRecord>('assetBlobs', id);
    if (!record) throw new StorageError('failed', 'The stored model file is missing. Re-import the GLB.');
    return record.data;
  }

  async save(record: StoredAssetRecord, file: Blob | null): Promise<void> {
    try {
      await this.db.transaction(['assets', 'assetBlobs'], 'readwrite', (tx) => {
        tx.objectStore('assets').put(record);
        if (file) tx.objectStore('assetBlobs').put({ id: record.id, data: file } satisfies BlobRecord);
      });
    } catch (error) {
      throw toStorageError(error);
    }
    this.emit();
  }

  /** Update metadata/presentation only. */
  async update(id: string, patch: Partial<Pick<StoredAssetRecord, 'entry' | 'presentation' | 'thumbnail'>>): Promise<StoredAssetRecord> {
    const existing = await this.get(id);
    if (!existing) throw new StorageError('failed', 'Asset not found in the library.');
    const next: StoredAssetRecord = { ...existing, ...patch, updatedAt: Date.now() };
    await this.db.put('assets', next);
    this.emit();
    return next;
  }

  async remove(id: string): Promise<void> {
    await this.db.transaction(['assets', 'assetBlobs'], 'readwrite', (tx) => {
      tx.objectStore('assets').delete(id);
      tx.objectStore('assetBlobs').delete(id);
    });
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
