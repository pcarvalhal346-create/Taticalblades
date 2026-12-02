/**
 * Small promise-based IndexedDB wrapper with ordered schema migrations.
 *
 * MIGRATIONS[i] upgrades the database from version i to i+1. Never edit a
 * released migration — append a new one. Large binaries (GLB files) live
 * here, never in localStorage.
 */
export type Migration = (db: IDBDatabase, tx: IDBTransaction) => void;

export const DB_NAME = 'tactical-blades';

export const MIGRATIONS: Migration[] = [
  // v1 (Phase 02): imported asset library.
  (db) => {
    db.createObjectStore('assets', { keyPath: 'id' });
    db.createObjectStore('assetBlobs', { keyPath: 'id' });
  },
  // v2 (Phase 03): player save, inventory, local catalog, thumbnails, misc.
  (db) => {
    db.createObjectStore('profile', { keyPath: 'key' });
    const inventory = db.createObjectStore('inventory', { keyPath: 'instanceId' });
    inventory.createIndex('bladeId', 'bladeId', { unique: false });
    db.createObjectStore('catalogLocal', { keyPath: 'id' });
    db.createObjectStore('thumbnails', { keyPath: 'key' });
    db.createObjectStore('kv', { keyPath: 'key' });
  },
];

export class StorageError extends Error {
  constructor(
    readonly kind: 'unavailable' | 'quota' | 'blocked' | 'failed',
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

export function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  const name = (error as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') {
    return new StorageError('quota', 'Device storage is full or the browser storage quota was exceeded.', error);
  }
  return new StorageError('failed', `Browser storage operation failed${name ? ` (${name})` : ''}.`, error);
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(toStorageError(req.error));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(toStorageError(tx.error));
    tx.onerror = () => reject(toStorageError(tx.error));
  });
}

export class Database {
  private constructor(readonly db: IDBDatabase) {}

  static async open(
    factory: IDBFactory | null = globalThis.indexedDB ?? null,
    name = DB_NAME,
    migrations: readonly Migration[] = MIGRATIONS,
  ): Promise<Database> {
    if (!factory) throw new StorageError('unavailable', 'This browser does not provide IndexedDB storage.');
    return new Promise((resolve, reject) => {
      let req: IDBOpenDBRequest;
      try {
        req = factory.open(name, migrations.length);
      } catch (error) {
        reject(new StorageError('unavailable', 'Browser storage is disabled (private mode or blocked by settings).', error));
        return;
      }
      req.onupgradeneeded = (event) => {
        const tx = req.transaction!;
        for (let v = event.oldVersion; v < migrations.length; v++) migrations[v](req.result, tx);
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another tab upgraded the schema: close so it can proceed.
        db.onversionchange = () => db.close();
        resolve(new Database(db));
      };
      req.onerror = () => reject(new StorageError('unavailable', 'Browser storage could not be opened.', req.error));
      req.onblocked = () => reject(new StorageError('blocked', 'Storage upgrade is blocked by another open tab of the game. Close other tabs and reload.'));
    });
  }

  get version(): number {
    return this.db.version;
  }

  async get<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
    const tx = this.db.transaction(store, 'readonly');
    return request(tx.objectStore(store).get(key)) as Promise<T | undefined>;
  }

  async getAll<T>(store: string): Promise<T[]> {
    const tx = this.db.transaction(store, 'readonly');
    return request(tx.objectStore(store).getAll()) as Promise<T[]>;
  }

  async getAllByIndex<T>(store: string, index: string, key: IDBValidKey): Promise<T[]> {
    const tx = this.db.transaction(store, 'readonly');
    return request(tx.objectStore(store).index(index).getAll(key)) as Promise<T[]>;
  }

  async put<T>(store: string, value: T): Promise<void> {
    await this.transaction([store], 'readwrite', (tx) => {
      tx.objectStore(store).put(value);
    });
  }

  async delete(store: string, key: IDBValidKey): Promise<void> {
    await this.transaction([store], 'readwrite', (tx) => {
      tx.objectStore(store).delete(key);
    });
  }

  async clear(store: string): Promise<void> {
    await this.transaction([store], 'readwrite', (tx) => {
      tx.objectStore(store).clear();
    });
  }

  /** Atomic multi-store write: everything commits or nothing does. */
  async transaction(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => void): Promise<void> {
    let tx: IDBTransaction;
    try {
      tx = this.db.transaction(stores, mode);
    } catch (error) {
      throw toStorageError(error);
    }
    const finished = done(tx);
    try {
      work(tx);
    } catch (error) {
      tx.abort();
      await finished.catch(() => undefined);
      throw toStorageError(error);
    }
    await finished;
  }

  close(): void {
    this.db.close();
  }
}

export interface StorageEstimate {
  usage: number;
  quota: number;
  persisted: boolean | null;
}

export async function estimateStorage(): Promise<StorageEstimate | null> {
  try {
    const storage = navigator.storage;
    if (!storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await storage.estimate();
    const persisted = storage.persisted ? await storage.persisted() : null;
    return { usage, quota, persisted };
  } catch {
    return null;
  }
}

/** Ask the browser not to evict our data automatically (may be refused). */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
