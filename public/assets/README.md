# Static game assets

Served as-is at `assets/...`. See `docs/ASSET_PIPELINE.md` for naming,
budgets and the licence record every model needs.

- `models/knives/`: one `<catalog-id>.glb` per catalog entry. Three CC0 knives from Poly Haven are listed in `manifest.json`.
- `models/props/`: CC0 mission set dressing, listed in `src/data/missionProps.ts`.
- `hdri/`: CC0 environment maps, listed in `src/data/hdris.ts`.
- `models/workshop/`, `textures/`, `audio/`, `thumbnails/`: later phases.

The provenance table (source, author, size, processing) for every bundled
file is in `docs/ASSET_PIPELINE.md` §7.

Never commit an asset without a verified licence.
