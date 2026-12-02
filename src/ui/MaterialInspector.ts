import type { MeshStandardMaterial, Texture } from 'three';
import { MATERIAL_PRESETS, findMaterialPreset } from '../materials/MaterialPresets';
import { texturesOf, type MaterialManager, type MaterialSlot } from '../materials/MaterialManager';
import { el, rangeField, section, selectField } from './dom';

const SLOT_LABEL: Record<string, string> = {
  map: 'Base colour',
  normalMap: 'Normal',
  roughnessMap: 'Roughness',
  metalnessMap: 'Metalness',
  aoMap: 'Occlusion',
  emissiveMap: 'Emissive',
  alphaMap: 'Alpha',
  clearcoatNormalMap: 'Clearcoat normal',
};

/** Draw a texture into a small preview canvas (ImageBitmap, image, canvas or raw RGBA data). */
function texturePreview(texture: Texture, size = 56): HTMLElement {
  const canvas = el('canvas', { class: 'tb-texthumb', attrs: { width: size, height: size } });
  const ctx = canvas.getContext('2d');
  const image = texture.image as { width?: number; height?: number; data?: Uint8Array } | CanvasImageSource | undefined;
  try {
    if (ctx && image && (image instanceof ImageBitmap || image instanceof HTMLImageElement || image instanceof HTMLCanvasElement)) {
      ctx.drawImage(image, 0, 0, size, size);
    } else if (ctx && image && 'data' in image && image.data instanceof Uint8Array && image.width && image.height) {
      const { width, height, data } = image as { width: number; height: number; data: Uint8Array };
      const out = ctx.createImageData(size, size);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const sx = Math.floor((x / size) * width);
          const sy = Math.floor((y / size) * height);
          const si = (sy * width + sx) * 4;
          const di = (y * size + x) * 4;
          out.data[di] = data[si];
          out.data[di + 1] = data[si + 1];
          out.data[di + 2] = data[si + 2];
          out.data[di + 3] = 255;
        }
      }
      ctx.putImageData(out, 0, 0);
    } else {
      canvas.title = 'Preview unavailable (GPU-compressed texture)';
    }
  } catch {
    canvas.title = 'Preview unavailable';
  }
  return canvas;
}

/**
 * Developer-oriented material inspector: lists meshes and materials, shows
 * texture maps and edits PBR parameters on non-destructive clones.
 */
export class MaterialInspector {
  readonly element = el('div', { class: 'tb-materials' });
  private selected = 0;
  private keepTextures = true;
  private presetId: string = MATERIAL_PRESETS[0].id;

  constructor(
    private readonly manager: MaterialManager,
    private readonly onChanged: () => void,
  ) {}

  render(): void {
    const slots = this.manager.list;
    if (!slots.length) {
      this.element.replaceChildren(el('p', { class: 'tb-muted', text: 'No object loaded.' }));
      return;
    }
    if (this.selected >= slots.length) this.selected = 0;
    const slot = slots[this.selected];

    const meshCount = new Set(slots.flatMap((s) => s.usages.map((u) => u.mesh))).size;
    const notices: HTMLElement[] = [];
    if (slots.length === 1) {
      notices.push(
        el('p', {
          class: 'tb-notice',
          text: `This model uses a single material across ${meshCount} mesh${meshCount === 1 ? '' : 'es'}. Edits affect the whole object; independent blade/handle customisation is not possible without separate materials in the source file.`,
        }),
      );
    }

    const list = el(
      'div',
      { class: 'tb-matlist', attrs: { role: 'listbox', 'aria-label': 'Materials' } },
      slots.map((s) =>
        el(
          'button',
          {
            class: 'tb-matlist__item',
            attrs: { type: 'button', role: 'option', 'aria-selected': String(s.id === this.selected) },
            on: {
              click: () => {
                this.selected = s.id;
                this.render();
              },
            },
          },
          [
            el('span', { class: 'tb-matlist__dot', attrs: { style: `background:#${colorHex(s)}` } }),
            el('span', { class: 'tb-matlist__name', text: s.name + (s.unnamed ? ' (unnamed)' : '') }),
            el('span', { class: 'tb-matlist__meta', text: `${s.usages.length} use${s.usages.length === 1 ? '' : 's'}${s.edited ? ' · edited' : ''}` }),
          ],
        ),
      ),
    );

    const meshes = el(
      'ul',
      { class: 'tb-meshlist', attrs: { role: 'list' } },
      slots.flatMap((s) => s.usages.map((u) => el('li', { text: `${u.mesh.name || '(unnamed mesh)'} → ${s.name}` }))).slice(0, 40),
    );

    this.element.replaceChildren(
      ...notices,
      section('Materials', [list]),
      this.editor(slot),
      section(`Meshes (${meshCount})`, [meshes]),
    );
  }

  private editor(slot: MaterialSlot): HTMLElement {
    if (!slot.editable) {
      return section(slot.name, [el('p', { class: 'tb-muted', text: 'Unlit / non-PBR material: lighting edits do not apply.' })]);
    }
    const m = slot.current as MeshStandardMaterial;
    const textures = texturesOf(m);
    const changed = () => {
      this.onChanged();
      this.render();
    };
    const live = () => this.onChanged();

    const colorInput = el('input', {
      class: 'tb-color',
      attrs: { type: 'color', value: `#${m.color.getHexString()}`, 'aria-label': 'Base colour' },
      on: {
        input: (e) => {
          this.manager.edit(slot.id, { color: (e.target as HTMLInputElement).value });
          live();
        },
      },
    });

    const presetSelect = selectField({
      label: 'Visual preset',
      value: this.presetId,
      options: MATERIAL_PRESETS.map((p) => ({ value: p.id, label: p.label })),
      onChange: (id) => (this.presetId = id),
    });
    const keep = el('label', { class: 'tb-check' }, [
      el('input', {
        attrs: { type: 'checkbox', checked: this.keepTextures },
        on: { change: (e) => (this.keepTextures = (e.target as HTMLInputElement).checked) },
      }),
      el('span', { text: 'Keep imported textures' }),
    ]);

    return el('div', {}, [
      section(`Selected: ${slot.name}`, [
        el('div', { class: 'tb-field' }, [el('div', { class: 'tb-field__row' }, [el('span', { class: 'tb-field__label', text: 'Base colour (multiplies texture)' }), colorInput])]),
        rangeField({ label: 'Roughness', min: 0, max: 1, step: 0.01, value: m.roughness, onInput: (v) => (this.manager.edit(slot.id, { roughness: v }), live()) }),
        rangeField({ label: 'Metalness', min: 0, max: 1, step: 0.01, value: m.metalness, onInput: (v) => (this.manager.edit(slot.id, { metalness: v }), live()) }),
        rangeField({ label: 'Environment intensity', min: 0, max: 3, step: 0.05, value: m.envMapIntensity, onInput: (v) => (this.manager.edit(slot.id, { envMapIntensity: v }), live()) }),
        rangeField({
          label: m.normalMap ? 'Normal intensity' : 'Normal intensity (no normal map)',
          min: 0,
          max: 3,
          step: 0.05,
          value: Math.abs(m.normalScale.x),
          disabled: !m.normalMap,
          onInput: (v) => (this.manager.edit(slot.id, { normalScale: v }), live()),
        }),
        el('div', { class: 'tb-actions' }, [
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button', disabled: !slot.edited }, text: 'Restore original', on: { click: () => (this.manager.restore(slot.id), changed()) } }),
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Restore all', on: { click: () => (this.manager.restoreAll(), changed()) } }),
        ]),
      ]),
      section('Apply visual preset', [
        presetSelect,
        keep,
        el('small', { class: 'tb-field__hint', text: 'Presets change appearance only. Kept textures stay; procedural detail is added only where a map is missing.' }),
        el('div', { class: 'tb-actions' }, [
          el('button', {
            class: 'tb-btn tb-btn--primary',
            attrs: { type: 'button' },
            text: 'Apply to selected',
            on: {
              click: () => {
                const preset = findMaterialPreset(this.presetId);
                if (preset) this.manager.applyPreset(slot.id, preset, { keepTextures: this.keepTextures });
                changed();
              },
            },
          }),
        ]),
        slot.appliedPreset ? el('p', { class: 'tb-muted', text: `Applied: ${findMaterialPreset(slot.appliedPreset)?.label ?? slot.appliedPreset}` }) : null,
      ]),
      section(`Texture maps (${textures.length})`, [
        textures.length
          ? el(
              'div',
              { class: 'tb-texgrid' },
              textures.map(({ slot: s, texture }) => {
                const img = texture.image as { width?: number; height?: number } | undefined;
                return el('figure', { class: 'tb-texgrid__item' }, [
                  texturePreview(texture),
                  el('figcaption', {}, [el('strong', { text: SLOT_LABEL[s] ?? s }), el('small', { text: img?.width ? `${img.width}×${img.height}` : '—' })]),
                ]);
              }),
            )
          : el('p', { class: 'tb-muted', text: 'This material has no texture maps.' }),
      ]),
    ]);
  }
}

function colorHex(slot: MaterialSlot): string {
  const m = slot.current as Partial<MeshStandardMaterial>;
  return m.color ? m.color.getHexString() : '888888';
}
