// Tiny DOM builder. Text is always set via textContent (never innerHTML).

type Child = Node | string | number | null | undefined | false;

export interface ElProps {
  class?: string;
  text?: string;
  style?: Partial<CSSStyleDeclaration> | Record<string, string>;
  attrs?: Record<string, string>;
  on?: Partial<Record<keyof HTMLElementEventMap, (e: Event) => void>>;
  dataset?: Record<string, string>;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: ElProps | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (props) {
    if (props.class) e.className = props.class;
    if (props.text !== undefined) e.textContent = props.text;
    if (props.style) {
      for (const [k, v] of Object.entries(props.style)) {
        if (k.startsWith('--')) e.style.setProperty(k, String(v));
        else (e.style as unknown as Record<string, string>)[k] = String(v);
      }
    }
    if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) e.setAttribute(k, v);
    if (props.dataset) for (const [k, v] of Object.entries(props.dataset)) e.dataset[k] = v;
    if (props.on) for (const [k, fn] of Object.entries(props.on)) if (fn) e.addEventListener(k, fn as EventListener);
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    e.append(typeof c === 'number' ? String(c) : c);
  }
  return e;
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}
