import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import type { BladeDefinition, SaveGame, SourceReference, VerificationStatus, VerifiedText } from '../game/types';
import { BLADE_CATEGORIES } from '../game/types';
import { Database, toStorageError } from './db/Database';
import { SAVE_VERSION, createProfile, parseSave } from './SaveGame';

interface ProfileRecord {
  key: 'player';
  version: number;
  savedAt: string;
  profile: unknown;
}

export interface LoadResult {
  save: SaveGame;
  /** Set when stored data was unreadable and a fresh profile was started. */
  recoveredFrom: string | null;
  persistent: boolean;
  isNew: boolean;
}

/**
 * Persists the player save in IndexedDB (profile + one record per item) with
 * transactional writes, debounced autosave and corruption recovery. Without
 * IndexedDB it runs in memory and says so.
 */
export class SaveSystem {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: (() => SaveGame) | null = null;
  private writing: Promise<void> = Promise.resolve();
  lastSavedAt: string | null = null;

  constructor(
    private readonly db: Database | null,
    private readonly bus: EventBus<GameEvents> | null,
    private readonly debounceMs = 1200,
  ) {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) void this.flush();
      });
      window.addEventListener('pagehide', () => void this.flush());
    }
  }

  get isPersistent(): boolean {
    return this.db !== null;
  }

  async load(now = new Date()): Promise<LoadResult> {
    if (!this.db) return { save: this.fresh(now), recoveredFrom: null, persistent: false, isNew: true };
    let record: ProfileRecord | undefined;
    let items: unknown[] = [];
    try {
      record = await this.db.get<ProfileRecord>('profile', 'player');
      items = await this.db.getAll('inventory');
    } catch (error) {
      throw toStorageError(error);
    }
    if (!record) return { save: this.fresh(now), recoveredFrom: null, persistent: true, isNew: true };
    try {
      const save = parseSave({ version: record.version, savedAt: record.savedAt, profile: record.profile, inventory: items }, now);
      save.profile.lastPlayedAt = now.toISOString();
      this.lastSavedAt = record.savedAt;
      return { save, recoveredFrom: null, persistent: true, isNew: false };
    } catch (error) {
      // Keep the unreadable data for manual recovery, start fresh.
      const key = `corrupt-${now.getTime()}`;
      await this.db.put('kv', { key, data: { record, items }, error: String(error) }).catch(() => undefined);
      return { save: this.fresh(now), recoveredFrom: `${String(error instanceof Error ? error.message : error)} (kept as ${key})`, persistent: true, isNew: true };
    }
  }

  /** Debounced autosave: the latest state wins. */
  schedule(getSave: () => SaveGame): void {
    this.pending = getSave;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.debounceMs);
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    const getSave = this.pending;
    this.pending = null;
    if (!getSave) return this.writing;
    return this.write(getSave());
  }

  /** Atomic write of profile + inventory. */
  write(save: SaveGame): Promise<void> {
    const savedAt = new Date().toISOString();
    this.writing = this.writing.then(async () => {
      if (!this.db) return;
      try {
        await this.db.transaction(['profile', 'inventory'], 'readwrite', (tx) => {
          tx.objectStore('profile').put({ key: 'player', version: SAVE_VERSION, savedAt, profile: save.profile } satisfies ProfileRecord);
          const inventory = tx.objectStore('inventory');
          inventory.clear();
          for (const item of save.inventory) inventory.put(item);
        });
        this.lastSavedAt = savedAt;
        this.bus?.emit('SAVE_COMPLETED', { savedAt, items: save.inventory.length });
      } catch (error) {
        const e = toStorageError(error);
        this.bus?.emit('SAVE_FAILED', { message: e.message });
        throw e;
      }
    });
    return this.writing;
  }

  async clear(): Promise<void> {
    clearTimeout(this.timer);
    this.pending = null;
    if (!this.db) return;
    await this.db.transaction(['profile', 'inventory'], 'readwrite', (tx) => {
      tx.objectStore('profile').clear();
      tx.objectStore('inventory').clear();
    });
  }

  private fresh(now: Date): SaveGame {
    return { schema: 'tactical-blades.save', version: SAVE_VERSION, savedAt: now.toISOString(), profile: createProfile(now), inventory: [] };
  }
}

/** Validates a developer-created blade definition from storage/import. */
export function sanitizeLocalBlade(raw: unknown): BladeDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Partial<BladeDefinition>;
  if (typeof b.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(b.id) || typeof b.displayName !== 'string' || !b.displayName.trim()) return null;
  const category = (BLADE_CATEGORIES as readonly string[]).includes(b.category as string) ? b.category! : 'custom-design';
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const text = (v: unknown): VerifiedText | null => {
    if (!v || typeof v !== 'object') return null;
    const t = v as { text?: unknown; status?: unknown; sources?: unknown };
    if (typeof t.text !== 'string') return null;
    const status: VerificationStatus = t.status === 'verified' || t.status === 'unknown' ? t.status : 'unverified';
    const sources = Array.isArray(t.sources) ? (t.sources as SourceReference[]).filter((s) => s && typeof s.label === 'string') : [];
    // "Verified" requires at least one real https source.
    const verified = status === 'verified' && sources.some((s) => typeof s.url === 'string' && /^https:\/\//.test(s.url));
    return { text: t.text.slice(0, 4000), status: status === 'verified' && !verified ? 'unverified' : status, sources };
  };
  return {
    id: b.id,
    displayName: b.displayName.slice(0, 120),
    manufacturerId: typeof b.manufacturerId === 'string' ? b.manufacturerId : 'fictional',
    manufacturerLabel: typeof b.manufacturerLabel === 'string' ? b.manufacturerLabel.slice(0, 80) : undefined,
    collectionIds: list(b.collectionIds),
    category,
    historicalPeriod: text(b.historicalPeriod),
    countryOfOrigin: text(b.countryOfOrigin),
    history: text(b.history),
    designHeritage: text(b.designHeritage),
    visualCharacteristics: typeof b.visualCharacteristics === 'string' ? b.visualCharacteristics.slice(0, 2000) : '',
    gameDescription: typeof b.gameDescription === 'string' ? b.gameDescription.slice(0, 2000) : '',
    assetId: typeof b.assetId === 'string' ? b.assetId : null,
    thumbnailPath: typeof b.thumbnailPath === 'string' ? b.thumbnailPath : null,
    variantIds: list(b.variantIds),
    rarity: (['standard', 'uncommon', 'rare', 'epic', 'collector'] as const).includes(b.rarity as 'rare') ? b.rarity! : 'standard',
    collectionValue: typeof b.collectionValue === 'number' && b.collectionValue >= 0 ? Math.floor(b.collectionValue) : 0,
    unlock: { kind: 'none' },
    availability: b.availability === 'available' || b.availability === 'unavailable' ? b.availability : 'catalog-only',
    collectible: b.collectible !== false,
    tags: list(b.tags).slice(0, 20),
    metadataStatus: b.metadataStatus === 'verified' ? 'verified' : b.metadataStatus === 'unknown' ? 'unknown' : 'unverified',
    sources: Array.isArray(b.sources) ? b.sources.filter((s) => s && typeof s.label === 'string').map((s) => ({ label: s.label.slice(0, 200), url: typeof s.url === 'string' && /^https:\/\//.test(s.url) ? s.url : null, accessedAt: typeof s.accessedAt === 'string' ? s.accessedAt : null })) : [],
    addedAt: typeof b.addedAt === 'string' ? b.addedAt : new Date().toISOString(),
    origin: 'local',
  };
}

/** Browser-local developer catalog entries (IndexedDB "catalogLocal"). */
export class LocalCatalogStore {
  constructor(private readonly db: Database) {}

  async list(): Promise<BladeDefinition[]> {
    return (await this.db.getAll<unknown>('catalogLocal')).map(sanitizeLocalBlade).filter((b): b is BladeDefinition => !!b);
  }

  async put(blade: BladeDefinition): Promise<void> {
    const clean = sanitizeLocalBlade(blade);
    if (!clean) throw new Error('Invalid catalog entry (id must be kebab-case and a name is required).');
    await this.db.put('catalogLocal', clean);
  }

  async remove(id: string): Promise<void> {
    await this.db.delete('catalogLocal', id);
  }

  async replaceAll(blades: BladeDefinition[]): Promise<void> {
    await this.db.transaction(['catalogLocal'], 'readwrite', (tx) => {
      const store = tx.objectStore('catalogLocal');
      store.clear();
      for (const b of blades) store.put(b);
    });
  }
}

/** Generated thumbnails (IndexedDB "thumbnails"), keyed by asset revision. */
export class ThumbnailCache {
  constructor(private readonly db: Database | null) {}

  async get(key: string): Promise<Blob | null> {
    if (!this.db) return null;
    const record = await this.db.get<{ key: string; blob: Blob }>('thumbnails', key).catch(() => undefined);
    return record?.blob ?? null;
  }

  async put(key: string, blob: Blob): Promise<void> {
    await this.db?.put('thumbnails', { key, blob, createdAt: Date.now() });
  }

  async clear(): Promise<void> {
    await this.db?.clear('thumbnails');
  }
}
