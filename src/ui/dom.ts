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

let fieldCounter = 0;
const nextId = (prefix: string) => `${prefix}-${++fieldCounter}`;

/** Labelled range slider with live value readout. */
export function rangeField(options: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format?: (value: number) => string;
  onInput: (value: number) => void;
  disabled?: boolean;
}): HTMLDivElement {
  const id = nextId('tb-range');
  const format = options.format ?? ((v: number) => v.toFixed(2));
  const output = el('output', { class: 'tb-field__value', attrs: { for: id }, text: format(options.value) });
  const input = el('input', {
    class: 'tb-range',
    attrs: { id, type: 'range', min: options.min, max: options.max, step: options.step, value: options.value, disabled: options.disabled },
    on: {
      input: (event) => {
        const v = Number((event.target as HTMLInputElement).value);
        output.textContent = format(v);
        options.onInput(v);
      },
    },
  });
  return el('div', { class: 'tb-field' }, [
    el('div', { class: 'tb-field__row' }, [el('label', { class: 'tb-field__label', attrs: { for: id }, text: options.label }), output]),
    input,
  ]);
}

export function selectField<T extends string>(options: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}): HTMLDivElement {
  const id = nextId('tb-select');
  const select = el(
    'select',
    { class: 'tb-input', attrs: { id }, on: { change: (e) => options.onChange((e.target as HTMLSelectElement).value as T) } },
    options.options.map((o) => el('option', { attrs: { value: o.value, selected: o.value === options.value }, text: o.label })),
  );
  return el('div', { class: 'tb-field' }, [el('label', { class: 'tb-field__label', attrs: { for: id }, text: options.label }), select]);
}

export function textField(options: {
  label: string;
  value: string;
  placeholder?: string;
  multiline?: boolean;
  required?: boolean;
  type?: string;
  hint?: string;
  onInput: (value: string) => void;
}): HTMLDivElement {
  const id = nextId('tb-text');
  const attrs = { id, placeholder: options.placeholder, required: options.required, type: options.type ?? 'text', maxlength: options.multiline ? 2000 : 200 };
  const input = options.multiline
    ? el('textarea', { class: 'tb-input tb-input--area', attrs: { ...attrs, type: undefined, rows: 3 } })
    : el('input', { class: 'tb-input', attrs });
  input.value = options.value;
  input.addEventListener('input', () => options.onInput(input.value));
  return el('div', { class: 'tb-field' }, [
    el('label', { class: 'tb-field__label', attrs: { for: id } }, [options.label, options.required ? el('span', { class: 'tb-req', text: ' *' }) : null]),
    input,
    options.hint ? el('small', { class: 'tb-field__hint', text: options.hint }) : null,
  ]);
}

/** Segmented radio group (chips). */
export function segmented<T extends string>(options: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; title?: string }>;
  onChange: (value: T) => void;
  columns?: number;
}): HTMLDivElement {
  const group = el('div', {
    class: 'tb-segmented',
    attrs: { role: 'radiogroup', 'aria-label': options.label, style: `grid-template-columns: repeat(${options.columns ?? options.options.length}, 1fr)` },
  });
  const buttons = options.options.map((o) =>
    el('button', {
      class: 'tb-segmented__opt',
      attrs: { type: 'button', role: 'radio', 'aria-checked': String(o.value === options.value), title: o.title },
      text: o.label,
      on: {
        click: () => {
          for (const b of buttons) b.setAttribute('aria-checked', String(b === buttonsByValue.get(o.value)));
          options.onChange(o.value);
        },
      },
    }),
  );
  const buttonsByValue = new Map(options.options.map((o, i) => [o.value, buttons[i]]));
  group.append(...buttons);
  return group;
}

export function section(title: string, children: Array<Node | null | false | undefined>, extra?: Node): HTMLElement {
  return el('section', { class: 'tb-info__section' }, [
    el('div', { class: 'tb-section__head' }, [el('h3', { class: 'tb-label', text: title }), extra ?? null]),
    ...children,
  ]);
}
