type Child = Node | string | null | undefined | false;

export interface ElOptions {
  class?: string;
  text?: string;
  html?: string;
  attrs?: Record<string, string | number | boolean | undefined>;
  on?: Partial<{ [K in keyof HTMLElementEventMap]: (event: HTMLElementEventMap[K]) => void }>;
}

/** Tiny element factory — keeps UI code declarative without a framework. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElOptions = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.class) node.className = options.class;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.html !== undefined) node.innerHTML = options.html;
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value === undefined || value === false) continue;
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  if (options.on) {
    for (const [type, handler] of Object.entries(options.on)) {
      node.addEventListener(type, handler as EventListener);
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

/** Icon-only or icon+label button with an accessible name. */
export function iconButton(
  icon: string,
  label: string,
  options: { class?: string; showLabel?: boolean; shortLabel?: string; onClick?: () => void } = {},
): HTMLButtonElement {
  const button = el('button', {
    class: `tb-btn ${options.class ?? ''}`.trim(),
    attrs: { type: 'button', 'aria-label': label, title: label },
    on: options.onClick ? { click: () => options.onClick!() } : undefined,
  });
  button.innerHTML = icon;
  if (options.showLabel !== false) {
    button.append(el('span', { class: 'tb-btn__label', text: label }));
    // Compact label for phone action bars; the accessible name stays `label`.
    if (options.shortLabel) button.append(el('span', { class: 'tb-btn__label tb-btn__label--short', text: options.shortLabel, attrs: { 'aria-hidden': 'true' } }));
  }
  return button;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}
