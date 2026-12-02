import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/GameEvents';
import { CATEGORY_LABELS, KNIFE_CATEGORIES, type AssetStatus, type CatalogCategory, type CatalogEntry } from '../data/catalogTypes';
import { validateCatalogEntry } from '../data/catalogValidation';
import { DEFAULT_PRESENTATION, type AssetPresentation } from '../data/presentation';
import { LIGHTING_PRESETS, LIGHTING_PRESET_ORDER, type LightingPresetId } from '../rendering/LightingPresets';
import type { PresentationMode } from '../rendering/StudioStage';
import type { ViewPresetId } from '../camera/framing';
import type { InspectionScene } from '../scenes/InspectionScene';
import type { InspectionController } from '../systems/InspectionController';
import { statsFromReport, type AssetLibrary, type StoredAssetRecord } from '../state/AssetLibrary';
import { StorageError } from '../state/db/Database';
import { el, formatBytes, formatNumber, rangeField, segmented, selectField, textField } from './dom';
import { ICONS } from './icons';
import { issueList, reportTable, textureList } from './AssetReportView';

export interface ImportWizardDeps {
  controller: InspectionController;
  scene: InspectionScene;
  library: AssetLibrary | null;
  bus: EventBus<GameEvents>;
  captureThumbnail: () => Promise<Blob>;
  applyLighting: (id: LightingPresetId) => void;
  applyMode: (mode: PresentationMode) => void;
  onSaved: (record: StoredAssetRecord) => void;
}

type WizardMode = { kind: 'new' } | { kind: 'save-current' } | { kind: 'edit'; record: StoredAssetRecord };
const STEPS = ['Select', 'Analyze', 'Preview', 'Presentation', 'Details', 'Save'] as const;

const ROTATION_AXES = ['X', 'Y', 'Z'] as const;

/**
 * Six-step import flow: select → analyze → preview → presentation →
 * metadata → save to the IndexedDB library. Docked beside the viewport so
 * the live 3D preview stays visible (bottom sheet on phones).
 */
export class ImportWizard {
  private step = 0;
  private mode: WizardMode = { kind: 'new' };
  private draft: CatalogEntry | null = null;
  private presentation: AssetPresentation = { ...DEFAULT_PRESENTATION };
  private error: string | null = null;
  private busy = false;
  private expectingLoad = false;
  private savedRecord: StoredAssetRecord | null = null;
  private readonly fileInput: HTMLInputElement;
  private readonly offs: Array<() => void> = [];

  constructor(private readonly dock: HTMLElement, private readonly deps: ImportWizardDeps) {
    this.fileInput = el('input', { attrs: { type: 'file', accept: '.glb,.gltf,model/gltf-binary,model/gltf+json,application/octet-stream', hidden: true } });
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (file) this.startImport(file);
    });
    dock.append(this.fileInput);

    this.offs.push(
      deps.bus.on('model:loaded', (payload) => {
        if (!this.isOpen) return;
        if (this.expectingLoad) {
          this.expectingLoad = false;
          this.busy = false;
          this.prefill(payload.entry);
          this.go(1);
        } else if (this.step > 0 && !this.savedRecord) {
          this.close();
          deps.bus.emit('ui:toast', { message: 'Import wizard closed because another model was opened.', tone: 'info' });
        }
      }),
      deps.bus.on('model:failed', ({ error }) => {
        if (!this.isOpen || !this.expectingLoad) return;
        this.expectingLoad = false;
        this.busy = false;
        this.error = `${error.title}: ${error.message}`;
        this.go(0);
      }),
      deps.bus.on('model:cancelled', () => {
        if (!this.isOpen || !this.expectingLoad) return;
        this.expectingLoad = false;
        this.busy = false;
        this.go(0);
      }),
    );
  }

  get isOpen(): boolean {
    return !this.dock.hidden;
  }

  open(mode: WizardMode = { kind: 'new' }): void {
    this.mode = mode;
    this.error = null;
    this.busy = false;
    this.savedRecord = null;
    this.dock.hidden = false;
    const displayed = this.deps.controller.displayed;
    if (mode.kind === 'edit') {
      this.prefill(mode.record.entry);
      this.presentation = { ...mode.record.presentation };
      this.go(3);
    } else if (mode.kind === 'save-current' && displayed) {
      this.prefill(displayed.entry);
      this.go(1);
    } else {
      this.go(0);
    }
  }

  /** Programmatic entry (drag & drop / file picker elsewhere). */
  startImport(file: File): void {
    if (!this.isOpen) this.open({ kind: 'new' });
    this.mode = { kind: 'new' };
    this.error = null;
    this.busy = true;
    this.expectingLoad = true;
    this.render();
    void this.deps.controller.importFile(file);
  }

  close(): void {
    this.dock.hidden = true;
    this.dock.replaceChildren(this.fileInput);
  }

  dispose(): void {
    for (const off of this.offs) off();
  }

  private prefill(entry: CatalogEntry): void {
    this.draft = {
      ...entry,
      id: entry.id.startsWith('import-') || this.mode.kind !== 'edit' ? `asset-${Date.now().toString(36)}` : entry.id,
      category: entry.category === 'imported' ? 'tactical-fixed-blade' : entry.category,
      manufacturer: entry.manufacturer === 'Unknown' ? '' : entry.manufacturer,
      description: entry.description.startsWith('Model imported from this device') ? '' : entry.description,
      assetStatus: entry.assetStatus === 'demo' ? 'user-imported' : entry.assetStatus,
    };
    if (this.mode.kind !== 'edit') this.presentation = { ...(this.deps.controller.displayed?.presentation ?? DEFAULT_PRESENTATION) };
  }

  private go(step: number): void {
    this.step = step;
    this.render();
  }

  private setPresentation(patch: Partial<AssetPresentation>, reframe = false): void {
    this.presentation = { ...this.presentation, ...patch };
    this.deps.controller.updatePresentation(patch, reframe);
    this.render();
  }

  private render(): void {
    const body = [this.renderSelect, this.renderAnalyze, this.renderPreview, this.renderPresentation, this.renderDetails, this.renderSave][this.step].call(this);
    const firstStep = this.mode.kind === 'edit' ? 3 : this.mode.kind === 'save-current' ? 1 : 0;
    const stepper = el(
      'ol',
      { class: 'tb-stepper', attrs: { 'aria-label': 'Import steps' } },
      STEPS.map((label, i) =>
        el('li', { attrs: { 'data-state': i < this.step ? 'done' : i === this.step ? 'current' : 'todo', 'aria-current': i === this.step ? 'step' : undefined } }, [
          el('span', { class: 'tb-stepper__n', text: String(i + 1) }),
          el('span', { class: 'tb-stepper__label', text: label }),
        ]),
      ),
    );
    const canBack = this.step > firstStep && !this.busy && !this.savedRecord;
    const nav = el('div', { class: 'tb-wizard__nav' }, [
      el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button', disabled: !canBack }, text: 'Back', on: { click: () => this.go(this.step - 1) } }),
      this.step > 0 && this.step < 5
        ? el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button', disabled: this.busy || !this.canAdvance() }, text: 'Next', on: { click: () => this.go(this.step + 1) } })
        : null,
    ]);
    this.dock.replaceChildren(
      this.fileInput,
      el('div', { class: 'tb-wizard', attrs: { role: 'dialog', 'aria-label': 'Asset import wizard' } }, [
        el('div', { class: 'tb-wizard__head' }, [
          el('div', {}, [
            el('div', { class: 'tb-label', text: this.mode.kind === 'edit' ? 'Edit library asset' : 'Asset import' }),
            el('h2', { class: 'tb-wizard__title', text: `${this.step + 1}. ${STEPS[this.step]}` }),
          ]),
          el('button', { class: 'tb-btn tb-btn--ghost', attrs: { type: 'button', 'aria-label': 'Close wizard' }, html: ICONS.close, on: { click: () => this.close() } }),
        ]),
        stepper,
        el('div', { class: 'tb-wizard__body' }, body),
        nav,
      ]),
    );
  }

  private canAdvance(): boolean {
    if (this.step === 4) return this.validate().length === 0;
    return true;
  }

  // ---- Step 1
  private renderSelect(): Node[] {
    const nodes: Array<Node | null> = [
      el('p', { text: 'Choose a .glb file from this device (for example a Meshy export in your Downloads or Files app). Nothing is uploaded: the model is parsed in the browser.' }),
      this.error ? el('p', { class: 'tb-notice tb-notice--error', text: this.error }) : null,
      el('button', {
        class: 'tb-btn tb-btn--primary tb-btn--block',
        attrs: { type: 'button', disabled: this.busy },
        text: this.busy ? 'Loading…' : 'Choose GLB file',
        on: { click: () => this.fileInput.click() },
      }),
      el('small', { class: 'tb-field__hint', text: 'Supported: glTF 2.0 binary (.glb) and self-contained .gltf, including DRACO/Meshopt geometry and KTX2 textures.' }),
    ];
    return nodes.filter((n): n is Node => !!n);
  }

  // ---- Step 2
  private renderAnalyze(): Node[] {
    const report = this.deps.controller.displayed?.report;
    if (!report) return [el('p', { class: 'tb-muted', text: 'No analysis available for this model.' })];
    const errors = report.issues.filter((i) => i.severity === 'error').length;
    return [
      errors ? el('p', { class: 'tb-notice tb-notice--error', text: `${errors} error(s) found: the model may display incorrectly. You can still continue.` }) : el('p', { class: 'tb-notice', text: 'The model loaded and was analysed. Warnings are guidance, not rejections.' }),
      issueList(report.issues),
      reportTable(report),
      el('details', { class: 'tb-details' }, [el('summary', { text: `Textures (${report.textures.length})` }), textureList(report)]),
    ];
  }

  // ---- Step 3
  private renderPreview(): Node[] {
    const views: Array<[ViewPresetId, string]> = [['front', 'Front'], ['side', 'Side'], ['top', 'Top'], ['three-quarter', '¾']];
    return [
      el('p', { class: 'tb-muted', text: 'Rotate and zoom the model in the viewport. Try the lighting presets to judge materials (look for baked highlights or plastic-looking metal).' }),
      selectField<LightingPresetId>({
        label: 'Lighting preset',
        value: this.deps.scene.lightingSettings.preset,
        options: LIGHTING_PRESET_ORDER.map((id) => ({ value: id, label: LIGHTING_PRESETS[id].label })),
        onChange: (id) => this.deps.applyLighting(id),
      }),
      el('div', { class: 'tb-field' }, [
        el('span', { class: 'tb-field__label', text: 'Camera' }),
        el('div', { class: 'tb-actions' }, views.map(([id, label]) => el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: label, on: { click: () => this.deps.scene.goToView(id) } }))),
      ]),
    ];
  }

  // ---- Step 4
  private renderPresentation(): Node[] {
    const p = this.presentation;
    const rotate = (axis: number, delta: number) => {
      const next = [...p.rotationDeg] as [number, number, number];
      next[axis] = ((next[axis] + delta + 540) % 360) - 180;
      this.setPresentation({ rotationDeg: next }, true);
    };
    const rotationRows = ROTATION_AXES.map((axis, i) =>
      el('div', { class: 'tb-rotrow' }, [
        el('span', { class: 'tb-rotrow__axis', text: axis }),
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button', 'aria-label': `Rotate ${axis} −90°` }, text: '−90°', on: { click: () => rotate(i, -90) } }),
        el('span', { class: 'tb-rotrow__value', text: `${p.rotationDeg[i]}°` }),
        el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button', 'aria-label': `Rotate ${axis} +90°` }, text: '+90°', on: { click: () => rotate(i, 90) } }),
      ]),
    );
    return [
      el('p', { class: 'tb-muted', text: 'Presentation only — the original file is never modified.' }),
      el('label', { class: 'tb-check' }, [
        el('input', { attrs: { type: 'checkbox', checked: p.autoOrient }, on: { change: (e) => this.setPresentation({ autoOrient: (e.target as HTMLInputElement).checked }, true) } }),
        el('span', { text: 'Auto-orient (longest axis horizontal, flat side to camera)' }),
      ]),
      el('div', { class: 'tb-field' }, [el('span', { class: 'tb-field__label', text: 'Orientation correction' }), ...rotationRows]),
      el('button', { class: 'tb-btn tb-btn--link', attrs: { type: 'button' }, text: 'Reset rotation', on: { click: () => this.setPresentation({ rotationDeg: [0, 0, 0] }, true) } }),
      rangeField({ label: 'Visual scale', min: 0.5, max: 1.5, step: 0.05, value: p.scale, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => this.setPresentationLive({ scale: v }) }),
      el('div', { class: 'tb-field' }, [
        el('span', { class: 'tb-field__label', text: 'Centering' }),
        segmented<'bounds' | 'origin'>({ label: 'Centering', value: p.centerMode, options: [{ value: 'bounds', label: 'BOUNDING BOX' }, { value: 'origin', label: 'FILE ORIGIN' }], onChange: (v) => this.setPresentation({ centerMode: v }, true) }),
      ]),
      rangeField({ label: 'Framing margin', min: 0.95, max: 1.6, step: 0.01, value: p.framingMargin, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => this.setPresentationLive({ framingMargin: v }, true) }),
      el('div', { class: 'tb-field' }, [
        el('span', { class: 'tb-field__label', text: `Default camera angle: ${p.defaultView ? 'saved' : 'standard'}` }),
        el('div', { class: 'tb-actions' }, [
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Use current view', on: { click: () => this.setPresentation({ defaultView: this.deps.scene.cameraController.currentPose() }) } }),
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button', disabled: !p.defaultView }, text: 'Clear', on: { click: () => this.setPresentation({ defaultView: null }, true) } }),
        ]),
      ]),
      selectField<LightingPresetId | ''>({
        label: 'Lighting preset for this asset',
        value: p.lightingPreset ?? '',
        options: [{ value: '', label: 'Player choice (no default)' }, ...LIGHTING_PRESET_ORDER.map((id) => ({ value: id, label: LIGHTING_PRESETS[id].label }))],
        onChange: (v) => {
          this.presentation.lightingPreset = v || null;
          if (v) this.deps.applyLighting(v);
        },
      }),
      selectField<PresentationMode | ''>({
        label: 'Presentation mode for this asset',
        value: p.mode ?? '',
        options: [{ value: '', label: 'Player choice (no default)' }, { value: 'bench', label: 'Bench' }, { value: 'floating', label: 'Floating' }],
        onChange: (v) => {
          this.presentation.mode = v || null;
          if (v) this.deps.applyMode(v);
        },
      }),
    ];
  }

  /** Slider changes apply without a full re-render (keeps the slider under the finger). */
  private setPresentationLive(patch: Partial<AssetPresentation>, reframe = false): void {
    this.presentation = { ...this.presentation, ...patch };
    this.deps.controller.updatePresentation(patch, reframe);
  }

  // ---- Step 5
  private renderDetails(): Node[] {
    const d = this.draft!;
    const update = (patch: Partial<CatalogEntry>) => {
      this.draft = { ...this.draft!, ...patch };
      const next = this.dock.querySelector<HTMLButtonElement>('.tb-wizard__nav .tb-btn--primary');
      const problems = this.validate();
      if (next) next.disabled = problems.length > 0;
      const box = this.dock.querySelector<HTMLElement>('.tb-wizard__problems');
      if (box) box.replaceChildren(...problems.map((p) => el('li', { text: p })));
    };
    const categories: Array<{ value: CatalogCategory; label: string }> = KNIFE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }));
    const statuses: Array<{ value: AssetStatus; label: string }> = [
      { value: 'user-imported', label: 'Unverified (personal library)' },
      { value: 'in-review', label: 'In review (licence being checked)' },
      { value: 'licensed', label: 'Licensed (licence + author confirmed)' },
    ];
    return [
      textField({ label: 'Display name', value: d.displayName, required: true, onInput: (v) => update({ displayName: v }) }),
      textField({ label: 'Manufacturer or fictional collection', value: d.manufacturer, placeholder: 'e.g. Fictional Forge Co.', hint: 'Use fictional names unless you have permission. No partnership is implied.', onInput: (v) => update({ manufacturer: v || 'Unspecified' }) }),
      selectField<CatalogCategory>({ label: 'Category', value: d.category, options: categories, onChange: (v) => update({ category: v }) }),
      textField({ label: 'Description', value: d.description, multiline: true, onInput: (v) => update({ description: v }) }),
      textField({ label: 'Asset author', value: d.assetAuthor ?? '', placeholder: 'e.g. Your name (generated with Meshy)', onInput: (v) => update({ assetAuthor: v || null }) }),
      textField({ label: 'Source URL', value: d.sourceURL ?? '', type: 'url', placeholder: 'https://… (only a real, verified page)', onInput: (v) => update({ sourceURL: v.trim() || null }) }),
      textField({ label: 'Licence', value: d.license ?? '', placeholder: 'e.g. CC-BY-4.0, or the exact terms you obtained it under', onInput: (v) => update({ license: v || null }) }),
      textField({ label: 'Attribution', value: d.attribution ?? '', placeholder: 'Text required by the licence, if any', onInput: (v) => update({ attribution: v || null }) }),
      selectField<AssetStatus>({ label: 'Collection status', value: d.assetStatus, options: statuses, onChange: (v) => update({ assetStatus: v }) }),
      el('ul', { class: 'tb-wizard__problems', attrs: { 'aria-live': 'polite' } }, this.validate().map((p) => el('li', { text: p }))),
    ];
  }

  private validate(): string[] {
    if (!this.draft) return ['No model.'];
    const entry: CatalogEntry = { ...this.draft, modelPath: this.draft.assetStatus === 'user-imported' ? null : 'library/local.glb' };
    return validateCatalogEntry(entry).map((p) => p.replace(/^\[[^\]]*\]\s*/, ''));
  }

  // ---- Step 6
  private renderSave(): Node[] {
    const displayed = this.deps.controller.displayed;
    const report = displayed?.report;
    const library = this.deps.library;
    if (this.savedRecord) {
      return [
        el('p', { class: 'tb-notice', text: `“${this.savedRecord.entry.displayName}” is saved in the local library on this device.` }),
        el('p', { class: 'tb-muted', text: 'Browser storage can be cleared by the browser, the operating system or you. Keep your original GLB files.' }),
        el('div', { class: 'tb-actions' }, [
          el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Done', on: { click: () => this.close() } }),
          el('button', { class: 'tb-btn tb-btn--secondary', attrs: { type: 'button' }, text: 'Import another', on: { click: () => this.open({ kind: 'new' }) } }),
        ]),
      ];
    }
    if (!library) return [el('p', { class: 'tb-notice tb-notice--error', text: 'Local storage (IndexedDB) is not available in this browser, so assets cannot be saved. The model stays viewable for this session.' })];
    const needsFile = this.mode.kind !== 'edit';
    const file = needsFile ? this.deps.controller.importedFile : null;
    if (needsFile && !file) return [el('p', { class: 'tb-notice tb-notice--error', text: 'The imported file is no longer available. Import it again.' })];
    const d = this.draft!;
    const nodes: Array<Node | null> = [
      el('dl', { class: 'tb-kv' }, [
        el('dt', { text: 'Name' }),
        el('dd', { text: d.displayName }),
        el('dt', { text: 'Category' }),
        el('dd', { text: CATEGORY_LABELS[d.category] }),
        el('dt', { text: 'Status' }),
        el('dd', { text: d.assetStatus }),
        el('dt', { text: 'Licence' }),
        el('dd', { text: d.license ?? 'Unknown' }),
        ...(report ? [el('dt', { text: 'Triangles' }), el('dd', { text: formatNumber(report.triangles) })] : []),
        ...(file ? [el('dt', { text: 'File' }), el('dd', { text: `${file.name} · ${formatBytes(file.size)}` })] : []),
      ]),
      this.error ? el('p', { class: 'tb-notice tb-notice--error', text: this.error }) : null,
      el('button', { class: 'tb-btn tb-btn--primary tb-btn--block', attrs: { type: 'button', disabled: this.busy }, text: this.busy ? 'Saving…' : this.mode.kind === 'edit' ? 'Save changes' : 'Save to library', on: { click: () => void this.save(file) } }),
    ];
    return nodes.filter((n): n is Node => !!n);
  }

  private async save(file: File | null): Promise<void> {
    const library = this.deps.library;
    const displayed = this.deps.controller.displayed;
    if (!library || !displayed || !this.draft) return;
    this.busy = true;
    this.error = null;
    this.render();
    try {
      let thumbnail: Blob | null = null;
      try {
        thumbnail = await this.deps.captureThumbnail();
      } catch (error) {
        console.warn('[Wizard] thumbnail capture failed', error);
      }
      const now = Date.now();
      const entry: CatalogEntry = { ...this.draft, modelPath: null, presentation: undefined };
      let record: StoredAssetRecord;
      if (this.mode.kind === 'edit') {
        record = await library.update(this.mode.record.id, { entry, presentation: this.presentation, thumbnail: thumbnail ?? this.mode.record.thumbnail });
      } else {
        record = {
          id: entry.id,
          fileName: file!.name,
          byteLength: file!.size,
          importedAt: now,
          updatedAt: now,
          entry,
          presentation: this.presentation,
          stats: displayed.report ? statsFromReport(displayed.report) : { triangles: displayed.model.stats.triangles, vertices: displayed.model.stats.vertices, meshes: displayed.model.stats.meshes, materials: displayed.model.stats.materials, textures: displayed.model.stats.textures, maxTextureSize: 0, textureMemoryBytes: 0, boundsSize: displayed.model.stats.sourceSize },
          thumbnail,
        };
        await library.save(record, file);
      }
      this.savedRecord = record;
      this.deps.onSaved(record);
    } catch (error) {
      this.error = error instanceof StorageError ? error.message : `Saving failed: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      this.busy = false;
      this.render();
    }
  }
}
