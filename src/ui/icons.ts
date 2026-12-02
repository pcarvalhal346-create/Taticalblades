/** Inline SVG icons (24×24, stroke = currentColor). No icon font or network request. */
const svg = (body: string) =>
  `<svg class="tb-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const ICONS = {
  catalog: svg('<path d="M4 5h16M4 12h16M4 19h10"/>'),
  reset: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>'),
  rotate: svg('<path d="M20 12a8 8 0 0 1-14.7 4.4"/><path d="M4 12a8 8 0 0 1 14.7-4.4"/><path d="M19 3v4.6h-4.6"/><path d="M5 21v-4.6h4.6"/>'),
  import: svg('<path d="M12 4v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4 17v3h16v-3"/>'),
  fullscreen: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  info: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.2"/>'),
  settings: svg('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  collapseLeft: svg('<path d="M14 6l-6 6 6 6"/>'),
  collapseRight: svg('<path d="M10 6l6 6-6 6"/>'),
  lock: svg('<rect x="5.5" y="10.5" width="13" height="9" rx="1.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
  blade: svg('<path d="M3 15.5 15 7.5c2.5-1.6 5-1.5 6-1-1.2 3-4.5 6.5-9 8L3 15.5Z"/><path d="M3 15.5 2 18"/>'),
  cube: svg('<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>'),
  warning: svg('<path d="M12 4 21 19H3L12 4Z"/><path d="M12 10v4.5M12 17v.2"/>'),
} as const;
