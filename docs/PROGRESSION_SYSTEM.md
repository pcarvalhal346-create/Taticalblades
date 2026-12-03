# Progression System

All progression is fictional and deterministic. There is no monetisation, no
loot boxes and no gambling mechanic. Rewards depend only on real, available
content and on events that actually happened.

## Experience (`src/game/Progression.ts`)

| Event | XP | Ledger key (granted once) |
| --- | --- | --- |
| First inspection of an available model (bench visible) | 25 | `inspect:<bladeId>` |
| Discovering an available catalog entry (opening its details) | 10 | `discover:<bladeId>` |
| Saving a valid imported asset through the import workflow | 50 | `import:<assetId>` |
| Completing a collection | per collection (250–1000) | `collection:<id>` |
| Unlocking an achievement | per achievement (25–300) | `achievement:<id>` |
| Missions (Phase M5): first completion, first Shadow/Ghost, each extracted intel, per-run field pay | see `docs/MISSION_SYSTEM.md` | `mission:<id>:…` |

Every grant goes through `grantReward(profile, key, xp, credits = 0)` (credits
are the fictional mission currency, Phase M5), which records the key
in `profile.rewardLedger`. Reloads, rapid clicks, backup restores and retries
can never grant the same reward twice. Unavailable/synthetic entries grant
nothing.

## Levels & tiers

Thresholds: 0, 100, 250, 500, 900, 1500, 2400, 3600, 5200, 7500, 10500,
14500 XP (levels 1–12). Tiers: Apprentice (L1), Enthusiast (L3), Collector
(L5), Specialist (L7), Curator (L9), Master Collector (L11).
`PLAYER_LEVEL_CHANGED` fires when a grant crosses a threshold.

## Achievements (`src/game/Achievements.ts`)

| Id | Condition |
| --- | --- |
| first-inspection | Inspect a model |
| first-collection-item | Own at least one item |
| curator | Discover 10 available entries |
| personal-favorites | 5 favourites (items + catalog entries) |
| collection-complete | Complete one collection |
| master-of-details | Inspect in both bench and floating modes |
| photo-archive | Capture and save a photo |
| museum-curator | Complete three collections |
| first-operation | Complete any mission |
| unseen | Finish a mission with the Ghost rank |
| full-dossier | Extract with every intel item of a mission (over any runs) |
| quartermaster | Requisition every mission knife |

Evaluated after every state change; unlock timestamps persist; duplicates are
impossible (already-unlocked ids are skipped). Notifications are small,
non-blocking cards that never take focus or pointer input.

## Collections (`src/game/Collections.ts`)

* Members: blades listing the collection in `collectionIds` (or, for *Master
  Collector*, every collectible catalog entry — including entries awaiting
  an asset, which block completion). Synthetic and non-collectible entries
  never count.
* **Duplicates count once.** Owning three copies of a model fills one slot.
* **Required finishes**: e.g. *Black Edition* only counts items with the
  `black-edition` finish.
* **Placeholders block completion.** A member without an available asset is
  shown as "awaiting asset"; the collection cannot complete until it is
  available — catalog slots are never counted as acquired.
* Empty collections are never complete.
* Completion is recomputed from saved state on every load, so it stays
  consistent after reloads and restores; the reward is guarded by the ledger.

## Inventory rules

* Items are created only for collectible, available entries.
* Multiple instances per model are allowed (each with its own finish,
  condition, name, shelf and history).
* Removal is limited to items from imported/developer/local content and always
  needs confirmation; collection items from bundled content are protected.
