import { KNIFE_CATEGORIES, type CatalogEntry } from './catalogTypes';

const RARITIES = ['standard', 'uncommon', 'rare', 'epic', 'collector'];
const STATUSES = ['demo', 'placeholder', 'in-review', 'licensed', 'user-imported'];
const CATEGORIES: readonly string[] = [...KNIFE_CATEGORIES, 'demonstration', 'imported'];
const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Returns a list of problems with an entry (empty = valid). Enforces the
 * licensing rule: a "licensed" entry must carry licence + author + model.
 */
export function validateCatalogEntry(entry: CatalogEntry): string[] {
  const problems: string[] = [];
  const at = `[${entry.id || '<no id>'}]`;

  if (!/^[a-z0-9][a-z0-9-]*$/.test(entry.id)) problems.push(`${at} id must be kebab-case`);
  if (!entry.displayName.trim()) problems.push(`${at} displayName is empty`);
  if (!CATEGORIES.includes(entry.category)) problems.push(`${at} unknown category "${entry.category}"`);
  if (!RARITIES.includes(entry.rarity)) problems.push(`${at} unknown rarity "${entry.rarity}"`);
  if (!STATUSES.includes(entry.assetStatus)) problems.push(`${at} unknown assetStatus "${entry.assetStatus}"`);

  if (entry.modelPath !== null) {
    if (/^https?:\/\//i.test(entry.modelPath) === false && entry.modelPath.startsWith('/')) {
      problems.push(`${at} modelPath must be relative to the site root (no leading "/")`);
    }
    if (!/\.(glb|gltf)$/i.test(entry.modelPath)) problems.push(`${at} modelPath must point to a .glb or .gltf file`);
  }

  switch (entry.assetStatus) {
    case 'placeholder':
      if (entry.modelPath !== null) problems.push(`${at} placeholder entries must not have a modelPath`);
      break;
    case 'licensed':
      if (!entry.modelPath) problems.push(`${at} licensed entries need a modelPath`);
      if (!entry.license?.trim()) problems.push(`${at} licensed entries need a license`);
      if (!entry.assetAuthor?.trim()) problems.push(`${at} licensed entries need an assetAuthor`);
      break;
    case 'in-review':
      if (!entry.modelPath) problems.push(`${at} in-review entries need a modelPath`);
      break;
  }

  if (entry.sourceURL !== null && !/^https:\/\//i.test(entry.sourceURL)) {
    problems.push(`${at} sourceURL must be an https URL or null`);
  }

  const variantIds = new Set<string>();
  for (const v of entry.cosmeticVariants) {
    if (variantIds.has(v.id)) problems.push(`${at} duplicate variant id "${v.id}"`);
    variantIds.add(v.id);
    if (!HEX.test(v.swatch)) problems.push(`${at} variant "${v.id}" swatch must be #rrggbb`);
    for (const o of v.overrides) {
      if (o.color !== undefined && !HEX.test(o.color)) problems.push(`${at} variant "${v.id}" color must be #rrggbb`);
      for (const key of ['metalness', 'roughness'] as const) {
        const value = o[key];
        if (value !== undefined && (value < 0 || value > 1)) problems.push(`${at} variant "${v.id}" ${key} out of 0..1`);
      }
    }
  }
  return problems;
}

export function validateCatalog(entries: readonly CatalogEntry[]): string[] {
  const problems = entries.flatMap(validateCatalogEntry);
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.id)) problems.push(`[${e.id}] duplicate id`);
    seen.add(e.id);
  }
  return problems;
}
