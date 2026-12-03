import { el, iconButton } from './dom';
import { ICONS } from './icons';

export type NavSection = 'home' | 'missions' | 'play' | 'catalog' | 'inspect' | 'inventory' | 'collections' | 'profile' | 'workshop' | 'settings' | 'dev';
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

export const NAV: Array<{ id: NavSection; label: string; icon: string; locked?: string; devOnly?: boolean }> = [
  { id: 'home', label: 'Home', icon: ICONS.home },
  { id: 'missions', label: 'Operations', icon: ICONS.target },
  { id: 'catalog', label: 'Catalog', icon: ICONS.grid },
  { id: 'inspect', label: 'Inspect', icon: ICONS.views },
  { id: 'inventory', label: 'Inventory', icon: ICONS.box },
  { id: 'collections', label: 'Collections', icon: ICONS.trophy },
  { id: 'profile', label: 'Profile', icon: ICONS.user },
  { id: 'workshop', label: 'Workshop', icon: ICONS.wrench, locked: 'Phase 06' },
  { id: 'settings', label: 'Settings', icon: ICONS.settings },
  { id: 'dev', label: 'Dev', icon: ICONS.edit, devOnly: true },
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
 * Fullscreen game shell: navigation (top bar on desktop, drawer on phones),
 * a screen host for non-3D sections, and the inspection layout (viewport,
 * tabbed object panel / bottom sheet, action bar, import dock).
 */
export class AppShell {
  readonly root: HTMLDivElement;
  readonly viewport: HTMLElement;
  readonly overlays: HTMLDivElement;
  readonly tabBodies: Record<InfoTab, HTMLDivElement>;
  readonly viewportTitle: HTMLDivElement;
  readonly autoRotateButton: HTMLButtonElement;
  readonly modeButton: HTMLButtonElement;
  readonly fullscreenButton: HTMLButtonElement;
  readonly hint: HTMLDivElement;
  readonly dock: HTMLDivElement;
  /** Container for non-inspection screens (home, catalog, …). */
  readonly screenHost: HTMLElement;

  private layout: Layout = 'desktop';
  private navOpen = false;
  private rightOpen = { desktop: true, mobile: false };
  private activeTab: InfoTab = 'info';
  private section: NavSection = 'inspect';
  private readonly media = matchMedia(MOBILE_QUERY);
  private readonly navButtons: HTMLButtonElement[] = [];
  private readonly tabButtons = new Map<InfoTab, HTMLButtonElement>();
  private readonly viewsMenu: HTMLDivElement;
  private readonly sectionTitle: HTMLSpanElement;
  private readonly navDrawer: HTMLElement;
  private tabListeners = new Set<(tab: InfoTab) => void>();
  private insetListener: ((bottom: number, right: number) => void) | null = null;
  private insetTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: HTMLElement, callbacks: ShellCallbacks) {
    const navItem = (item: (typeof NAV)[number], variant: 'top' | 'drawer') => {
      const button = el(
        'button',
        {
          class: variant === 'top' ? 'tb-nav__item' : 'tb-navdrawer__item',
          attrs: { type: 'button', 'data-section': item.id, 'aria-disabled': item.locked ? 'true' : undefined, hidden: item.devOnly },
          on: {
            click: () => {
              this.navOpen = false;
              this.apply();
              callbacks.onNavigate(item.id);
            },
          },
        },
        [
          variant === 'drawer' ? el('span', { html: item.icon }) : null,
          el('span', { text: variant === 'top' ? item.label.toUpperCase() : item.label }),
          item.locked ? el('span', { class: 'tb-nav__lock', html: ICONS.lock, attrs: { title: `Unavailable — ${item.locked}` } }) : null,
          item.locked && variant === 'drawer' ? el('small', { class: 'tb-navdrawer__note', text: item.locked }) : null,
        ],
      );
      this.navButtons.push(button);
      return button;
    };

    // ---- Top bar
    const nav = el('nav', { class: 'tb-nav', attrs: { 'aria-label': 'Main' } }, NAV.map((i) => navItem(i, 'top')));
    const menuButton = iconButton(ICONS.catalog, 'Menu', { class: 'tb-btn--ghost tb-topbar__catalog', showLabel: false, onClick: () => this.toggleNav() });
    this.fullscreenButton = iconButton(ICONS.fullscreen, 'Fullscreen', { class: 'tb-btn--ghost tb-topbar__icon', showLabel: false, onClick: callbacks.onFullscreen });
    this.sectionTitle = el('span', { class: 'tb-topbar__section' });
    const topbar = el('header', { class: 'tb-topbar' }, [
      menuButton,
      el('div', { class: 'tb-brand' }, [
        el('span', { class: 'tb-brand__mark', attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'tb-brand__text' }, [el('strong', { text: 'TACTICAL BLADES' }), el('small', { text: 'OPERATIONS · WORKSHOP' })]),
      ]),
      nav,
      this.sectionTitle,
      el('div', { class: 'tb-topbar__end' }, [el('div', { class: 'tb-topbar__build', text: 'PHASE M2' }), this.fullscreenButton]),
    ]);

    // ---- Navigation drawer (phones)
    this.navDrawer = el('aside', { class: 'tb-navdrawer', attrs: { 'aria-label': 'Navigation' } }, [
      el('div', { class: 'tb-panel__header' }, [el('h2', { class: 'tb-label tb-panel__title', text: 'Tactical Blades' })]),
      el('nav', { class: 'tb-navdrawer__list' }, NAV.map((i) => navItem(i, 'drawer'))),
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
    this.viewport = el('main', { class: 'tb-viewport', attrs: { 'aria-label': 'Inspection viewport' } }, [this.overlays, this.viewportTitle, this.hint, this.viewsMenu]);

    // ---- Action bar
    this.autoRotateButton = iconButton(ICONS.rotate, 'Turntable', { class: 'tb-action', shortLabel: 'Rotate', onClick: callbacks.onToggleAutoRotate });
    this.autoRotateButton.setAttribute('aria-pressed', 'false');
    this.modeButton = iconButton(ICONS.bench, 'Bench mode', { class: 'tb-action', shortLabel: 'Bench', onClick: callbacks.onToggleMode });
    const viewsButton = iconButton(ICONS.views, 'Views', { class: 'tb-action', onClick: () => this.toggleViewsMenu() });
    viewsButton.setAttribute('aria-haspopup', 'menu');
    const actionbar = el('footer', { class: 'tb-actionbar', attrs: { 'aria-label': 'Inspection controls' } }, [
      el('div', { class: 'tb-actionbar__group' }, [
        iconButton(ICONS.reset, 'Reset view', { class: 'tb-action', shortLabel: 'Reset', onClick: callbacks.onResetView }),
        viewsButton,
        this.modeButton,
        this.autoRotateButton,
        iconButton(ICONS.camera, 'Photo mode', { class: 'tb-action', shortLabel: 'Photo', onClick: callbacks.onPhoto }),
        iconButton(ICONS.import, 'Import GLB', { class: 'tb-action', shortLabel: 'Import', onClick: callbacks.onImport }),
        iconButton(ICONS.panel, 'Panel', { class: 'tb-action', onClick: () => this.toggleRight() }),
      ]),
    ]);

    this.screenHost = el('section', { class: 'tb-screen-host', attrs: { hidden: true, 'aria-live': 'polite' } });
    this.dock = el('div', { class: 'tb-dock', attrs: { hidden: true } });
    const scrim = el('div', { class: 'tb-scrim', on: { click: () => this.closeDrawers() } });
    this.root = el('div', { class: 'tb-app' }, [topbar, this.viewport, rightPanel, actionbar, this.screenHost, this.navDrawer, scrim, this.dock]);
    host.append(this.root);

    document.addEventListener('pointerdown', (event) => {
      if (!this.viewsMenu.hidden && !this.viewsMenu.contains(event.target as Node) && !viewsButton.contains(event.target as Node)) this.viewsMenu.hidden = true;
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

  get currentSection(): NavSection {
    return this.section;
  }

  setDevVisible(visible: boolean): void {
    for (const b of this.navButtons) if (b.dataset.section === 'dev') b.hidden = !visible;
  }

  onTabChange(listener: (tab: InfoTab) => void): () => void {
    this.tabListeners.add(listener);
    return () => this.tabListeners.delete(listener);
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

  showTab(tab: InfoTab, open = false): void {
    this.activeTab = tab;
    for (const [id, button] of this.tabButtons) button.setAttribute('aria-selected', String(id === tab));
    for (const [id, body] of Object.entries(this.tabBodies) as Array<[InfoTab, HTMLDivElement]>) body.hidden = id !== tab;
    if (open) this.toggleRight(true);
    for (const listener of this.tabListeners) listener(tab);
  }

  /**
   * Switch the visible section: 'inspect' shows the 3D layout, 'play' the
   * fullscreen mission viewport, others the screen host.
   */
  setActiveSection(section: NavSection): void {
    this.section = section;
    this.root.dataset.section = section;
    this.screenHost.hidden = section === 'inspect' || section === 'play';
    if (section === 'play') this.closeDrawers();
    const item = NAV.find((n) => n.id === section);
    this.sectionTitle.textContent = item ? item.label.toUpperCase() : '';
    for (const button of this.navButtons) {
      if (button.dataset.section === section) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    this.reportInset();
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

  setPhotoMode(active: boolean): void {
    this.root.dataset.photo = active ? 'on' : 'off';
    this.viewsMenu.hidden = true;
    this.reportInset();
  }

  hideHint(): void {
    this.hint.classList.add('is-hidden');
  }

  toggleNav(force?: boolean): void {
    this.navOpen = force ?? !this.navOpen;
    if (this.navOpen) this.rightOpen.mobile = false;
    this.apply();
  }

  toggleRight(force?: boolean): void {
    const open = force ?? !this.rightOpen[this.layout];
    this.rightOpen[this.layout] = open;
    if (open && this.layout === 'mobile') this.navOpen = false;
    this.apply();
  }

  closeDrawers(): void {
    this.navOpen = false;
    if (this.layout === 'mobile') this.rightOpen.mobile = false;
    this.apply();
  }

  private reportInset(): void {
    clearTimeout(this.insetTimer);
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
    const right = this.rightOpen[this.layout];
    this.root.dataset.nav = this.navOpen ? 'open' : 'closed';
    this.root.dataset.right = right ? 'open' : 'closed';
    this.navDrawer.inert = !this.navOpen;
    const right$ = this.root.querySelector<HTMLElement>('.tb-panel--right');
    if (right$) right$.inert = !right;
    this.reportInset();
  }
}
