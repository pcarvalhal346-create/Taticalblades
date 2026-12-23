type Child = Node | string | null | false;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c) e.append(c);
  return e;
}
export function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = el('button', cls, el('span', '', label));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
export const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
export const fmtTime = (t: number): string => {
  if (!Number.isFinite(t)) return '–:––.––';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};
export const fmtNum = (n: number): string => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');

/** Letras do logótipo desenhadas à mão numa grelha 10×14: cortes diagonais e contraformas estreitas. */
const GLYPH: Record<string, string> = {
  R: 'M0 0H8L10 2V7L8.4 8.4L10 14H6.6L5.3 9H3.2V14H0ZM3.2 3V6.2H6.4L6.8 5.8V3.4L6.4 3Z',
  O: 'M2 0H8L10 2V12L8 14H2L0 12V2ZM3.2 3.4V10.6L3.6 11H6.4L6.8 10.6V3.4L6.4 3H3.6Z',
  A: 'M2 0H8L10 2V14H6.8V10H3.2V14H0V2ZM3.2 3.4V7H6.8V3.4L6.4 3H3.6Z',
  D: 'M0 0H7.4L10 2.6V11.4L7.4 14H0ZM3.2 3V11H6L6.8 10.2V3.8L6 3Z',
  F: 'M0 0H10L8.8 3H3.2V5.8H8.2L7 8.8H3.2V14H0Z',
  U: 'M0 0H3.2V10.6L3.6 11H6.4L6.8 10.6V0H10V12L8 14H2L0 12Z',
  Y: 'M0 0H3.4L5 4.6L6.6 0H10L6.6 8.4V14H3.4V8.4Z',
};
export function logo(): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-1 -1 66 32'); svg.setAttribute('class', 'logo'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Road Fury');
  const word = (w: string, x0: number, y: number, cls: string): void => [...w].forEach((ch, i) => {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', GLYPH[ch]!); p.setAttribute('fill-rule', 'evenodd'); p.setAttribute('class', cls);
    p.setAttribute('transform', `translate(${x0 + i * 11.2} ${y}) skewX(-12)`);
    svg.append(p);
  });
  word('ROAD', 3, 0, 'lg-a'); word('FURY', 17, 15.2, 'lg-b');
  // Faixa central tracejada: a estrada entre as duas palavras.
  for (let i = 0; i < 3; i++) {
    const r = document.createElementNS(NS, 'path');
    r.setAttribute('d', 'M0 0H3.4L3 1.6H-.4Z'); r.setAttribute('class', 'lg-c'); r.setAttribute('transform', `translate(${1 + i * 4.6} 21.4)`);
    svg.append(r);
  }
  return svg;
}
