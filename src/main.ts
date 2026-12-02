import './styles/main.css';
import { EventBus } from './core/EventBus';
import type { AppError, GameEvents } from './core/GameEvents';
import { Engine } from './core/Engine';
import { WebGLUnavailableError } from './core/Renderer';
import { QualityManager, defaultQualityFor, readDeviceHints } from './rendering/QualityManager';
import { SettingsStore, createDefaultSettings } from './state/SettingsStore';
import { AssetManager } from './assets/AssetManager';
import { InspectionScene } from './scenes/InspectionScene';
import { InspectionController } from './systems/InspectionController';
import { FullscreenService } from './systems/FullscreenService';
import { ViewportInput } from './input/ViewportInput';
import { CATALOG } from './data/catalog';
import { validateCatalog } from './data/catalogValidation';
import { AppShell, type NavSection } from './ui/AppShell';
import { CatalogPanel, STATUS_LABEL } from './ui/CatalogPanel';
import { InfoPanel } from './ui/InfoPanel';
import { LoadingOverlay } from './ui/LoadingOverlay';
import { Modal } from './ui/Modal';
import { StatsOverlay } from './ui/StatsOverlay';
import { ToastLayer } from './ui/Toast';
import { buildSettingsContent } from './ui/SettingsPanel';
import { showFatalScreen } from './ui/FatalScreen';
import { el } from './ui/dom';

const VERSION = `v${__APP_VERSION__} · Phase 01`;

function boot(): void {
  const host = document.getElementById('app')!;

  const catalogProblems = validateCatalog(CATALOG);
  if (catalogProblems.length) console.warn('[Catalog] validation problems:\n' + catalogProblems.join('\n'));

  const bus = new EventBus<GameEvents>();
  const settings = new SettingsStore(createDefaultSettings(defaultQualityFor(readDeviceHints())));
  const quality = new QualityManager(settings, bus);
  const fullscreen = new FullscreenService();

  host.replaceChildren();
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  // octet-stream keeps .glb selectable on iOS, which has no GLB file type.
  fileInput.accept = '.glb,.gltf,model/gltf-binary,model/gltf+json,application/octet-stream';
  fileInput.hidden = true;

  let controller: InspectionController | null = null;
  let scene: InspectionScene | null = null;
  const modal = { current: null as Modal | null };

  const openSettings = () => {
    const render = () =>
      modal.current!.open({
        title: 'Settings',
        content: buildSettingsContent(settings, quality, {
          version: VERSION,
          maxTextureSize: engine.renderer.three.capabilities.maxTextureSize,
          fullscreenSupported: fullscreen.isSupported,
        }, render),
        onClose: () => shell.setActiveSection('inspect'),
      });
    shell.setActiveSection('settings');
    render();
  };

  const showUnavailable = (section: NavSection) => {
    const phase = section === 'workshop' ? 'Phase 06' : 'Phase 03';
    const name = section === 'workshop' ? 'Workshop' : 'Collection';
    modal.current!.open({
      title: `${name} — unavailable`,
      content: el('p', {
        text: `The ${name.toLowerCase()} is not part of this build. It is planned for ${phase} (see docs/ROADMAP.md). Inspection and settings are fully functional.`,
      }),
      actions: [{ label: 'Back to inspection', primary: true, onClick: () => modal.current!.close() }],
    });
  };

  const shell = new AppShell(host, {
    onNavigate: (section) => {
      if (section === 'settings') openSettings();
      else if (section === 'inspect') shell.setActiveSection('inspect');
      else showUnavailable(section);
    },
    onResetView: () => scene?.resetView(),
    onToggleAutoRotate: () => settings.update({ autoRotate: !settings.get().autoRotate }),
    onImport: () => fileInput.click(),
    onFullscreen: async () => {
      const ok = await fullscreen.toggle();
      if (!ok) toasts.show('Fullscreen is not available in this browser. On iPhone, use “Add to Home Screen”.', 'warn');
    },
    onOpenSettings: openSettings,
  });
  shell.root.append(fileInput);
  modal.current = new Modal(shell.root, 'tb-dialog');
  const toasts = new ToastLayer(shell.root);

  // ---- Engine (fails cleanly when WebGL 2 is missing)
  let engine: Engine;
  try {
    engine = new Engine({ container: shell.viewport, bus, quality });
  } catch (error) {
    if (error instanceof WebGLUnavailableError) {
      showFatalScreen(
        host,
        'WebGL 2 is not available',
        'This simulator needs WebGL 2 for 3D rendering. Update your browser, enable hardware acceleration, or try Chrome, Safari 15+ or Firefox.',
        error.message,
      );
    } else {
      showFatalScreen(host, 'The 3D engine failed to start', 'An unexpected error occurred during start-up.', String(error));
    }
    return;
  }

  scene = new InspectionScene(engine.renderer.three, engine.renderer.canvas, () => engine.invalidate());
  engine.setScene(scene);
  const assets = new AssetManager(engine.renderer.three);
  controller = new InspectionController(engine, scene, assets, bus);
  const ctl = controller;
  const inspection = scene;

  // ---- Panels and overlays
  const catalog = new CatalogPanel(CATALOG, {
    onSelect: (entry) => {
      void ctl.select(entry);
      if (entry.assetStatus !== 'placeholder') shell.closeDrawers();
    },
    onImport: () => fileInput.click(),
  });
  shell.catalogBody.append(catalog.element);

  const info = new InfoPanel((variantId) => {
    ctl.setVariant(variantId);
    if (lastLoaded) info.render(lastLoaded.entry, lastLoaded.stats, ctl.variantId);
  });
  shell.infoBody.append(info.element);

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
    onFileDrop: (file) => void ctl.importFile(file),
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = ''; // allow re-importing the same file
    if (file) {
      shell.closeDrawers();
      void ctl.importFile(file);
    }
  });

  if (!fullscreen.isSupported) {
    shell.fullscreenButton.setAttribute('aria-disabled', 'true');
    shell.fullscreenButton.title = 'Fullscreen is not supported by this browser';
  }
  fullscreen.onChange(() => shell.fullscreenButton.setAttribute('aria-pressed', String(fullscreen.isActive)));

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

  // ---- Events → UI
  let lastLoaded: GameEvents['model:loaded'] | null = null;
  const showError = (error: AppError) => {
    const details = error.detail
      ? el('details', { class: 'tb-details' }, [el('summary', { text: 'Technical details' }), el('pre', { text: error.detail })])
      : null;
    modal.current!.open({
      title: error.title,
      tone: 'error',
      content: [el('p', { text: error.message }), ...(details ? [details] : [])],
      actions: [
        ...(error.retryable ? [{ label: 'Retry', primary: true, onClick: () => { modal.current!.close(); void ctl.retry(); } }] : []),
        { label: 'Show demo object', primary: !error.retryable && !lastLoaded, onClick: () => { modal.current!.close(); void ctl.showDemo(); } },
        { label: 'Close', onClick: () => modal.current!.close() },
      ],
    });
  };

  bus.on('model:loading', ({ label, cancellable }) => loading.start(label, cancellable));
  bus.on('model:progress', (p) => loading.update(p));
  bus.on('model:loaded', (payload) => {
    lastLoaded = payload;
    loading.hide();
    catalog.setActive(payload.entry);
    info.render(payload.entry, payload.stats, ctl.variantId);
    shell.setViewportTitle(payload.entry.displayName, STATUS_LABEL[payload.entry.assetStatus]);
  });
  bus.on('model:cleared', () => {
    lastLoaded = null;
    info.renderEmpty();
  });
  bus.on('model:cancelled', () => {
    loading.hide();
    toasts.show('Loading cancelled.');
    if (!lastLoaded) void ctl.showDemo();
  });
  bus.on('model:failed', ({ error }) => {
    loading.hide();
    showError(error);
  });
  bus.on('ui:toast', ({ message, tone }) => toasts.show(message, tone));
  bus.on('renderer:contextlost', () => (contextLost.hidden = false));
  bus.on('renderer:contextrestored', () => {
    contextLost.hidden = true;
    toasts.show('Graphics restored.');
  });
  bus.on('quality:changed', ({ level }) => {
    toasts.show(`Graphics quality: ${level.toUpperCase()}`);
  });

  window.addEventListener('unhandledrejection', (event) => {
    console.error('[Unhandled]', event.reason);
    toasts.show('An unexpected error occurred. See console for details.', 'error');
  });

  void ctl.showDemo();

  if (import.meta.env.DEV) {
    (window as unknown as { __tb: unknown }).__tb = { engine, scene: inspection, controller: ctl, settings, quality, assets, bus };
  }
}

try {
  boot();
} catch (error) {
  console.error(error);
  showFatalScreen(
    document.getElementById('app')!,
    'Start-up failed',
    'The simulator could not start. Reload the page; if this persists, try another browser.',
    error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
  );
}
