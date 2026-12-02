import { BLADE_CATEGORIES, BLADE_CATEGORY_LABELS, type BladeDefinition, type Rarity, type VerificationStatus, type VerifiedText } from '../../game/types';
import type { StoredAssetRecord } from '../../state/AssetLibrary';
import { sanitizeLocalBlade } from '../../state/SaveSystem';
import { el, section, selectField, textField } from '../dom';
import { RARITY_LABEL, availabilityChip, screenHeader, type Screen, type ScreenContext } from './common';

export interface DevActions {
  localBlades: () => Promise<BladeDefinition[]>;
  saveLocal: (blade: BladeDefinition) => Promise<void>;
  deleteLocal: (id: string) => Promise<void>;
  libraryRecords: () => Promise<StoredAssetRecord[]>;
  regenerateThumbnail: (assetId: string) => Promise<void>;
  exportManifest: () => Promise<void>;
  importManifest: (file: File) => Promise<void>;
  setSynthetic: (count: number) => void;
  syntheticCount: () => number;
}

function emptyBlade(): BladeDefinition {
  return {
    id: `custom-${Date.now().toString(36)}`,
    displayName: '',
    manufacturerId: 'fictional',
    manufacturerLabel: '',
    collectionIds: [],
    category: 'custom-design',
    historicalPeriod: null,
    countryOfOrigin: null,
    history: null,
    designHeritage: null,
    visualCharacteristics: '',
    gameDescription: '',
    assetId: null,
    thumbnailPath: null,
    variantIds: [],
    rarity: 'standard',
    collectionValue: 0,
    unlock: { kind: 'none' },
    availability: 'catalog-only',
    collectible: true,
    tags: [],
    metadataStatus: 'unverified',
    sources: [],
    addedAt: new Date().toISOString(),
    origin: 'local',
  };
}

/**
 * Developer catalog administration (enabled explicitly in Settings or with
 * ?dev=1). Edits are browser-local until exported and committed.
 */
export class DevCatalogScreen implements Screen {
  readonly element = el('div', { class: 'tb-screen tb-dev' });
  private editing: BladeDefinition | null = null;
  private readonly manifestInput = el('input', { attrs: { type: 'file', accept: '.json,application/json', hidden: true } });

  constructor(private readonly ctx: ScreenContext, private readonly dev: DevActions) {
    this.manifestInput.addEventListener('change', () => {
      const file = this.manifestInput.files?.[0];
      this.manifestInput.value = '';
      if (file) void this.dev.importManifest(file).then(() => this.render());
    });
  }

  render(): void {
    if (!this.ctx.isDeveloper()) {
      this.element.replaceChildren(screenHeader('Developer tools', 'Disabled. Enable “Developer tools” in Settings (or open the game with ?dev=1).'));
      return;
    }
    void this.renderAsync();
  }

  private async renderAsync(): Promise<void> {
    const registry = this.ctx.registry();
    const locals = await this.dev.localBlades();
    const problems = registry.validateReferences();
    const header = screenHeader('Developer catalog manager', 'Changes here are stored only in this browser. Export a manifest and commit it to publish them.', [
      el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'New entry', on: { click: () => this.edit(emptyBlade()) } }),
      el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Import GLB', on: { click: () => this.ctx.openImport() } }),
      el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Export manifest', on: { click: () => void this.dev.exportManifest() } }),
      el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Import manifest…', on: { click: () => this.manifestInput.click() } }),
    ]);
    const workflow = el('details', { class: 'tb-details' }, [
      el('summary', { text: 'Publishing workflow (local → repository)' }),
      el('ol', { class: 'tb-steps' }, [
        el('li', { text: 'Import the GLB (wizard) — it appears as a local asset.' }),
        el('li', { text: 'Create or edit a catalog entry here and assign that asset, collections and finishes.' }),
        el('li', { text: 'Export manifest → save tactical-blades-catalog.json.' }),
        el('li', { text: 'In GitHub: upload it as public/assets/catalog.json and upload each GLB to the path listed under "assets" (assets/models/knives/<id>.glb).' }),
        el('li', { text: 'Merge to main: the deployed game shows the entries to every player.' }),
      ]),
    ]);
    const localList = locals.length
      ? el(
          'ul',
          { class: 'tb-devlist' },
          locals.map((b) =>
            el('li', {}, [
              el('span', {}, [el('strong', { text: b.displayName }), el('small', { class: 'tb-mono', text: ` ${b.id}` })]),
              availabilityChip(this.ctx, registry.blade(b.id) ?? b),
              el('span', { class: 'tb-actions' }, [
                el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Edit', on: { click: () => this.edit(b) } }),
                el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Preview', on: { click: () => this.ctx.openBlade(b.id) } }),
                el('button', { class: 'tb-btn tb-btn--danger', attrs: { type: 'button' }, text: 'Delete', on: { click: () => this.confirmDelete(b) } }),
              ]),
            ]),
          ),
        )
      : el('p', { class: 'tb-muted', text: 'No local catalog entries yet. Imported GLBs appear automatically as basic entries; create a full entry to edit collections, history and finishes.' });

    const synthetic = this.dev.syntheticCount();
    this.element.replaceChildren(
      this.manifestInput,
      header,
      workflow,
      this.editing ? this.editor(this.editing, await this.dev.libraryRecords()) : el('span', { attrs: { hidden: true } }),
      section(`Local entries (${locals.length})`, [localList]),
      section(`Reference validation (${problems.length})`, [
        problems.length ? el('ul', { class: 'tb-issues' }, problems.map((p) => el('li', { class: 'tb-issue', attrs: { 'data-severity': 'error' } }, [el('span', { class: 'tb-issue__tag', text: 'REF' }), el('span', { text: p })]))) : el('p', { class: 'tb-muted', text: 'All references resolve.' }),
      ]),
      section('Synthetic test data', [
        el('p', { class: 'tb-muted', text: `Loads clearly-labelled “[TEST]” catalog-only entries in memory to test catalog performance. Never saved, never collectible. Currently: ${synthetic}.` }),
        el('div', { class: 'tb-actions' }, [
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Load 500', on: { click: () => (this.dev.setSynthetic(500), this.render()) } }),
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Load 2000', on: { click: () => (this.dev.setSynthetic(2000), this.render()) } }),
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button', disabled: !synthetic }, text: 'Clear', on: { click: () => (this.dev.setSynthetic(0), this.render()) } }),
        ]),
      ]),
    );
  }

  private edit(blade: BladeDefinition): void {
    this.editing = structuredClone(blade);
    this.render();
    requestAnimationFrame(() => this.element.querySelector('.tb-dev-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  private confirmDelete(blade: BladeDefinition): void {
    this.ctx.modal.open({
      title: 'Delete local entry?',
      tone: 'error',
      content: el('p', { text: `“${blade.displayName}” (${blade.id}) will be removed from this browser's catalog. Owned items referencing it will show as missing. Imported GLB files are not deleted.` }),
      actions: [
        { label: 'Delete', primary: true, onClick: async () => (this.ctx.modal.close(), await this.dev.deleteLocal(blade.id), this.render()) },
        { label: 'Cancel', onClick: () => this.ctx.modal.close() },
      ],
    });
  }

  private editor(blade: BladeDefinition, records: StoredAssetRecord[]): HTMLElement {
    const registry = this.ctx.registry();
    const b = blade;
    const problemsBox = el('ul', { class: 'tb-wizard__problems', attrs: { 'aria-live': 'polite' } });
    const validate = (): string[] => {
      const out: string[] = [];
      if (!/^[a-z0-9][a-z0-9-]*$/.test(b.id)) out.push('ID must be kebab-case (a-z, 0-9, -).');
      if (!b.displayName.trim()) out.push('Display name is required.');
      if (b.availability === 'available' && !registry.asset(b.assetId)) out.push('Available entries need an existing asset.');
      for (const key of ['historicalPeriod', 'countryOfOrigin', 'history', 'designHeritage'] as const) {
        const v = b[key];
        if (v?.status === 'verified' && !v.sources.some((s) => s.url && /^https:\/\//.test(s.url))) out.push(`“${key}” is marked verified but has no https source.`);
      }
      if (b.manufacturerId !== 'fictional' && registry.manufacturers.get(b.manufacturerId)?.kind === 'proposed-brand-group') out.push('Note: brand groups need permission before a public release (warning only).');
      problemsBox.replaceChildren(...out.map((p) => el('li', { text: p })));
      return out.filter((p) => !p.startsWith('Note:'));
    };
    const verifiedField = (label: string, key: 'historicalPeriod' | 'countryOfOrigin' | 'history' | 'designHeritage') => {
      const current: VerifiedText = b[key] ?? { text: '', status: 'unknown', sources: [] };
      const sync = () => {
        b[key] = current.text.trim() ? { ...current } : null;
        validate();
      };
      return el('fieldset', { class: 'tb-verified-field' }, [
        el('legend', { class: 'tb-field__label', text: label }),
        textField({ label: 'Text', value: current.text, multiline: key === 'history' || key === 'designHeritage', onInput: (v) => ((current.text = v), sync()) }),
        selectField<VerificationStatus>({ label: 'Status', value: current.status, options: [{ value: 'unknown', label: 'Unknown' }, { value: 'unverified', label: 'Unverified' }, { value: 'verified', label: 'Verified (needs https source)' }], onChange: (v) => ((current.status = v), sync()) }),
        textField({
          label: 'Source URL (https)',
          value: current.sources[0]?.url ?? '',
          type: 'url',
          onInput: (v) => ((current.sources = v.trim() ? [{ label: v.trim(), url: /^https:\/\//.test(v.trim()) ? v.trim() : null, accessedAt: new Date().toISOString().slice(0, 10) }] : []), sync()),
        }),
      ]);
    };
    const checkboxes = (title: string, options: Array<{ id: string; label: string }>, selected: string[], onChange: (ids: string[]) => void) =>
      el('fieldset', { class: 'tb-chipset' }, [
        el('legend', { class: 'tb-label', text: title }),
        ...options.map((o) =>
          el('label', { class: 'tb-check' }, [
            el('input', {
              attrs: { type: 'checkbox', checked: selected.includes(o.id) },
              on: { change: (e) => onChange((e.target as HTMLInputElement).checked ? [...selected.filter((s) => s !== o.id), o.id] : selected.filter((s) => s !== o.id)) },
            }),
            el('span', { text: o.label }),
          ]),
        ),
      ]);
    const assetOptions = [
      { value: '', label: 'No asset (catalog-only)' },
      ...[...registry.assets.values()].filter((a) => a.storage.kind === 'bundled').map((a) => ({ value: a.id, label: `Bundled · ${a.id}` })),
      ...records.map((r) => ({ value: `lib-${r.id}`, label: `Library · ${r.entry.displayName} (${r.fileName})` })),
    ];

    const form = el('div', { class: 'tb-dev-form' }, [
      textField({ label: 'ID (stable, kebab-case)', value: b.id, required: true, onInput: (v) => ((b.id = v.trim()), validate()) }),
      textField({ label: 'Display name', value: b.displayName, required: true, onInput: (v) => ((b.displayName = v), validate()) }),
      selectField({ label: 'Category', value: b.category, options: BLADE_CATEGORIES.map((c) => ({ value: c, label: BLADE_CATEGORY_LABELS[c] })), onChange: (v) => (b.category = v) }),
      selectField({ label: 'Maker group', value: b.manufacturerId, options: [...registry.manufacturers.values()].map((m) => ({ value: m.id, label: `${m.displayName}${m.kind === 'proposed-brand-group' ? ' (proposed, needs permission)' : ''}` })), onChange: (v) => ((b.manufacturerId = v), validate()) }),
      textField({ label: 'Maker / collection label (display)', value: b.manufacturerLabel ?? '', placeholder: 'Leave empty to use the group name', onInput: (v) => (b.manufacturerLabel = v || undefined) }),
      selectField<string>({
        label: 'Asset',
        value: b.assetId ?? '',
        options: assetOptions,
        onChange: (v) => {
          b.assetId = v || null;
          if (b.assetId && b.availability === 'catalog-only') b.availability = 'available';
          if (!b.assetId) b.availability = 'catalog-only';
          validate();
          this.edit(b);
        },
      }),
      selectField({ label: 'Availability', value: b.availability, options: [{ value: 'available', label: 'Available' }, { value: 'catalog-only', label: 'Catalog-only' }, { value: 'unavailable', label: 'Unavailable' }], onChange: (v) => ((b.availability = v), validate()) }),
      selectField<Rarity>({ label: 'Fictional rarity', value: b.rarity, options: (Object.keys(RARITY_LABEL) as Rarity[]).map((r) => ({ value: r, label: RARITY_LABEL[r] })), onChange: (v) => (b.rarity = v) }),
      textField({ label: 'Fictional collection value', value: String(b.collectionValue), type: 'number', onInput: (v) => (b.collectionValue = Math.max(0, Math.floor(Number(v) || 0))) }),
      textField({ label: 'Tags (comma separated)', value: b.tags.join(', '), onInput: (v) => (b.tags = v.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 20)) }),
      textField({ label: 'Game description (fictional)', value: b.gameDescription, multiline: true, onInput: (v) => (b.gameDescription = v) }),
      textField({ label: 'Visual characteristics (digital model)', value: b.visualCharacteristics, multiline: true, onInput: (v) => (b.visualCharacteristics = v) }),
      checkboxes('Collections', [...registry.collections.values()].filter((c) => c.rule.kind === 'members').map((c) => ({ id: c.id, label: c.name })), b.collectionIds, (ids) => (b.collectionIds = ids)),
      checkboxes('Cosmetic finishes', [...registry.variants.values()].filter((v) => !v.id.startsWith('demo-')).map((v) => ({ id: v.id, label: `${v.displayName}${v.availability === 'unavailable' ? ' (unavailable)' : ''}` })), b.variantIds, (ids) => (b.variantIds = ids)),
      el('p', { class: 'tb-field__hint', text: 'Encyclopedia fields: never invent facts. Leave Unknown unless you have a real source.' }),
      verifiedField('Historical period', 'historicalPeriod'),
      verifiedField('Country of origin', 'countryOfOrigin'),
      verifiedField('History', 'history'),
      verifiedField('Design heritage', 'designHeritage'),
    ]);
    const asset = registry.asset(b.assetId);
    queueMicrotask(validate);
    return el('section', { class: 'tb-dev-editor tb-info__section' }, [
      el('h2', { class: 'tb-label', text: 'Edit catalog entry' }),
      form,
      problemsBox,
      el('div', { class: 'tb-actions' }, [
        el('button', {
          class: 'tb-btn tb-btn--primary',
          attrs: { type: 'button' },
          text: 'Validate & save',
          on: {
            click: async () => {
              if (validate().length) return this.ctx.toast('Fix the listed problems first.', 'warn');
              const clean = sanitizeLocalBlade(b);
              if (!clean) return this.ctx.toast('Entry is invalid.', 'error');
              try {
                await this.dev.saveLocal(clean);
                this.editing = null;
                this.ctx.toast(`Saved “${clean.displayName}” locally.`);
                this.render();
              } catch (error) {
                this.ctx.toast(error instanceof Error ? error.message : String(error), 'error');
              }
            },
          },
        }),
        asset ? el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Regenerate thumbnail', on: { click: () => void this.dev.regenerateThumbnail(asset.id).then(() => this.ctx.toast('Thumbnail regenerated.')) } }) : null,
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Cancel', on: { click: () => ((this.editing = null), this.render()) } }),
      ].filter((n): n is HTMLButtonElement => !!n)),
    ]);
  }
}
