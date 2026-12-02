import { describe, expect, it } from 'vitest';
import { CATALOG, DEMO_ENTRY_ID } from '../src/data/catalog';
import { KNIFE_CATEGORIES, type CatalogEntry } from '../src/data/catalogTypes';
import { validateCatalog, validateCatalogEntry } from '../src/data/catalogValidation';

const base: CatalogEntry = {
  id: 'test-knife',
  displayName: 'Test',
  manufacturer: 'Fictional Co.',
  category: 'tracker',
  description: '',
  modelPath: 'assets/models/knives/test.glb',
  thumbnailPath: null,
  cosmeticVariants: [],
  rarity: 'rare',
  assetAuthor: 'Someone',
  sourceURL: null,
  license: 'CC-BY-4.0',
  attribution: null,
  assetStatus: 'licensed',
};

describe('catalog', () => {
  it('built-in catalog is valid', () => {
    expect(validateCatalog(CATALOG)).toEqual([]);
  });

  it('has the demo object and one slot per knife category, with no models shipped', () => {
    expect(CATALOG[0].id).toBe(DEMO_ENTRY_ID);
    for (const category of KNIFE_CATEGORIES) {
      const slot = CATALOG.find((e) => e.category === category);
      expect(slot?.assetStatus).toBe('placeholder');
      expect(slot?.modelPath).toBeNull();
    }
  });

  it('enforces licence fields for licensed assets', () => {
    expect(validateCatalogEntry(base)).toEqual([]);
    expect(validateCatalogEntry({ ...base, license: null }).join()).toMatch(/need a license/);
    expect(validateCatalogEntry({ ...base, assetAuthor: ' ' }).join()).toMatch(/assetAuthor/);
    expect(validateCatalogEntry({ ...base, modelPath: '/abs/test.glb' }).join()).toMatch(/relative/);
    expect(validateCatalogEntry({ ...base, sourceURL: 'http://insecure' }).join()).toMatch(/https/);
    expect(validateCatalogEntry({ ...base, assetStatus: 'placeholder' }).join()).toMatch(/must not have a modelPath/);
  });

  it('validates cosmetic variants', () => {
    const bad = {
      ...base,
      cosmeticVariants: [
        { id: 'a', name: 'A', swatch: 'red', overrides: [{ materialMatch: '*', roughness: 2 }] },
        { id: 'a', name: 'A2', swatch: '#000000', overrides: [] },
      ],
    };
    const problems = validateCatalogEntry(bad).join('\n');
    expect(problems).toMatch(/swatch/);
    expect(problems).toMatch(/roughness out of 0..1/);
    expect(problems).toMatch(/duplicate variant/);
  });

  it('detects duplicate ids', () => {
    expect(validateCatalog([base, base]).join()).toMatch(/duplicate id/);
  });
});
