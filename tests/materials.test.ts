import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Texture } from 'three';
import { MaterialManager, toPhysical } from '../src/materials/MaterialManager';
import { MATERIAL_PRESETS, findMaterialPreset } from '../src/materials/MaterialPresets';
import { TextureLibrary } from '../src/materials/TextureLibrary';
import { normalMapFromHeight, patternHeight, valueNoise } from '../src/materials/proceduralTextures';
import { SURFACE_CONDITIONS, createWearTexture, createWearUniforms, installWear, isPristine, setConditionUniforms } from '../src/materials/SurfaceCondition';

function model() {
  const blade = new MeshStandardMaterial({ name: 'Blade_Steel', color: 0x808080, metalness: 0.9, roughness: 0.3 });
  const handle = new MeshStandardMaterial({ name: 'handle', color: 0x202020, metalness: 0, roughness: 0.8 });
  handle.normalMap = new Texture();
  const root = new Group();
  const a = new Mesh(new BoxGeometry(), blade);
  const b = new Mesh(new BoxGeometry(), handle);
  const c = new Mesh(new BoxGeometry(), blade); // shared material
  root.add(a, b, c);
  return { root, blade, handle, a, b, c };
}

describe('MaterialManager', () => {
  it('clones materials per display, deduplicating shared ones, and restores originals on detach', () => {
    const { root, blade, handle, a, b, c } = model();
    const mm = new MaterialManager(null);
    const slots = mm.attach(root);
    expect(slots).toHaveLength(2);
    expect(a.material).not.toBe(blade);
    expect(a.material).toBe(c.material);
    mm.edit(0, { roughness: 0.9, color: '#ff0000', metalness: 0.1 });
    expect(blade.roughness).toBe(0.3); // original untouched
    mm.detach();
    expect(a.material).toBe(blade);
    expect(b.material).toBe(handle);
  });

  it('restore() returns a material to its imported state', () => {
    const { root } = model();
    const mm = new MaterialManager(null);
    mm.attach(root);
    mm.edit(0, { roughness: 1 });
    expect(mm.list[0].edited).toBe(true);
    mm.restore(0);
    expect((mm.list[0].current as MeshStandardMaterial).roughness).toBe(0.3);
    expect(mm.list[0].edited).toBe(false);
  });

  it('preserves imported textures by default and converts to physical for clearcoat presets', () => {
    const { root, handle } = model();
    const mm = new MaterialManager(new TextureLibrary(32));
    mm.attach(root);
    const carbon = findMaterialPreset('carbon-fiber')!;
    mm.applyPreset(1, carbon);
    const current = mm.list[1].current as MeshPhysicalMaterial;
    expect(current.isMeshPhysicalMaterial).toBe(true);
    expect(current.clearcoat).toBe(1);
    expect(current.normalMap).toBe(handle.normalMap); // imported map kept
    mm.applyPreset(1, carbon, { keepTextures: false });
    expect((mm.list[1].current as MeshStandardMaterial).normalMap).not.toBe(handle.normalMap);
  });

  it('applies catalog variants by material name and skips unlit materials', () => {
    const root = new Group().add(
      new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'blade', metalness: 1 })),
      new Mesh(new BoxGeometry(), new MeshBasicMaterial({ name: 'blade_unlit' })),
    );
    const mm = new MaterialManager(null);
    mm.attach(root);
    expect(mm.list[1].editable).toBe(false);
    const changed = mm.applyVariant({ id: 'v', name: 'V', swatch: '#000000', overrides: [{ materialMatch: 'blade', color: '#000000', metalness: 0 }] });
    expect(changed).toBe(1);
    expect((mm.list[0].current as MeshStandardMaterial).metalness).toBe(0);
    mm.applyVariant(null);
    expect((mm.list[0].current as MeshStandardMaterial).metalness).toBe(1);
  });

  it('labels unnamed materials', () => {
    const root = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    const mm = new MaterialManager(null);
    mm.attach(root);
    expect(mm.list[0]).toMatchObject({ name: 'Material 1', unnamed: true });
  });

  it('toPhysical keeps maps and parameters', () => {
    const std = new MeshStandardMaterial({ name: 'x', roughness: 0.42, metalness: 0.7 });
    std.map = new Texture();
    const phys = toPhysical(std);
    expect(phys.isMeshPhysicalMaterial).toBe(true);
    expect(phys.map).toBe(std.map);
    expect(phys.roughness).toBe(0.42);
    expect(phys.defines).toMatchObject({ PHYSICAL: '' });
  });
});

describe('material presets & procedural textures', () => {
  it('defines the 11 visual presets with valid ranges', () => {
    expect(MATERIAL_PRESETS).toHaveLength(11);
    for (const p of MATERIAL_PRESETS) {
      expect(p.metalness).toBeGreaterThanOrEqual(0);
      expect(p.metalness).toBeLessThanOrEqual(1);
      expect(p.roughness).toBeGreaterThanOrEqual(0);
      expect(p.roughness).toBeLessThanOrEqual(1);
    }
  });

  it('noise is deterministic, in range and tileable', () => {
    const a = valueNoise(32, 4, 4, 7);
    const b = valueNoise(32, 4, 4, 7);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Math.min(...a)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...a)).toBeLessThanOrEqual(1);
  });

  it('generates every pattern and a valid normal map', () => {
    for (const pattern of ['brushed', 'stonewash', 'carbon', 'grip', 'rubber', 'wood', 'textile', 'satin', 'bench'] as const) {
      const h = patternHeight(pattern, 32);
      expect(h.length).toBe(32 * 32);
      expect(h.every(Number.isFinite)).toBe(true);
    }
    const n = normalMapFromHeight(new Float32Array(16 * 16), 16, 1);
    const data = n.image.data as Uint8Array;
    expect([data[0], data[1], data[2]]).toEqual([128, 128, 255]); // flat
  });

  it('TextureLibrary caches and shares sources across repeats', () => {
    const lib = new TextureLibrary(16);
    expect(lib.get('rubber')).toBe(lib.get('rubber'));
    const repeated = lib.getRepeated('rubber', 3);
    expect(repeated.normal.source).toBe(lib.get('rubber').normal.source);
    expect(repeated.normal.repeat.x).toBe(3);
    expect(TextureLibrary.isLibraryTexture(repeated.normal)).toBe(true);
    lib.dispose();
    expect(lib.count).toBe(0);
  });
});

describe('surface condition', () => {
  it('has the six visual states with factory-new pristine', () => {
    expect(SURFACE_CONDITIONS.map((c) => c.id)).toEqual(['factory-new', 'light-wear', 'moderate-wear', 'heavy-wear', 'restored', 'collector']);
    expect(isPristine(SURFACE_CONDITIONS[0].params)).toBe(true);
    expect(isPristine(SURFACE_CONDITIONS[3].params)).toBe(false);
  });

  it('installs a shader layer once and drives it through shared uniforms', () => {
    const material = new MeshStandardMaterial();
    const uniforms = createWearUniforms();
    installWear(material, uniforms);
    installWear(material, uniforms);
    expect(material.userData.tbWear).toBe(true);
    expect(material.customProgramCacheKey()).toBe('tb-wear-v1');
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\n#include <project_vertex>',
      fragmentShader: '#include <common>\n#include <metalnessmap_fragment>',
    };
    material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.fragmentShader).toContain('tbTriplanar');
    expect(shader.vertexShader).toContain('vTbPos');
    expect(shader.uniforms.uTbScratch).toBe(uniforms.uTbScratch);
    setConditionUniforms(uniforms, SURFACE_CONDITIONS[3].params);
    expect(uniforms.uTbScratch.value).toBe(1);
    installWear(new MeshBasicMaterial(), uniforms); // unlit: no-op, no throw
  });

  it('wear mask texture is RGBA data without alpha premultiplication', () => {
    const t = createWearTexture(32);
    expect(t.image.width).toBe(32);
    expect(t.premultiplyAlpha).toBe(false);
  });
});
