import { AudioEngine } from './audio/AudioEngine';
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
import { AssetLibrary } from './state/AssetLibrary';
import { LocalCatalogStore, SaveSystem, ThumbnailCache, sanitizeLocalBlade } from './state/SaveSystem';
import { createBackup, parseBackup } from './state/SaveGame';
import { AssetManager } from './assets/AssetManager';
import { TextureLibrary } from './materials/TextureLibrary';
import { InspectionScene, type LightingState } from './scenes/InspectionScene';
import { InspectionController } from './systems/InspectionController';
import { FullscreenService } from './systems/FullscreenService';
import { AdaptiveQuality } from './systems/AdaptiveQuality';
import { ThumbnailService } from './systems/ThumbnailService';
import { captureFrame, captureThumbnail, deliverImage, photoFileName } from './systems/PhotoCapture';
import { ViewportInput } from './input/ViewportInput';
import { loadAssetManifest } from './data/assetManifest';
import { buildCatalogManifest, loadBundledCatalog, parseCatalogManifest } from './data/catalogManifest';
import { BUILTIN_ASSETS, BUILTIN_BLADES, COLLECTIONS, DEMO_BLADE_ID, MANUFACTURER_GROUPS, VARIANTS } from './data/builtinCatalog';
import { GameSession } from './game/GameSession';
import { generateSyntheticBlades, libraryAssetId, libraryBladeId, Registry } from './game/Registry';
import { tierForLevel } from './game/Progression';
import type { BladeDefinition } from './game/types';
import { AppShell, type NavSection } from './ui/AppShell';
import { STATUS_LABEL } from './ui/statusLabels';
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
import { AchievementToasts } from './ui/AchievementToasts';
import { runOnboarding } from './ui/Onboarding';
import { buildSettingsContent } from './ui/SettingsPanel';
import { showFatalScreen } from './ui/FatalScreen';
import { el } from './ui/dom';
import type { Screen, ScreenContext } from './ui/screens/common';
import { HomeScreen } from './ui/screens/HomeScreen';
import { CatalogScreen } from './ui/screens/CatalogScreen';
import { InventoryScreen } from './ui/screens/InventoryScreen';
import { CollectionsScreen } from './ui/screens/CollectionsScreen';
import { ProfileScreen } from './ui/screens/ProfileScreen';
import { DevCatalogScreen } from './ui/screens/DevCatalogScreen';
import { openBladeDetail, openItemDetail } from './ui/screens/details';
import { MissionsScreen } from './ui/screens/MissionsScreen';
import { MissionRunner } from './systems/MissionRunner';
import { MISSIONS, missionById } from './data/missions';
import { KNIVES } from './data/knives';
import { missionFinishes } from './game/Armoury';

const VERSION = `v${__APP_VERSION__} · Phase M5`;
const SCREEN_SECTIONS: NavSection[] = ['home', 'missions', 'catalog', 'inventory', 'collections', 'profile', 'dev'];

/** IndexedDB must never block start-up: give up after a few seconds. */
async function openDatabase(): Promise<Database | null> {
  try {
    return await Promise.race([Database.open(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('IndexedDB open timed out')), 4000))]);
  } catch (error) {
    console.warn('[Storage] IndexedDB unavailable', error);
    return null;
  }
}

function downloadJson(data: unknown, fileName: string): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function boot(): Promise<void> {
  const host = document.getElementById('app')!;
  const bus = new EventBus<GameEvents>();
  const settings = new SettingsStore(createDefaultSettings(defaultQualityFor(readDeviceHints())));
  if (new URLSearchParams(location.search).get('dev') === '1') settings.update({ developerMode: true });
  const quality = new QualityManager(settings, bus);
  const fullscreen = new FullscreenService();
  const dbPromise = openDatabase();
  const manifestPromise = loadAssetManifest();
  const bundledPromise = loadBundledCatalog();

  host.replaceChildren();
  let scene: InspectionScene | null = null;
  let wizard: ImportWizard | null = null;
  let enterPhotoMode: () => void = () => undefined;
  let applyMode: (mode: PresentationMode, persist?: boolean) => void = () => undefined;
  let navigate: (section: NavSection, push?: boolean) => void = () => undefined;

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
  const rewards = new AchievementToasts(shell.root);

  // ---- Engine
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

  // ---- Storage, catalog registry, player session
  const db = await dbPromise;
  const library = db ? new AssetLibrary(db) : null;
  const localStore = db ? new LocalCatalogStore(db) : null;
  const saves = new SaveSystem(db, bus);
  const assets = new AssetManager(engine.renderer.three);
  const ctl = new InspectionController(engine, inspection, assets, bus, textures, library);
  const manifest = await manifestPromise;
  const bundled = await bundledPromise;
  for (const p of [...manifest.problems, ...bundled.problems]) console.warn('[Catalog]', p);
  let synthetic: BladeDefinition[] = [];

  const buildRegistry = async (): Promise<Registry> => {
    const [libraryRecords, localBlades] = await Promise.all([library?.list().catch(() => []) ?? [], localStore?.list().catch(() => []) ?? []]);
    return new Registry({
      blades: BUILTIN_BLADES,
      assets: BUILTIN_ASSETS,
      variants: VARIANTS,
      collections: COLLECTIONS,
      manufacturers: MANUFACTURER_GROUPS,
      manifestEntries: manifest.entries,
      bundledBlades: bundled.blades,
      bundledAssets: bundled.assets,
      libraryRecords,
      localBlades,
      synthetic,
    });
  };
  let registry = await buildRegistry();
  let loaded;
  try {
    loaded = await saves.load();
  } catch (error) {
    console.error(error);
    loaded = await new SaveSystem(null, bus).load();
    toasts.show('Saved progress could not be read; playing without saving.', 'error');
  }
  if (loaded.recoveredFrom) toasts.show(`Saved data was unreadable and a new profile was started. ${loaded.recoveredFrom}`, 'error', 9000);
  const session = new GameSession(registry, loaded.save, bus, saves, {
    knives: KNIVES,
    finishes: missionFinishes(VARIANTS),
    missions: MISSIONS.map((m) => ({ id: m.id, name: m.name, intel: m.intel?.length ?? 0 })),
  });
  const rebuild = async () => {
    registry = await buildRegistry();
    session.setRegistry(registry);
  };
  library?.onChange(() => void rebuild());

  const thumbnails = new ThumbnailService(engine.renderer.three, assets, library, new ThumbnailCache(db), bus, () => engine.invalidate());

  // ---- Inspection context (which catalog entry / owned item is on the bench)
  let pendingContext: { bladeId: string; instanceId: string | null } | null = null;
  let currentContext: { bladeId: string; instanceId: string | null } | null = null;
  /** An inspection only counts once the player actually sees the bench. */
  let unrecorded = false;
  const recordIfVisible = () => {
    if (!unrecorded || !currentContext || shell.currentSection !== 'inspect') return;
    unrecorded = false;
    session.recordInspection(currentContext.bladeId, currentContext.instanceId);
    session.recordPresentationMode(inspection.presentationMode);
  };

  const inspect = async (bladeId: string, instanceId: string | null = null) => {
    const blade = registry.blade(bladeId);
    if (!blade || !registry.isAvailable(blade)) return toasts.show('This model has no available asset.', 'warn');
    const asset = registry.asset(blade.assetId)!;
    navigate('inspect');
    pendingContext = { bladeId, instanceId };
    if (asset.storage.kind === 'procedural') return void ctl.showDemo();
    if (asset.storage.kind === 'library') {
      const record = await library?.get(asset.storage.recordId);
      if (!record) {
        pendingContext = null;
        return toasts.show('The stored GLB for this model is missing. Re-import it.', 'error');
      }
      return void ctl.showLibraryAsset({ ...record, entry: { ...registry.toCatalogEntry(blade) }, presentation: record.presentation });
    }
    void ctl.select(registry.toCatalogEntry(blade));
  };

  // ---- Screens
  const ctx: ScreenContext = {
    session,
    registry: () => registry,
    thumbnails,
    bus,
    modal,
    settings,
    toast: (m, t) => toasts.show(m, t),
    navigate: (s) => navigate(s),
    inspect: (b, i) => void inspect(b, i ?? null),
    openBlade: (id) => openBladeDetail(ctx, id),
    openItem: (id) => openItemDetail(ctx, id),
    openImport: () => {
      navigate('inspect');
      wizard?.open({ kind: 'new' });
    },
    isDeveloper: () => settings.get().developerMode,
  };

  // ---- Operations (missions share the engine; the bench stays alive meanwhile)
  // One audio context for the app, created on the first gesture that needs it.
  const audio = new AudioEngine();
  const syncVolumes = () => audio.setVolumes(settings.get().soundVolume, settings.get().ambienceVolume);
  syncVolumes();
  settings.subscribe(syncVolumes);
  const missions = new MissionRunner({
    engine,
    audio,
    bus,
    settings,
    session,
    quality,
    fullscreen,
    host: shell.root,
    restoreScene: () => inspection,
    onExit: () => navigate('missions'),
  });
  const playMission = (id: string) => {
    const level = missionById(id);
    if (!level) return toasts.show('This mission is not available.', 'error');
    navigate('play');
    missions.start(level);
  };

  const screens: Partial<Record<NavSection, Screen>> = {
    home: new HomeScreen(ctx),
    missions: new MissionsScreen({
      missions: MISSIONS,
      session,
      play: playMission,
      toast: (message, tone) => toasts.show(message, tone),
      isDeveloper: () => settings.get().developerMode,
    }),
    catalog: new CatalogScreen(ctx),
    inventory: new InventoryScreen(ctx),
    collections: new CollectionsScreen(ctx),
    profile: new ProfileScreen(ctx, {
      saveNow: async () => {
        try {
          await session.saveNow();
          toasts.show('Progress saved.');
        } catch (error) {
          toasts.show(error instanceof Error ? error.message : 'Saving failed.', 'error');
        }
      },
      exportBackup: async () => {
        const records = (await library?.list().catch(() => [])) ?? [];
        const backup = createBackup({
          appVersion: VERSION,
          save: session.snapshot(),
          settings: settings.get(),
          catalogLocal: (await localStore?.list().catch(() => [])) ?? [],
          assetIndex: records.map((r) => ({ recordId: r.id, fileName: r.fileName, displayName: r.entry.displayName, byteLength: r.byteLength })),
        });
        downloadJson(backup, `tactical-blades-backup-${backup.createdAt.slice(0, 10)}.json`);
        toasts.show('Backup exported (player data only — GLB files are not included).');
      },
      importBackup: async (file) => {
        let parsed: ReturnType<typeof parseBackup>;
        try {
          parsed = parseBackup(await file.text());
        } catch (error) {
          return modal.open({ title: 'Backup rejected', tone: 'error', content: el('p', { text: error instanceof Error ? error.message : String(error) }), actions: [{ label: 'Close', onClick: () => modal.close() }] });
        }
        const { backup, save, warnings } = parsed;
        modal.open({
          title: 'Restore backup?',
          tone: 'error',
          content: [
            el('p', { text: `Backup from ${new Date(backup.createdAt).toLocaleString()} (${backup.appVersion}): ${save.profile.displayName}, ${save.inventory.length} item(s), ${save.profile.xp} XP.` }),
            el('p', { text: 'This REPLACES your current progress on this device. Imported GLB files are not part of backups.' }),
            ...warnings.map((w) => el('p', { class: 'tb-notice tb-notice--muted', text: w })),
          ],
          actions: [
            {
              label: 'Replace my progress',
              primary: true,
              onClick: async () => {
                modal.close();
                session.replace(save);
                if (localStore && backup.catalogLocal.length) {
                  const blades = backup.catalogLocal.map(sanitizeLocalBlade).filter((b): b is BladeDefinition => !!b);
                  await localStore.replaceAll(blades).catch(() => undefined);
                  await rebuild();
                }
                toasts.show('Backup restored.');
                renderScreen();
              },
            },
            { label: 'Cancel', onClick: () => modal.close() },
          ],
        });
      },
      resetProgress: async () => {
        await session.resetProgress();
        toasts.show('Progress reset.');
        renderScreen();
      },
      lastSavedAt: () => saves.lastSavedAt,
      persistent: () => saves.isPersistent,
      storage: () => estimateStorage(),
      requestPersistence: () => requestPersistentStorage(),
    }),
    dev: new DevCatalogScreen(ctx, {
      localBlades: async () => (await localStore?.list()) ?? [],
      saveLocal: async (blade) => {
        if (!localStore) throw new Error('Local storage is unavailable.');
        await localStore.put(blade);
        await rebuild();
      },
      deleteLocal: async (id) => {
        await localStore?.remove(id);
        await rebuild();
      },
      libraryRecords: async () => (await library?.list()) ?? [],
      regenerateThumbnail: async (assetId) => {
        const asset = registry.asset(assetId);
        if (asset) await thumbnails.regenerate(asset);
        renderScreen();
      },
      exportManifest: async () => {
        const locals = (await localStore?.list()) ?? [];
        if (!locals.length) return toasts.show('No local entries to export.', 'warn');
        downloadJson(buildCatalogManifest(locals, registry), 'tactical-blades-catalog.json');
        toasts.show('Manifest exported. Commit it as public/assets/catalog.json and upload the GLBs.');
      },
      importManifest: async (file) => {
        try {
          const parsed = parseCatalogManifest(JSON.parse(await file.text()));
          if (!localStore) throw new Error('Local storage is unavailable.');
          for (const blade of parsed.blades) await localStore.put({ ...blade, origin: 'local' });
          await rebuild();
          toasts.show(`Imported ${parsed.blades.length} entr${parsed.blades.length === 1 ? 'y' : 'ies'}${parsed.problems.length ? ` (${parsed.problems.length} skipped)` : ''}. Bundled assets must exist in the deployment.`, parsed.problems.length ? 'warn' : 'info');
        } catch (error) {
          toasts.show(`Manifest rejected: ${error instanceof Error ? error.message : String(error)}`, 'error');
        }
      },
      setSynthetic: (count) => {
        synthetic = count ? generateSyntheticBlades(count) : [];
        void rebuild();
      },
      syntheticCount: () => synthetic.length,
    }),
  };

  let renderTimer: ReturnType<typeof setTimeout> | undefined;
  const renderScreen = () => {
    const screen = screens[shell.currentSection];
    if (screen) screen.render();
  };
  const scheduleRender = () => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => {
      // Don't rebuild a screen under an open dialog (keeps form state).
      if (!modal.isOpen) renderScreen();
    }, 120);
  };

  navigate = (section: NavSection, push = true) => {
    if (section === 'settings') return void openSettings();
    if (section === 'workshop') {
      return modal.open({
        title: 'Workshop — unavailable',
        content: el('p', { text: 'The virtual workshop is not part of this build. It is planned for Phase 06 (see docs/ROADMAP.md).' }),
        actions: [{ label: 'Close', primary: true, onClick: () => modal.close() }],
      });
    }
    if (section === 'dev' && !settings.get().developerMode) section = 'home';
    if (section !== 'play' && missions.active) missions.stop();
    shell.setActiveSection(section);
    if (section === 'inspect' || section === 'play') {
      engine.loop.resume('screen');
      recordIfVisible();
    } else engine.loop.suspend('screen');
    const screen = screens[section];
    if (screen) {
      shell.screenHost.replaceChildren(screen.element);
      screen.render();
      shell.screenHost.scrollTop = 0;
    }
    if (push && location.hash !== `#/${section}`) {
      try {
        history.pushState(null, '', `#/${section}`);
      } catch {
        /* sandboxed frames may block history: navigation still works */
      }
    }
  };
  window.addEventListener('popstate', () => {
    const section = location.hash.replace('#/', '') as NavSection;
    // A mission is never resumed from history: '#/play' leads to the list.
    navigate(section === 'play' ? 'missions' : [...SCREEN_SECTIONS, 'inspect'].includes(section) ? section : 'home', false);
  });

  // ---- Inspection panels (Phase 02)
  const findLibraryRecord = async () => {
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
      if (!record) return;
      modal.open({
        title: 'Remove from library?',
        tone: 'error',
        content: el('p', { text: `“${record.entry.displayName}” and its stored GLB will be deleted from this device. Owned items of this model will show as unavailable. This cannot be undone.` }),
        actions: [
          {
            label: 'Remove',
            primary: true,
            onClick: async () => {
              modal.close();
              const cacheKey = ctl.displayed?.cacheKey ?? null;
              await ctl.showDemo();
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
    },
  });
  shell.tabBodies.info.append(info.element);

  const reflectionLabel = { value: 'Procedural studio (built-in, no external files)' };
  const renderLighting = () => lightingPanel.render({ lighting: inspection.lightingSettings, mode: inspection.presentationMode, reflectionSource: reflectionLabel.value }, inspection.environment.customName);
  const setLighting = async (patch: Partial<LightingState>) => {
    const result = await inspection.setLighting(patch);
    if (result) {
      reflectionLabel.value = result.source === 'hdri' ? 'HDRI environment' : result.source === 'custom-hdri' ? 'Custom HDRI' : 'Procedural studio (built-in, no external files)';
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
    if (ctl.displayed) session.recordPresentationMode(mode);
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

  const renderSurface = () => {
    const d = ctl.displayed;
    surface.render({ condition: d?.condition ?? 'factory-new', variants: d?.entry.cosmeticVariants ?? [], variantId: d?.variantId ?? null, hasModel: !!d });
  };
  const surface = new SurfacePanel({
    onCondition: (id) => {
      ctl.setCondition(id);
      if (currentContext?.instanceId) session.setItemCondition(currentContext.instanceId, id);
      renderSurface();
    },
    onVariant: (id) => {
      ctl.setVariant(id);
      if (currentContext?.instanceId) {
        try {
          session.setItemVariant(currentContext.instanceId, id);
        } catch {
          /* demo-only finish on an owned item: preview only */
        }
      }
      renderSurface();
    },
  });
  shell.tabBodies.surface.append(surface.element);
  renderSurface();

  wizard = new ImportWizard(shell.dock, {
    controller: ctl,
    scene: inspection,
    library,
    bus,
    captureThumbnail: () => captureThumbnail(engine),
    applyLighting: (id) => applyLightingPreset(id),
    applyMode: (mode) => applyMode(mode),
    onSaved: async (record) => {
      toasts.show(`Saved “${record.entry.displayName}” to the library.`);
      await rebuild();
      const report = ctl.displayed?.report;
      if (report) bus.emit('MODEL_VALIDATED', { assetId: libraryAssetId(record.id), errors: report.issues.filter((i) => i.severity === 'error').length, warnings: report.issues.filter((i) => i.severity === 'warning').length });
      session.recordImport(libraryAssetId(record.id), libraryBladeId(record.id));
      void inspect(libraryBladeId(record.id));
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
        session.recordPhoto();
      } catch (error) {
        if ((error as { name?: string })?.name === 'AbortError') return;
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

  // ---- Overlays & input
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
  new AdaptiveQuality(engine.monitor, quality, settings, bus).start();

  const applySettings = () => {
    const s = settings.get();
    inspection.cameraController.setAutoRotate(s.autoRotate);
    inspection.cameraController.setReduceMotion(s.reduceMotion);
    shell.setAutoRotate(s.autoRotate);
    shell.setDevVisible(s.developerMode);
    stats.setVisible(s.showStats);
  };
  settings.subscribe(applySettings);
  applySettings();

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
      });
    render();
  };

  // ---- Events → UI and game systems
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
    const displayed = ctl.displayed!;
    // Resolve which catalog entry is on the bench.
    let context = pendingContext;
    pendingContext = null;
    if (!context && payload.source === 'demo') context = { bladeId: DEMO_BLADE_ID, instanceId: null };
    if (!context && payload.source === 'library' && payload.libraryId) {
      const assetId = libraryAssetId(payload.libraryId);
      const blade = registry.listBlades().find((b) => b.assetId === assetId);
      if (blade) context = { bladeId: blade.id, instanceId: null };
    }
    currentContext = context;
    info.render(displayed);
    materialInspector.render();
    shell.setViewportTitle(payload.entry.displayName, payload.source === 'library' ? 'LIBRARY' : STATUS_LABEL[payload.entry.assetStatus]);
    if (context) {
      const item = context.instanceId ? session.item(context.instanceId) : undefined;
      if (item) {
        shell.setViewportTitle(item.customName ?? payload.entry.displayName, 'OWNED ITEM');
        if (item.variantId) ctl.setVariant(item.variantId);
        if (item.condition !== 'factory-new') ctl.setCondition(item.condition);
      }
      unrecorded = true;
      recordIfVisible();
    }
    renderSurface();
    if (displayed.presentation.lightingPreset && displayed.presentation.lightingPreset !== inspection.lightingSettings.preset) void setLighting({ preset: displayed.presentation.lightingPreset });
    if (displayed.presentation.mode && displayed.presentation.mode !== inspection.presentationMode) applyMode(displayed.presentation.mode, false);
  });
  bus.on('model:cleared', () => {
    currentContext = null;
    info.renderEmpty();
    materialInspector.render();
    renderSurface();
  });
  bus.on('materials:changed', () => materialInspector.render());
  bus.on('model:cancelled', () => {
    loading.hide();
    pendingContext = null;
    toasts.show('Loading cancelled.');
    if (!ctl.displayed) void ctl.showDemo();
  });
  bus.on('model:failed', ({ error }) => {
    loading.hide();
    pendingContext = null;
    if (wizard?.isOpen) return;
    showError(error);
  });
  bus.on('ui:toast', ({ message, tone }) => toasts.show(message, tone));
  bus.on('renderer:contextlost', () => (contextLost.hidden = false));
  bus.on('renderer:contextrestored', () => {
    contextLost.hidden = true;
    toasts.show('Graphics restored.');
  });
  bus.on('quality:changed', ({ level }) => toasts.show(`Graphics quality: ${level.toUpperCase()}`));
  bus.on('ACHIEVEMENT_UNLOCKED', ({ name, xp }) => rewards.show('achievement', `Achievement: ${name}`, `+${xp} XP`));
  bus.on('PLAYER_LEVEL_CHANGED', ({ level, tier }) => rewards.show('level', `Level ${level}`, tier || tierForLevel(level)));
  bus.on('COLLECTION_COMPLETED', ({ name }) => rewards.show('collection', `Collection complete`, name));
  bus.on('SAVE_FAILED', ({ message }) => toasts.show(`Saving failed: ${message}`, 'error', 6000));
  bus.on('GAME_STATE_CHANGED', scheduleRender);
  bus.on('REGISTRY_CHANGED', scheduleRender);
  bus.on('THUMBNAIL_GENERATED', () => undefined);

  // Inspection time (only while the bench is visible and the tab is active).
  setInterval(() => {
    if (shell.currentSection === 'inspect' && currentContext && !document.hidden && ctl.displayed) session.addInspectionTime(5, currentContext.instanceId);
  }, 5000);

  window.addEventListener('unhandledrejection', (event) => {
    console.error('[Unhandled]', event.reason);
    toasts.show('An unexpected error occurred. See console for details.', 'error');
  });

  // ---- Start
  const initial = location.hash.replace('#/', '') as NavSection;
  navigate(initial === 'play' ? 'missions' : [...SCREEN_SECTIONS, 'inspect'].includes(initial) ? initial : 'home', false);
  await ctl.showDemo();
  if (!session.profile.onboardingDone) runOnboarding(ctx, () => navigate('inspect'));

  if (import.meta.env.DEV || settings.get().developerMode) {
    (window as unknown as { __tb: unknown }).__tb = { engine, scene: inspection, missions, audio, controller: ctl, settings, quality, assets, bus, library, textures, wizard, session, get registry() { return registry; }, thumbnails, saves, LIGHTING_PRESETS };
  }
}

boot().catch((error) => {
  console.error(error);
  showFatalScreen(document.getElementById('app')!, 'Start-up failed', 'The simulator could not start. Reload the page; if this persists, try another browser.', error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error));
});
