import { el, iconButton } from './dom';
import { ICONS } from './icons';

export type NavSection = 'inspect' | 'workshop' | 'collection' | 'settings';
export type InfoTab = 'info' | 'lighting' | 'materials' | 'surface';
type Layout = 'desktop' | 'mobile';

export interface ShellCallbacks {
  onNavigate: (section: NavSection) => void;
  onResetView: () => void;
  onViewPreset: (view: 'front' | 'side' | 'top' | 'three-quarter' | 'default') => void;
  onToggleMode: () => void;
  onToggleAutoRotate: () => void;
  onPhoto: () => void;
  onImport: () => void;
  onFullscreen: () => void;
}

const NAV: Array<{ id: NavSection; label: string; locked?: string }> = [
  { id: 'inspect', label: 'Inspect' },
  { id: 'workshop', label: 'Workshop', locked: 'Phase 06' },
  { id: 'collection', label: 'Collection', locked: 'Phase 03' },
  { id: 'settings', label: 'Settings' },
];

const TABS: Array<{ id: InfoTab; label: string; icon: string }> = [
  { id: 'info', label: 'Info', icon: ICONS.info },
  { id: 'lighting', label: 'Lighting', icon: ICONS.light },
  { id: 'materials', label: 'Materials', icon: ICONS.layers },
  { id: 'surface', label: 'Surface', icon: ICONS.sparkle },
];

/** Same breakpoint as styles/main.css (keep in sync). */
const MOBILE_QUERY = '(max-width: 820px), (max-height: 500px) and (orientation: landscape)';

/**
 * Fullscreen game shell: top navigation, catalog panel/drawer, viewport,
 * tabbed object panel / bottom sheet, contextual action bar and an overlay
 * slot (import wizard, photography mode).
 */
export class AppShell {
  readonly root: HTMLDivElement;
  readonly viewport: HTMLElement;
  readonly overlays: HTMLDivElement;
  readonly catalogBody: HTMLDivElement;
  readonly tabBodies: Record<InfoTab, HTMLDivElement>;
  readonly viewportTitle: HTMLDivElement;
  readonly autoRotateButton: HTMLButtonElement;
  readonly modeButton: HTMLButtonElement;
  readonly fullscreenButton: HTMLButtonElement;
  readonly hint: HTMLDivElement;
  /** Floating layer for the import wizard (docked panel / bottom sheet). */
  readonly dock: HTMLDivElement;

  private layout: Layout = 'desktop';
  private leftOpen = { desktop: true, mobile: false };
  private rightOpen = { desktop: true, mobile: false };
  private activeTab: InfoTab = 'info';
  private readonly media = matchMedia(MOBILE_QUERY);
  private readonly navButtons = new Map<NavSection, HTMLButtonElement>();
  private readonly tabButtons = new Map<InfoTab, HTMLButtonElement>();
  private readonly viewsMenu: HTMLDivElement;
  private tabListeners = new Set<(tab: InfoTab) => void>();
  private insetListener: ((bottom: number, right: number) => void) | null = null;
  private insetTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: HTMLElement, callbacks: ShellCallbacks) {
    // ---- Top bar
    const nav = el(
      'nav',
      { class: 'tb-nav', attrs: { 'aria-label': 'Main' } },
      NAV.map((item) => {
        const button = el(
          'button',
          {
            class: 'tb-nav__item',
            attrs: { type: 'button', 'data-section': item.id, 'aria-disabled': item.locked ? 'true' : undefined },
            on: { click: () => callbacks.onNavigate(item.id) },
          },
          [
            el('span', { text: item.label.toUpperCase() }),
            item.locked ? el('span', { class: 'tb-nav__lock', html: ICONS.lock, attrs: { title: `Unavailable — ${item.locked}` } }) : null,
          ],
        );
        this.navButtons.set(item.id, button);
        return button;
      }),
    );
    const catalogToggle = iconButton(ICONS.catalog, 'Catalog', { class: 'tb-btn--ghost tb-topbar__catalog', showLabel: false, onClick: () => this.toggleLeft() });
    this.fullscreenButton = iconButton(ICONS.fullscreen, 'Fullscreen', { class: 'tb-btn--ghost tb-topbar__icon', showLabel: false, onClick: callbacks.onFullscreen });
    const topbar = el('header', { class: 'tb-topbar' }, [
      catalogToggle,
      el('div', { class: 'tb-brand' }, [
        el('span', { class: 'tb-brand__mark', attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'tb-brand__text' }, [el('strong', { text: 'TACTICAL BLADES' }), el('small', { text: 'WORKSHOP SIMULATOR' })]),
      ]),
      nav,
      el('div', { class: 'tb-topbar__end' }, [el('div', { class: 'tb-topbar__build', text: 'PHASE 02' }), this.fullscreenButton]),
    ]);

    // ---- Left panel (catalog)
    this.catalogBody = el('div', { class: 'tb-panel__body' });
    const leftPanel = el('aside', { class: 'tb-panel tb-panel--left', attrs: { 'aria-label': 'Catalog' } }, [
      el('div', { class: 'tb-panel__header' }, [
        el('h2', { class: 'tb-label tb-panel__title', text: 'Catalog' }),
        iconButton(ICONS.collapseLeft, 'Hide catalog', { class: 'tb-btn--ghost tb-panel__close', showLabel: false, onClick: () => this.toggleLeft(false) }),
      ]),
      this.catalogBody,
    ]);

    // ---- Right panel (tabs)
    this.tabBodies = {
      info: el('div', { class: 'tb-panel__body', attrs: { role: 'tabpanel', id: 'tb-tab-info' } }),
      lighting: el('div', { class: 'tb-panel__body', attrs: { role: 'tabpanel', id: 'tb-tab-lighting', hidden: true } }),
      materials: el('div', { class: 'tb-panel__body', attrs: { role: 'tabpanel', id: 'tb-tab-materials', hidden: true } }),
      surface: el('div', { class: 'tb-panel__body', attrs: { role: 'tabpanel', id: 'tb-tab-surface', hidden: true } }),
    };
    const tabList = el(
      'div',
      { class: 'tb-tabs', attrs: { role: 'tablist', 'aria-label': 'Object panels' } },
      TABS.map((tab) => {
        const button = el(
          'button',
          {
            class: 'tb-tab',
            attrs: { type: 'button', role: 'tab', 'aria-label': tab.label, title: tab.label, 'aria-controls': `tb-tab-${tab.id}`, 'aria-selected': String(tab.id === 'info') },
            on: { click: () => this.showTab(tab.id) },
          },
          [el('span', { html: tab.icon }), el('span', { text: tab.label })],
        );
        this.tabButtons.set(tab.id, button);
        return button;
      }),
    );
    const rightPanel = el('aside', { class: 'tb-panel tb-panel--right', attrs: { 'aria-label': 'Object panels' } }, [
      el('div', { class: 'tb-panel__header tb-panel__header--tabs' }, [
        el('span', { class: 'tb-sheet-handle', attrs: { 'aria-hidden': 'true' } }),
        tabList,
        iconButton(ICONS.collapseRight, 'Hide panel', { class: 'tb-btn--ghost tb-panel__close', showLabel: false, onClick: () => this.toggleRight(false) }),
      ]),
      ...Object.values(this.tabBodies),
    ]);

    // ---- Viewport
    this.overlays = el('div', { class: 'tb-overlays' });
    this.viewportTitle = el('div', { class: 'tb-viewport__title' });
    this.hint = el('div', { class: 'tb-hint', attrs: { 'aria-hidden': 'true' } });
    this.hint.textContent = matchMedia('(pointer: coarse)').matches
      ? 'Drag to rotate · Pinch to zoom · Double-tap to reset'
      : 'Drag to rotate · Scroll to zoom · Double-click to reset · Drop a .glb to import';
    this.viewsMenu = el(
      'div',
      { class: 'tb-popover', attrs: { role: 'menu', hidden: true, 'aria-label': 'Camera views' } },
      (
        [
          ['front', 'Front'],
          ['side', 'Side'],
          ['top', 'Top'],
          ['three-quarter', 'Three-quarter'],
          ['default', 'Default view'],
        ] as const
      ).map(([id, label]) =>
        el('button', {
          class: 'tb-popover__item',
          attrs: { type: 'button', role: 'menuitem' },
          text: label,
          on: {
            click: () => {
              this.viewsMenu.hidden = true;
              callbacks.onViewPreset(id);
            },
          },
        }),
      ),
    );
    this.viewport = el('main', { class: 'tb-viewport', attrs: { 'aria-label': 'Inspection viewport' } }, [
      this.overlays,
      this.viewportTitle,
      this.hint,
      this.viewsMenu,
    ]);

    // ---- Action bar
    this.autoRotateButton = iconButton(ICONS.rotate, 'Turntable', { class: 'tb-action', shortLabel: 'Rotate', onClick: callbacks.onToggleAutoRotate });
    this.autoRotateButton.setAttribute('aria-pressed', 'false');
    this.modeButton = iconButton(ICONS.bench, 'Bench mode', { class: 'tb-action', shortLabel: 'Bench', onClick: callbacks.onToggleMode });
    const viewsButton = iconButton(ICONS.views, 'Views', { class: 'tb-action', onClick: () => this.toggleViewsMenu() });
    viewsButton.setAttribute('aria-haspopup', 'menu');
    const actionbar = el('footer', { class: 'tb-actionbar', attrs: { 'aria-label': 'Inspection controls' } }, [
      el('div', { class: 'tb-actionbar__group' }, [
        iconButton(ICONS.catalog, 'Catalog', { class: 'tb-action tb-action--catalog', onClick: () => this.toggleLeft() }),
        iconButton(ICONS.reset, 'Reset view', { class: 'tb-action', shortLabel: 'Reset', onClick: callbacks.onResetView }),
        viewsButton,
        this.modeButton,
        this.autoRotateButton,
        iconButton(ICONS.camera, 'Photo mode', { class: 'tb-action', shortLabel: 'Photo', onClick: callbacks.onPhoto }),
        iconButton(ICONS.import, 'Import GLB', { class: 'tb-action', shortLabel: 'Import', onClick: callbacks.onImport }),
        iconButton(ICONS.panel, 'Panel', { class: 'tb-action', onClick: () => this.toggleRight() }),
      ]),
    ]);

    this.dock = el('div', { class: 'tb-dock', attrs: { hidden: true } });
    const scrim = el('div', { class: 'tb-scrim', on: { click: () => this.closeDrawers() } });
    this.root = el('div', { class: 'tb-app' }, [topbar, leftPanel, this.viewport, rightPanel, actionbar, scrim, this.dock]);
    host.append(this.root);

    document.addEventListener('pointerdown', (event) => {
      if (!this.viewsMenu.hidden && !this.viewsMenu.contains(event.target as Node) && !viewsButton.contains(event.target as Node)) {
        this.viewsMenu.hidden = true;
      }
    });
    this.root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        this.viewsMenu.hidden = true;
        if (this.layout === 'mobile') this.closeDrawers();
      }
    });
    this.media.addEventListener('change', () => this.syncLayout());
    this.syncLayout();
    this.setActiveSection('inspect');
  }

  get isMobile(): boolean {
    return this.layout === 'mobile';
  }

  get currentTab(): InfoTab {
    return this.activeTab;
  }

  /** Report how much of the viewport sheets/panels cover (phones). */
  onViewportInset(listener: (bottom: number, right: number) => void): void {
    this.insetListener = listener;
    const observer = new ResizeObserver(() => this.reportInset());
    observer.observe(this.dock);
    observer.observe(this.root.querySelector('.tb-panel--right')!);
    new MutationObserver(() => this.reportInset()).observe(this.dock, { attributes: true, attributeFilter: ['hidden'] });
    this.reportInset();
  }

  private reportInset(): void {
    clearTimeout(this.insetTimer);
    // Wait for the sheet transition to settle before measuring.
    this.insetTimer = setTimeout(() => {
      if (!this.insetListener) return;
      if (this.layout !== 'mobile' || this.root.dataset.photo === 'on') return this.insetListener(0, 0);
      const view = this.viewport.getBoundingClientRect();
      let bottom = 0;
      let right = 0;
      const sheets: HTMLElement[] = [];
      if (!this.dock.hidden) sheets.push(this.dock);
      if (this.rightOpen.mobile) sheets.push(this.root.querySelector<HTMLElement>('.tb-panel--right')!);
      for (const sheet of sheets) {
        const r = sheet.getBoundingClientRect();
        const sideSheet = r.width < view.width * 0.8 && r.left > view.left + 10;
        if (sideSheet) right = Math.max(right, view.right - r.left);
        else bottom = Math.max(bottom, view.bottom - r.top);
      }
      this.insetListener(Math.max(0, bottom), Math.max(0, right));
    }, 320);
  }

  onTabChange(listener: (tab: InfoTab) => void): () => void {
    this.tabListeners.add(listener);
    return () => this.tabListeners.delete(listener);
  }

  showTab(tab: InfoTab, open = false): void {
    this.activeTab = tab;
    for (const [id, button] of this.tabButtons) button.setAttribute('aria-selected', String(id === tab));
    for (const [id, body] of Object.entries(this.tabBodies) as Array<[InfoTab, HTMLDivElement]>) body.hidden = id !== tab;
    if (open) this.toggleRight(true);
    for (const listener of this.tabListeners) listener(tab);
  }

  setActiveSection(section: NavSection): void {
    for (const [id, button] of this.navButtons) {
      if (id === section) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }

  setAutoRotate(enabled: boolean): void {
    this.autoRotateButton.setAttribute('aria-pressed', String(enabled));
  }

  setPresentationMode(mode: 'bench' | 'floating'): void {
    const bench = mode === 'bench';
    this.modeButton.querySelector('.tb-icon')!.outerHTML = bench ? ICONS.bench : ICONS.floating;
    const [full, short] = this.modeButton.querySelectorAll('.tb-btn__label');
    full.textContent = bench ? 'Bench mode' : 'Floating mode';
    if (short) short.textContent = bench ? 'Bench' : 'Float';
    this.modeButton.setAttribute('aria-label', bench ? 'Presentation: bench (switch to floating)' : 'Presentation: floating (switch to bench)');
    this.modeButton.title = this.modeButton.getAttribute('aria-label')!;
  }

  setViewportTitle(name: string, status: string): void {
    this.viewportTitle.replaceChildren(el('span', { class: 'tb-label', text: status }), el('strong', { text: name }));
  }

  /** Photography mode hides all interface chrome. */
  setPhotoMode(active: boolean): void {
    this.root.dataset.photo = active ? 'on' : 'off';
    this.viewsMenu.hidden = true;
    this.reportInset();
  }

  hideHint(): void {
    this.hint.classList.add('is-hidden');
  }

  toggleLeft(force?: boolean): void {
    const open = force ?? !this.leftOpen[this.layout];
    this.leftOpen[this.layout] = open;
    if (open && this.layout === 'mobile') this.rightOpen.mobile = false;
    this.apply();
  }

  toggleRight(force?: boolean): void {
    const open = force ?? !this.rightOpen[this.layout];
    this.rightOpen[this.layout] = open;
    if (open && this.layout === 'mobile') this.leftOpen.mobile = false;
    this.apply();
  }

  closeDrawers(): void {
    if (this.layout !== 'mobile') return;
    this.leftOpen.mobile = false;
    this.rightOpen.mobile = false;
    this.apply();
  }

  private toggleViewsMenu(): void {
    this.viewsMenu.hidden = !this.viewsMenu.hidden;
    if (!this.viewsMenu.hidden) this.viewsMenu.querySelector<HTMLElement>('button')?.focus();
  }

  private syncLayout(): void {
    this.layout = this.media.matches ? 'mobile' : 'desktop';
    this.root.dataset.layout = this.layout;
    this.apply();
  }

  private apply(): void {
    const left = this.leftOpen[this.layout];
    const right = this.rightOpen[this.layout];
    this.root.dataset.left = left ? 'open' : 'closed';
    this.root.dataset.right = right ? 'open' : 'closed';
    const left$ = this.root.querySelector<HTMLElement>('.tb-panel--left');
    const right$ = this.root.querySelector<HTMLElement>('.tb-panel--right');
    if (left$) left$.inert = !left;
    if (right$) right$.inert = !right;
    this.reportInset();
  }
}
