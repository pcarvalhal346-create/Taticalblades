import './styles/main.css';
import { EventBus } from './core/EventBus';
import type { AppError, GameEvents } from './core/GameEvents';
import { Engine } from './core/Engine';
import { WebGLUnavailableError } from './core/Renderer';
import { QualityManager, defaultQualityFor, readDeviceHints } from './rendering/QualityManager';
import { LIGHTING_PRESETS, type LightingPresetId } from './rendering/LightingPresets';
import type { BackgroundOption, PresentationMode } from './rendering/StudioStage';
import { SettingsStore, createDefaultSettings } from './state/SettingsStore';
import { Database, estimateStorage, requestPersistentStorage } from './state/db/Database';
import { AssetLibrary, type StoredAssetRecord } from './state/AssetLibrary';
import { AssetManager } from './assets/AssetManager';
import { TextureLibrary } from './materials/TextureLibrary';
import { InspectionScene, type LightingState } from './scenes/InspectionScene';
import { InspectionController } from './systems/InspectionController';
import { FullscreenService } from './systems/FullscreenService';
import { AdaptiveQuality } from './systems/AdaptiveQuality';
import { captureFrame, captureThumbnail, deliverImage, photoFileName } from './systems/PhotoCapture';
import { ViewportInput } from './input/ViewportInput';
import { CATALOG } from './data/catalog';
import { loadAssetManifest, mergeCatalog } from './data/assetManifest';
import { validateCatalog } from './data/catalogValidation';
import { AppShell, type NavSection } from './ui/AppShell';
import { CatalogPanel, STATUS_LABEL } from './ui/CatalogPanel';
import { InfoPanel } from './ui/InfoPanel';
import { LightingPanel } from './ui/LightingPanel';
import { MaterialInspector } from './ui/MaterialInspector';
import { SurfacePanel } from './ui/SurfacePanel';
import { ImportWizard } from './ui/ImportWizard';
import { PhotoModeUI } from './ui/PhotoModeUI';
import { LoadingOverlay } from './ui/LoadingOverlay';
import { Modal } from './ui/Modal';
import { StatsOverlay } from './ui/StatsOverlay';
import { ToastLayer } from './ui/Toast';
import { buildSettingsContent } from './ui/SettingsPanel';
import { showFatalScreen } from './ui/FatalScreen';
import { el } from './ui/dom';

const VERSION = `v${__APP_VERSION__} · Phase 02`;

/** IndexedDB must never block start-up: give up after a few seconds. */
async function openLibrary(): Promise<AssetLibrary | null> {
  try {
    const db = await Promise.race([
      Database.open(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('IndexedDB open timed out')), 4000)),
    ]);
    return new AssetLibrary(db);
  } catch (error) {
    console.warn('[Storage] asset library unavailable', error);
    return null;
  }
}

async function boot(): Promise<void> {
  const host = document.getElementById('app')!;
  const catalogProblems = validateCatalog(CATALOG);
  if (catalogProblems.length) console.warn('[Catalog] validation problems:\n' + catalogProblems.join('\n'));

  const bus = new EventBus<GameEvents>();
  const settings = new SettingsStore(createDefaultSettings(defaultQualityFor(readDeviceHints())));
  const quality = new QualityManager(settings, bus);
  const fullscreen = new FullscreenService();
  const libraryPromise = openLibrary();
  const manifestPromise = loadAssetManifest();

  host.replaceChildren();
  let scene: InspectionScene | null = null;
  let controller: InspectionController | null = null;
  let wizard: ImportWizard | null = null;
  let enterPhotoMode: () => void = () => undefined;
  let applyMode: (mode: PresentationMode, persist?: boolean) => void = () => undefined;

  const shell = new AppShell(host, {
    onNavigate: (section) => navigate(section),
    onResetView: () => scene?.resetView(),
    onViewPreset: (view) => (view === 'default' ? scene?.resetView() : scene?.goToView(view)),
    onToggleMode: () => applyMode(scene?.presentationMode === 'bench' ? 'floating' : 'bench'),
    onToggleAutoRotate: () => settings.update({ autoRotate: !settings.get().autoRotate }),
    onPhoto: () => enterPhotoMode(),
    onImport: () => wizard?.open({ kind: 'new' }),
    onFullscreen: async () => {
      const ok = await fullscreen.toggle();
      if (!ok) toasts.show('Fullscreen is not available in this browser. On iPhone, use “Add to Home Screen”.', 'warn');
    },
  });
  const modal = new Modal(shell.root, 'tb-dialog');
  const toasts = new ToastLayer(shell.root);

  // ---- Engine (fails cleanly when WebGL 2 is missing)
  let engine: Engine;
  try {
    engine = new Engine({ container: shell.viewport, bus, quality });
  } catch (error) {
    if (error instanceof WebGLUnavailableError) {
      showFatalScreen(host, 'WebGL 2 is not available', 'This simulator needs WebGL 2 for 3D rendering. Update your browser, enable hardware acceleration, or try Chrome, Safari 15+ or Firefox.', error.message);
    } else {
      showFatalScreen(host, 'The 3D engine failed to start', 'An unexpected error occurred during start-up.', String(error));
    }
    return;
  }

  const textures = new TextureLibrary(quality.startupPreset.proceduralTextureSize);
  const inspection = new InspectionScene(engine.renderer.three, engine.renderer.canvas, textures, () => engine.invalidate());
  scene = inspection;
  inspection.environment.setResolution(quality.preset.environmentSize);
  inspection.stage.setMode(settings.get().presentationMode);
  inspection.cameraController.setPolarLimit(settings.get().presentationMode === 'bench' ? Math.PI * 0.49 : Math.PI * 0.72);
  await inspection.setLighting({ preset: settings.get().lightingPreset });
  engine.setScene(inspection);

  const library = await libraryPromise;
  const assets = new AssetManager(engine.renderer.three);
  const ctl = new InspectionController(engine, inspection, assets, bus, textures, library);
  controller = ctl;

  // ---- Panels
  const manifest = await manifestPromise;
  if (manifest.problems.length) console.warn('[Manifest] skipped entries:\n' + manifest.problems.join('\n'));
  const catalog = new CatalogPanel(mergeCatalog(CATALOG, manifest.entries), {
    onSelect: (entry) => {
      void ctl.select(entry);
      if (entry.assetStatus !== 'placeholder') shell.closeDrawers();
    },
    onImport: () => {
      shell.closeDrawers();
      wizard?.open({ kind: 'new' });
    },
    onSelectLibrary: (record) => {
      void ctl.showLibraryAsset(record);
      shell.closeDrawers();
    },
  });
  shell.catalogBody.append(catalog.element);

  const refreshLibrary = async () => {
    if (!library) return catalog.setLibrary(null);
    try {
      catalog.setLibrary(await library.list());
    } catch (error) {
      console.error(error);
      catalog.setLibrary(null);
    }
  };
  library?.onChange(() => void refreshLibrary());
  void refreshLibrary();

  const removeLibraryAsset = (record: { id: string; entry: { displayName: string } }) => {
    modal.open({
      title: 'Remove from library?',
      tone: 'error',
      content: el('p', { text: `“${record.entry.displayName}” and its stored GLB will be deleted from this device. This cannot be undone.` }),
      actions: [
        {
          label: 'Remove',
          primary: true,
          onClick: async () => {
            modal.close();
            const displayed = ctl.displayed;
            const cacheKey = displayed?.libraryId === record.id ? displayed.cacheKey : null;
            if (cacheKey) await ctl.showDemo();
            try {
              await library?.remove(record.id);
              if (cacheKey) assets.forget(cacheKey);
              toasts.show('Removed from library.');
            } catch (error) {
              toasts.show(`Could not remove: ${error instanceof Error ? error.message : String(error)}`, 'error');
            }
          },
        },
        { label: 'Cancel', onClick: () => modal.close() },
      ],
    });
  };

  const findLibraryRecord = async (): Promise<StoredAssetRecord | undefined> => {
    const id = ctl.displayed?.libraryId;
    return id && library ? library.get(id) : undefined;
  };

  const info = new InfoPanel({
    onSaveToLibrary: () => wizard?.open({ kind: 'save-current' }),
    onEditLibraryAsset: async () => {
      const record = await findLibraryRecord();
      if (record) wizard?.open({ kind: 'edit', record });
    },
    onRemoveLibraryAsset: async () => {
      const record = await findLibraryRecord();
      if (record) removeLibraryAsset(record);
    },
  });
  shell.tabBodies.info.append(info.element);

  const reflectionLabel = { value: 'Procedural studio (built-in, no external files)' };
  const renderLighting = () =>
    lightingPanel.render({ lighting: inspection.lightingSettings, mode: inspection.presentationMode, reflectionSource: reflectionLabel.value }, inspection.environment.customName);
  const setLighting = async (patch: Partial<LightingState>) => {
    const result = await inspection.setLighting(patch);
    if (result) {
      reflectionLabel.value =
        result.source === 'hdri' ? 'HDRI environment' : result.source === 'custom-hdri' ? 'Custom HDRI' : 'Procedural studio (built-in, no external files)';
      if (result.warning) toasts.show(result.warning, 'warn');
    }
    renderLighting();
  };
  const applyLightingPreset = (id: LightingPresetId, persist = true) => {
    if (persist) settings.update({ lightingPreset: id });
    void setLighting({ preset: id });
  };
  applyMode = (mode: PresentationMode, persist = true) => {
    if (persist) settings.update({ presentationMode: mode });
    inspection.setPresentationMode(mode);
    shell.setPresentationMode(mode);
    renderLighting();
  };
  shell.setPresentationMode(inspection.presentationMode);
  shell.onViewportInset((bottom, right) => inspection.cameraController.setViewInset(bottom, right));

  const hdriInput = el('input', { attrs: { type: 'file', accept: '.hdr,image/vnd.radiance,application/octet-stream', hidden: true } });
  shell.root.append(hdriInput);
  hdriInput.addEventListener('change', async () => {
    const file = hdriInput.files?.[0];
    hdriInput.value = '';
    if (!file) return;
    try {
      await inspection.environment.loadCustomHdri(file);
      await inspection.reloadEnvironment();
      inspection.markStaticDirty();
      toasts.show(`Environment: ${file.name}`);
    } catch (error) {
      toasts.show(error instanceof Error ? error.message : 'The HDRI could not be loaded.', 'error');
    }
    renderLighting();
  });

  const lightingPanel = new LightingPanel({
    onPreset: (id) => applyLightingPreset(id),
    onMode: (mode) => applyMode(mode),
    onLighting: (patch) => void inspection.setLighting(patch),
    onLoadHdri: () => hdriInput.click(),
    onClearHdri: async () => {
      inspection.environment.clearCustom();
      await inspection.reloadEnvironment();
      renderLighting();
    },
  });
  shell.tabBodies.lighting.append(lightingPanel.element);
  renderLighting();

  const materialInspector = new MaterialInspector(ctl.materials, () => engine.invalidate());
  shell.tabBodies.materials.append(materialInspector.element);
  materialInspector.render();

  const surface = new SurfacePanel({
    onCondition: (id) => {
      ctl.setCondition(id);
      renderSurface();
    },
    onVariant: (id) => {
      ctl.setVariant(id);
      renderSurface();
    },
  });
  shell.tabBodies.surface.append(surface.element);
  const renderSurface = () => {
    const d = ctl.displayed;
    surface.render({ condition: d?.condition ?? 'factory-new', variants: d?.entry.cosmeticVariants ?? [], variantId: d?.variantId ?? null, hasModel: !!d });
  };
  renderSurface();

  wizard = new ImportWizard(shell.dock, {
    controller: ctl,
    scene: inspection,
    library,
    bus,
    captureThumbnail: () => captureThumbnail(engine),
    applyLighting: (id) => applyLightingPreset(id),
    applyMode: (mode) => applyMode(mode),
    onSaved: (record) => {
      toasts.show(`Saved “${record.entry.displayName}” to the library.`);
      void ctl.showLibraryAsset(record);
    },
  });

  // ---- Photography mode
  let photoBackground: BackgroundOption = 'preset';
  const photo = new PhotoModeUI(shell.root, {
    onPreset: (id) => applyLightingPreset(id),
    onBackground: (option) => {
      photoBackground = option;
      inspection.setBackground(option);
    },
    onExposure: (ev) => void inspection.setLighting({ exposureEv: ev }),
    onCapture: async () => {
      try {
        const name = ctl.entry?.displayName ?? 'object';
        const blob = await captureFrame(engine, 'image/png');
        const fileName = photoFileName(name);
        const method = await deliverImage(blob, fileName, shell.isMobile);
        toasts.show(method === 'share' ? 'Photo shared.' : `Photo saved: ${fileName}`);
        bus.emit('photo:captured', { fileName, method });
      } catch (error) {
        if ((error as { name?: string })?.name === 'AbortError') return; // share sheet dismissed
        toasts.show(`Capture failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
      }
    },
    onExit: () => {
      photo.close();
      shell.setPhotoMode(false);
      inspection.setBackground('preset');
      photoBackground = 'preset';
      renderLighting();
    },
  });
  enterPhotoMode = () => {
    shell.setPhotoMode(true);
    photo.open({ preset: inspection.lightingSettings.preset, background: photoBackground, exposureEv: inspection.lightingSettings.exposureEv });
  };

  // ---- Overlays
  const loading = new LoadingOverlay(shell.overlays, () => ctl.cancel());
  const stats = new StatsOverlay(shell.overlays, engine.monitor);
  const contextLost = el('div', { class: 'tb-context-lost', attrs: { hidden: true, role: 'alert' } }, [
    el('div', { class: 'tb-loading__panel' }, [
      el('div', { class: 'tb-loading__eyebrow', text: 'GRAPHICS CONTEXT LOST' }),
      el('p', { text: 'The device reclaimed GPU memory. Waiting for the browser to restore it…' }),
      el('button', { class: 'tb-btn tb-btn--primary', attrs: { type: 'button' }, text: 'Reload', on: { click: () => location.reload() } }),
    ]),
  ]);
  shell.overlays.append(contextLost);

  new ViewportInput(engine.renderer.canvas, {
    onDoubleTap: () => inspection.resetView(),
    onFirstInteraction: () => shell.hideHint(),
    onFileDrop: (file) => wizard?.startImport(file),
  });

  if (!fullscreen.isSupported) {
    shell.fullscreenButton.setAttribute('aria-disabled', 'true');
    shell.fullscreenButton.title = 'Fullscreen is not supported by this browser';
  }
  fullscreen.onChange(() => shell.fullscreenButton.setAttribute('aria-pressed', String(fullscreen.isActive)));

  const adaptive = new AdaptiveQuality(engine.monitor, quality, settings, bus);
  adaptive.start();

  // ---- Settings → systems
  const applySettings = () => {
    const s = settings.get();
    inspection.cameraController.setAutoRotate(s.autoRotate);
    inspection.cameraController.setReduceMotion(s.reduceMotion);
    shell.setAutoRotate(s.autoRotate);
    stats.setVisible(s.showStats);
  };
  settings.subscribe(applySettings);
  applySettings();

  // ---- Navigation
  const openSettings = async () => {
    const storage = await estimateStorage();
    const render = () =>
      modal.open({
        title: 'Settings',
        content: buildSettingsContent(
          settings,
          quality,
          {
            version: VERSION,
            maxTextureSize: engine.renderer.three.capabilities.maxTextureSize,
            fullscreenSupported: fullscreen.isSupported,
            storage,
            libraryAvailable: !!library,
            onRequestPersistence: async () => {
              const granted = await requestPersistentStorage();
              toasts.show(granted ? 'Persistent storage granted.' : 'The browser declined persistent storage.', granted ? 'info' : 'warn');
            },
          },
          render,
        ),
        onClose: () => shell.setActiveSection('inspect'),
      });
    shell.setActiveSection('settings');
    render();
  };
  function navigate(section: NavSection): void {
    if (section === 'settings') void openSettings();
    else if (section === 'inspect') shell.setActiveSection('inspect');
    else {
      const phase = section === 'workshop' ? 'Phase 06' : 'Phase 03';
      const name = section === 'workshop' ? 'Workshop' : 'Collection';
      modal.open({
        title: `${name} — unavailable`,
        content: el('p', { text: `The ${name.toLowerCase()} is not part of this build. It is planned for ${phase} (see docs/ROADMAP.md).` }),
        actions: [{ label: 'Back to inspection', primary: true, onClick: () => modal.close() }],
      });
    }
  }

  // ---- Events → UI
  const showError = (error: AppError) => {
    const details = error.detail ? el('details', { class: 'tb-details' }, [el('summary', { text: 'Technical details' }), el('pre', { text: error.detail })]) : null;
    modal.open({
      title: error.title,
      tone: 'error',
      content: [el('p', { text: error.message }), ...(details ? [details] : [])],
      actions: [
        ...(error.retryable ? [{ label: 'Retry', primary: true, onClick: () => (modal.close(), void ctl.retry()) }] : []),
        { label: 'Show demo object', primary: !error.retryable && !ctl.displayed, onClick: () => (modal.close(), void ctl.showDemo()) },
        { label: 'Close', onClick: () => modal.close() },
      ],
    });
  };

  bus.on('model:loading', ({ label, cancellable }) => loading.start(label, cancellable));
  bus.on('model:progress', (p) => loading.update(p));
  bus.on('model:loaded', (payload) => {
    loading.hide();
    catalog.setActive(payload.entry, payload.libraryId);
    const displayed = ctl.displayed!;
    info.render(displayed);
    materialInspector.render();
    renderSurface();
    shell.setViewportTitle(payload.entry.displayName, payload.source === 'library' ? 'LIBRARY' : STATUS_LABEL[payload.entry.assetStatus]);
    // Asset-specific presentation defaults (not persisted as player preference).
    if (displayed.presentation.lightingPreset && displayed.presentation.lightingPreset !== inspection.lightingSettings.preset) {
      void setLighting({ preset: displayed.presentation.lightingPreset });
    }
    if (displayed.presentation.mode && displayed.presentation.mode !== inspection.presentationMode) applyMode(displayed.presentation.mode, false);
  });
  bus.on('model:cleared', () => {
    info.renderEmpty();
    materialInspector.render();
    renderSurface();
  });
  bus.on('materials:changed', () => materialInspector.render());
  bus.on('model:cancelled', () => {
    loading.hide();
    toasts.show('Loading cancelled.');
    if (!ctl.displayed) void ctl.showDemo();
  });
  bus.on('model:failed', ({ error }) => {
    loading.hide();
    if (wizard?.isOpen) return; // the wizard shows its own error
    showError(error);
  });
  bus.on('ui:toast', ({ message, tone }) => toasts.show(message, tone));
  bus.on('renderer:contextlost', () => (contextLost.hidden = false));
  bus.on('renderer:contextrestored', () => {
    contextLost.hidden = true;
    toasts.show('Graphics restored.');
  });
  bus.on('quality:changed', ({ level }) => toasts.show(`Graphics quality: ${level.toUpperCase()}`));

  window.addEventListener('unhandledrejection', (event) => {
    console.error('[Unhandled]', event.reason);
    toasts.show('An unexpected error occurred. See console for details.', 'error');
  });

  await ctl.showDemo();

  if (import.meta.env.DEV) {
    (window as unknown as { __tb: unknown }).__tb = { engine, scene: inspection, controller: ctl, settings, quality, assets, bus, library, textures, wizard, LIGHTING_PRESETS };
  }
  void controller;
}

boot().catch((error) => {
  console.error(error);
  showFatalScreen(
    document.getElementById('app')!,
    'Start-up failed',
    'The simulator could not start. Reload the page; if this persists, try another browser.',
    error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
  );
});
