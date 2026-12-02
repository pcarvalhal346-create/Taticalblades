import { CATEGORY_LABELS, KNIFE_CATEGORIES, type CatalogEntry, type KnifeCategory } from './catalogTypes';

/**
 * Built-in catalog.
 *
 * IMPORTANT: no licensed knife models ship with Phase 01. Every knife
 * category is an empty slot (`placeholder`) until a properly licensed GLB
 * is added — see docs/ASSET_PIPELINE.md. Do not add download URLs or
 * licences that have not been verified.
 */

export const DEMO_ENTRY_ID = 'demo-calibration-specimen';

const demoEntry: CatalogEntry = {
  id: DEMO_ENTRY_ID,
  displayName: 'Calibration Specimen TB-CAL-01',
  manufacturer: 'Tactical Blades (built-in)',
  category: 'demonstration',
  description:
    'Neutral demonstration object generated in code. It is NOT a knife or a collectible: it exists to check lighting, ' +
    'reflections, materials and camera controls until licensed knife assets are added. The three inserts show polished ' +
    'steel, satin steel and a textured polymer for reference.',
  modelPath: null,
  thumbnailPath: null,
  cosmeticVariants: [
    {
      id: 'graphite',
      name: 'Graphite Coat',
      swatch: '#2c2e31',
      overrides: [{ materialMatch: 'specimen_body', color: '#2c2e31', metalness: 0.85, roughness: 0.42 }],
    },
    {
      id: 'bead-blasted',
      name: 'Bead-Blasted Steel',
      swatch: '#8d8f91',
      overrides: [{ materialMatch: 'specimen_body', color: '#8d8f91', metalness: 1, roughness: 0.5 }],
    },
    {
      id: 'desert-ceramic',
      name: 'Desert Ceramic Coat',
      swatch: '#8a7556',
      overrides: [{ materialMatch: 'specimen_body', color: '#8a7556', metalness: 0.1, roughness: 0.62 }],
    },
  ],
  rarity: 'standard',
  assetAuthor: 'Generated procedurally by the application',
  sourceURL: null,
  license: 'Part of this project',
  attribution: null,
  assetStatus: 'demo',
  presentation: { autoOrient: false },
};

const SLOT_DESCRIPTIONS: Record<KnifeCategory, string> = {
  karambit: 'Curved-blade category slot. Awaiting a licensed 3D model.',
  tracker: 'Tracker-pattern category slot. Awaiting a licensed 3D model.',
  'tactical-fixed-blade': 'Tactical fixed-blade category slot. Awaiting a licensed 3D model.',
  'folding-knife': 'Folding-knife category slot. Awaiting a licensed 3D model.',
  'survival-knife': 'Survival-knife category slot. Awaiting a licensed 3D model.',
  'historical-military-knife': 'Historical military knife category slot. Awaiting a licensed 3D model.',
  'collector-edition': 'Collector-edition category slot. Awaiting a licensed 3D model.',
};

const placeholderSlots: CatalogEntry[] = KNIFE_CATEGORIES.map((category) => ({
  id: `slot-${category}`,
  displayName: `${CATEGORY_LABELS[category]} — Empty Slot`,
  manufacturer: 'Unassigned',
  category,
  description: SLOT_DESCRIPTIONS[category],
  modelPath: null,
  thumbnailPath: null,
  cosmeticVariants: [],
  rarity: category === 'collector-edition' ? 'collector' : 'standard',
  assetAuthor: null,
  sourceURL: null,
  license: null,
  attribution: null,
  assetStatus: 'placeholder',
  presentation: { autoOrient: true },
}));

export const CATALOG: readonly CatalogEntry[] = [demoEntry, ...placeholderSlots];

export function findCatalogEntry(id: string): CatalogEntry | undefined {
  return CATALOG.find((e) => e.id === id);
}
