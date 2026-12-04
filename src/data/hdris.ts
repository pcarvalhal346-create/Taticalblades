/**
 * Bundled HDR environment maps. Each one ships only with a verified licence
 * and its provenance; tests check that the file is bundled and the source is
 * an https page.
 */
export interface HdriAsset {
  /** Path relative to the site root (prefix with BASE_URL when loading). */
  path: string;
  name: string;
  sourceURL: string;
  author: string;
  license: 'CC0-1.0';
  /** Resolution of the bundled file (the source offers larger ones). */
  resolution: string;
}

export const HDRIS = {
  'blue-lagoon-night': {
    path: 'assets/hdri/blue-lagoon-night.hdr',
    name: 'Blue Lagoon Night',
    sourceURL: 'https://polyhaven.com/a/blue_lagoon_night',
    author: 'Greg Zaal (Poly Haven)',
    license: 'CC0-1.0',
    resolution: '1024×512',
  },
} as const satisfies Record<string, HdriAsset>;

export type HdriId = keyof typeof HDRIS;

/** Look up a bundled HDRI by id; null for unknown ids (level data is free text). */
export function hdriById(id: string | undefined): HdriAsset | null {
  return id !== undefined && Object.hasOwn(HDRIS, id) ? HDRIS[id as HdriId] : null;
}
