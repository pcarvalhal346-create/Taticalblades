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
  views: svg('<path d="M3 8V5h3M21 8V5h-3M3 16v3h3M21 16v3h-3"/><circle cx="12" cy="12" r="3.2"/>'),
  bench: svg('<path d="M3 10h18M5 10v8M19 10v8M3 14h18"/><path d="M8 7.5h8"/>'),
  floating: svg('<path d="M6 9.5h12"/><path d="M9 6.5h6"/><ellipse cx="12" cy="18" rx="6" ry="1.4"/>'),
  camera: svg('<path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4V8Z"/><circle cx="12" cy="13.2" r="3.4"/>'),
  panel: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M14.5 4.5v15"/>'),
  light: svg('<circle cx="12" cy="12" r="3.6"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>'),
  layers: svg('<path d="M12 4 21 9l-9 5-9-5 9-5Z"/><path d="M3 13.5 12 18.5l9-5"/>'),
  sparkle: svg('<path d="M12 3.5 13.8 10.2 20.5 12 13.8 13.8 12 20.5 10.2 13.8 3.5 12 10.2 10.2 12 3.5Z"/>'),
  save: svg('<path d="M5 4h11l3 3v13H5V4Z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>'),
  trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/>'),
  eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 8.5 4.5 9 6-.3.9-1.4 2.6-3.2 4M6.4 7.6C4.5 8.9 3.4 10.9 3 12c.5 1.5 4 6 9 6 1.4 0 2.6-.3 3.7-.8"/>'),
  share: svg('<path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 12v8h14v-8"/>'),
} as const;
