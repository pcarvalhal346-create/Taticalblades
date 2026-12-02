import { el, iconButton } from './dom';
import { ICONS } from './icons';

export type NavSection = 'inspect' | 'workshop' | 'collection' | 'settings';
type Layout = 'desktop' | 'mobile';

export interface ShellCallbacks {
  onNavigate: (section: NavSection) => void;
  onResetView: () => void;
  onToggleAutoRotate: () => void;
  onImport: () => void;
  onFullscreen: () => void;
  onOpenSettings: () => void;
}

const NAV: Array<{ id: NavSection; label: string; locked?: string }> = [
  { id: 'inspect', label: 'Inspect' },
  { id: 'workshop', label: 'Workshop', locked: 'Phase 06' },
  { id: 'collection', label: 'Collection', locked: 'Phase 03' },
  { id: 'settings', label: 'Settings' },
];

/** Same breakpoint as styles/main.css (keep in sync). */
const MOBILE_QUERY = '(max-width: 820px), (max-height: 500px) and (orientation: landscape)';

/**
 * Fullscreen game shell: top navigation, catalog panel/drawer, viewport,
 * information panel/bottom sheet and the contextual action bar.
 */
export class AppShell {
  readonly root: HTMLDivElement;
  readonly viewport: HTMLElement;
  /** Overlays that sit above the canvas (loading, stats, hints). */
  readonly overlays: HTMLDivElement;
  readonly catalogBody: HTMLDivElement;
  readonly infoBody: HTMLDivElement;
  readonly viewportTitle: HTMLDivElement;
  readonly autoRotateButton: HTMLButtonElement;
  readonly fullscreenButton: HTMLButtonElement;
  readonly hint: HTMLDivElement;

  private layout: Layout = 'desktop';
  private leftOpen = { desktop: true, mobile: false };
  private rightOpen = { desktop: true, mobile: false };
  private readonly media = matchMedia(MOBILE_QUERY);
  private readonly navButtons = new Map<NavSection, HTMLButtonElement>();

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

    const topbar = el('header', { class: 'tb-topbar' }, [
      catalogToggle,
      el('div', { class: 'tb-brand' }, [
        el('span', { class: 'tb-brand__mark', attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'tb-brand__text' }, [el('strong', { text: 'TACTICAL BLADES' }), el('small', { text: 'WORKSHOP SIMULATOR' })]),
      ]),
      nav,
      el('div', { class: 'tb-topbar__build', text: 'PHASE 01' }),
    ]);

    // ---- Panels
    this.catalogBody = el('div', { class: 'tb-panel__body' });
    this.infoBody = el('div', { class: 'tb-panel__body' });
    const leftPanel = this.panel('left', 'Catalog', this.catalogBody, () => this.toggleLeft(false));
    const rightPanel = this.panel('right', 'Object information', this.infoBody, () => this.toggleRight(false));

    // ---- Viewport
    this.overlays = el('div', { class: 'tb-overlays' });
    this.viewportTitle = el('div', { class: 'tb-viewport__title' });
    this.hint = el('div', { class: 'tb-hint', attrs: { 'aria-hidden': 'true' } });
    this.hint.textContent = matchMedia('(pointer: coarse)').matches
      ? 'Drag to rotate · Pinch to zoom · Double-tap to reset'
      : 'Drag to rotate · Scroll to zoom · Double-click to reset · Drop a .glb to import';
    this.viewport = el('main', { class: 'tb-viewport', attrs: { 'aria-label': 'Inspection viewport' } }, [
      this.overlays,
      this.viewportTitle,
      this.hint,
    ]);

    // ---- Action bar
    this.autoRotateButton = iconButton(ICONS.rotate, 'Turntable', { class: 'tb-action', shortLabel: 'Rotate', onClick: callbacks.onToggleAutoRotate });
    this.autoRotateButton.setAttribute('aria-pressed', 'false');
    this.fullscreenButton = iconButton(ICONS.fullscreen, 'Fullscreen', { class: 'tb-action', shortLabel: 'Full', onClick: callbacks.onFullscreen });
    const actionbar = el('footer', { class: 'tb-actionbar', attrs: { 'aria-label': 'Inspection controls' } }, [
      el('div', { class: 'tb-actionbar__group' }, [
        iconButton(ICONS.catalog, 'Catalog', { class: 'tb-action tb-action--catalog', onClick: () => this.toggleLeft() }),
        iconButton(ICONS.reset, 'Reset view', { class: 'tb-action', shortLabel: 'Reset', onClick: callbacks.onResetView }),
        this.autoRotateButton,
        iconButton(ICONS.import, 'Import GLB', { class: 'tb-action', shortLabel: 'Import', onClick: callbacks.onImport }),
        this.fullscreenButton,
        iconButton(ICONS.info, 'Info', { class: 'tb-action', onClick: () => this.toggleRight() }),
        iconButton(ICONS.settings, 'Graphics', { class: 'tb-action', onClick: callbacks.onOpenSettings }),
      ]),
    ]);

    const scrim = el('div', { class: 'tb-scrim', on: { click: () => this.closeDrawers() } });

    this.root = el('div', { class: 'tb-app' }, [topbar, leftPanel, this.viewport, rightPanel, actionbar, scrim]);
    host.append(this.root);

    this.root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.layout === 'mobile') this.closeDrawers();
    });
    this.media.addEventListener('change', () => this.syncLayout());
    this.syncLayout();
    this.setActiveSection('inspect');
  }

  get isMobile(): boolean {
    return this.layout === 'mobile';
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

  setViewportTitle(name: string, status: string): void {
    this.viewportTitle.replaceChildren(el('span', { class: 'tb-label', text: status }), el('strong', { text: name }));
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

  /** On phones the catalog closes itself after a choice to free the viewport. */
  closeDrawers(): void {
    if (this.layout !== 'mobile') return;
    this.leftOpen.mobile = false;
    this.rightOpen.mobile = false;
    this.apply();
  }

  private panel(side: 'left' | 'right', title: string, body: HTMLElement, onClose: () => void): HTMLElement {
    return el('aside', { class: `tb-panel tb-panel--${side}`, attrs: { 'aria-label': title } }, [
      el('div', { class: 'tb-panel__header' }, [
        side === 'right' ? el('span', { class: 'tb-sheet-handle', attrs: { 'aria-hidden': 'true' } }) : null,
        el('h2', { class: 'tb-label tb-panel__title', text: title }),
        iconButton(side === 'left' ? ICONS.collapseLeft : ICONS.collapseRight, `Hide ${title.toLowerCase()}`, {
          class: 'tb-btn--ghost tb-panel__close',
          showLabel: false,
          onClick: onClose,
        }),
      ]),
      body,
    ]);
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
  }
}
