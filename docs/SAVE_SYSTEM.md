# Save System

## Storage layout

| Store | Where | Content |
| --- | --- | --- |
| `localStorage["tactical-blades.settings"]` | localStorage | Small preferences (graphics, lighting, developer mode). |
| `profile` (key `player`) | IndexedDB | `{ version, savedAt, profile }` |
| `inventory` (key `instanceId`, index `bladeId`) | IndexedDB | One record per owned item |
| `assets` + `assetBlobs` | IndexedDB | Imported GLB metadata + binary (Phase 02) |
| `catalogLocal` | IndexedDB | Developer catalog entries (browser-local) |
| `thumbnails` | IndexedDB | Generated thumbnails keyed `assetId@revision` |
| `kv` | IndexedDB | Misc., e.g. preserved corrupted saves |

Large binaries are never stored in localStorage.

## Database migrations

`src/state/db/Database.ts → MIGRATIONS[i]` upgrades the IndexedDB schema from
version *i* to *i+1* (v1: asset library, v2: player data stores). Never edit a
released migration; append one. Another open tab blocking an upgrade produces
a clear "close other tabs" message.

## Save-game schema & migrations

`src/state/SaveGame.ts`:

* `SAVE_VERSION` (currently 3). `SAVE_MIGRATIONS[v]` upgrades v → v+1.
  v1→v2 rebuilds the reward ledger from past first-inspections so those rewards
  can never be granted twice. v2→v3 (Phase M5) adds `profile.armoury`
  (credits 0, the issued karambit, no finishes, karambit equipped) and
  `profile.missions` (empty records).
* `sanitizeArmoury()` keeps credits ≥ 0, always includes issued knives,
  accepts only id-shaped knife/finish ids; `sanitizeMissionRecords()` drops
  records without a valid mission id, duplicates and unknown ranks.
* `parseSave()` migrates, then sanitises field by field: unknown values fall
  back to defaults, invalid inventory items are dropped (never guessed),
  duplicates removed.
* A save from a **newer** game version is refused (never silently downgraded).

## Writing

* `GameSession` mutates state synchronously and calls
  `SaveSystem.schedule()` → debounced (1.2 s) autosave; flushed on tab hide /
  `pagehide`. *Save now* writes immediately.
* Each write is **one IndexedDB transaction** over `profile` + `inventory`
  (all or nothing). Events: `SAVE_COMPLETED` / `SAVE_FAILED`
  (quota exceeded → readable message).
* Without IndexedDB (private mode, blocked) the game runs in memory and the
  Profile screen says progress is not saved.

## Corruption recovery

If stored data cannot be parsed, the raw records are copied to `kv` under
`corrupt-<timestamp>`, a fresh profile starts, and the player is told.

## Backups (Profile → Save data)

* **Player data backup** (`.json`, schema `tactical-blades.backup` v1):
  save game, settings, local catalog entries, and an *index* of referenced
  imported GLBs. `includesAssetFiles: false` — **GLB files are not included**.
* **Asset files** are not backed up by the game. Keep your original GLBs and
  re-import them after a restore (the backup lists which files were used).
* Import validates schema, version and every field; malformed files are
  rejected with a message; restoring requires explicit confirmation and
  replaces current progress.
* Reset progress requires typing `RESET`.

## Limits

Browser storage can be cleared by the browser, the OS or the user, and quotas
vary by device. *Request persistent storage* asks the browser not to evict data
(it may refuse). No permanence is promised — export backups regularly.
