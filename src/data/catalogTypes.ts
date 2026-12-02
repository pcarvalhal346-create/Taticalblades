/**
 * Collectible catalog schema. JSON-compatible: entries can be moved to a
 * .json file or a remote feed without changing these types.
 */

export const KNIFE_CATEGORIES = [
  'karambit',
  'tracker',
  'tactical-fixed-blade',
  'folding-knife',
  'survival-knife',
  'historical-military-knife',
  'collector-edition',
] as const;

export type KnifeCategory = (typeof KNIFE_CATEGORIES)[number];

/** Non-knife entries (demonstration objects, user imports). */
export type CatalogCategory = KnifeCategory | 'demonstration' | 'imported';

export const CATEGORY_LABELS: Record<CatalogCategory, string> = {
  karambit: 'Karambit',
  tracker: 'Tracker',
  'tactical-fixed-blade': 'Tactical Fixed Blade',
  'folding-knife': 'Folding Knife',
  'survival-knife': 'Survival Knife',
  'historical-military-knife': 'Historical Military Knife',
  'collector-edition': 'Collector Edition',
  demonstration: 'Demonstration',
  imported: 'Imported',
};

export type Rarity = 'standard' | 'uncommon' | 'rare' | 'epic' | 'collector';

/**
 * Lifecycle of the 3D asset behind an entry.
 * - demo: built-in neutral demonstration object, not a collectible.
 * - placeholder: catalog slot with no licensed model yet.
 * - in-review: model present but licence/visual validation pending.
 * - licensed: model present with verified licence and attribution.
 * - user-imported: local file loaded by the player this session.
 */
export type AssetStatus = 'demo' | 'placeholder' | 'in-review' | 'licensed' | 'user-imported';

/** Override applied to materials whose name matches `materialMatch`. */
export interface MaterialOverride {
  /** Case-insensitive substring of the material name, or "*" for all. */
  materialMatch: string;
  /** Hex colour, e.g. "#3b3d40". */
  color?: string;
  metalness?: number;
  roughness?: number;
}

export interface CosmeticVariant {
  id: string;
  name: string;
  /** Hex colour shown in the swatch. */
  swatch: string;
  overrides: MaterialOverride[];
}

export interface DisplayOptions {
  /** Euler rotation in degrees applied before framing (fixes model orientation). */
  rotationDeg?: [number, number, number];
  /** Rotate so the longest axis is horizontal (useful for upright Meshy exports). */
  autoOrient?: boolean;
  /** Largest dimension in world units after normalisation. */
  displaySize?: number;
}

export interface CatalogEntry {
  id: string;
  displayName: string;
  /** Free text; fictional or configurable. Never implies a partnership. */
  manufacturer: string;
  category: CatalogCategory;
  description: string;
  /** Path relative to the site root (e.g. "assets/models/knives/x.glb"), or null. */
  modelPath: string | null;
  thumbnailPath: string | null;
  cosmeticVariants: CosmeticVariant[];
  rarity: Rarity;
  assetAuthor: string | null;
  sourceURL: string | null;
  license: string | null;
  attribution: string | null;
  assetStatus: AssetStatus;
  display?: DisplayOptions;
}
