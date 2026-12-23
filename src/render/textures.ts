import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import { createRng } from '../core/math';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}
function finish(c: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function grain(g: CanvasRenderingContext2D, w: number, h: number, amount: number, seed: number): void {
  const img = g.getImageData(0, 0, w, h);
  const rng = createRng(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rng() - 0.5) * amount;
    img.data[i]! += n; img.data[i + 1]! += n; img.data[i + 2]! += n;
  }
  g.putImageData(img, 0, 0);
}

/** Asfalto com marcações. u = largura útil da estrada, v = 16 m. */
export function asphaltTexture(halfWidth: number): CanvasTexture {
  const W = 512, H = 512;
  const [c, g] = canvas(W, H);
  const px = (d: number): number => ((d + halfWidth) / (2 * halfWidth)) * W;
  g.fillStyle = '#4a4c55'; g.fillRect(0, 0, W, H);
  const rng = createRng(3);
  for (let i = 0; i < 70; i++) {
    g.fillStyle = `rgba(${rng() > 0.5 ? '90,92,102' : '40,41,48'},0.10)`;
    g.beginPath(); g.ellipse(rng() * W, rng() * H, 12 + rng() * 40, 30 + rng() * 80, 0, 0, 7); g.fill();
  }
  // Trilhos de rodagem mais escuros.
  for (const lane of [-6.3, -2.1, 2.1, 6.3]) for (const k of [-0.85, 0.85]) {
    const x = px(lane + k);
    const gr = g.createLinearGradient(x - 14, 0, x + 14, 0);
    gr.addColorStop(0, 'rgba(24,24,30,0)'); gr.addColorStop(0.5, 'rgba(24,24,30,0.22)'); gr.addColorStop(1, 'rgba(24,24,30,0)');
    g.fillStyle = gr; g.fillRect(x - 14, 0, 28, H);
  }
  grain(g, W, H, 26, 5);
  g.fillStyle = '#f3efe2';
  const line = (d: number, w: number): void => g.fillRect(px(d) - w / 2, 0, w, H);
  line(-halfWidth + 0.35, 6); line(halfWidth - 0.35, 6);
  for (const d of [-4.2, 4.2]) for (let k = 0; k < 2; k++) g.fillRect(px(d) - 2.5, k * 256 + 40, 5, 130);
  g.fillStyle = '#ffc02e';
  line(-0.16, 4); line(0.16, 4);
  return finish(c);
}

/** Calçada portuguesa a preto e branco com o padrão de ondas. */
export function cobbleTexture(): CanvasTexture {
  const S = 512;
  const [c, g] = canvas(S, S);
  const rng = createRng(11);
  const n = 40, q = S / n;
  g.fillStyle = '#8e8574'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const u = i / n, v = j / n;
    const wave = Math.sin(v * Math.PI * 4) * 0.09;
    const dark = Math.abs(((u + wave) * 3) % 1 - 0.5) < 0.17;
    const k = rng() * 22 - 11;
    const [r, gg, b] = dark ? [62, 64, 72] : [226, 217, 198];
    g.fillStyle = `rgb(${r + k},${gg + k},${b + k})`;
    g.fillRect(i * q + 1, j * q + 1, q - 2, q - 2);
  }
  return finish(c);
}

export function dirtTexture(): CanvasTexture {
  const S = 256;
  const [c, g] = canvas(S, S);
  g.fillStyle = '#b98a56'; g.fillRect(0, 0, S, S);
  const rng = createRng(21);
  for (const x of [0.3, 0.7]) {
    g.fillStyle = 'rgba(110,72,40,0.35)'; g.fillRect(x * S - 18, 0, 36, S);
  }
  for (let i = 0; i < 260; i++) {
    g.fillStyle = rng() > 0.5 ? 'rgba(235,200,150,0.5)' : 'rgba(90,60,38,0.4)';
    const s = 1 + rng() * 4;
    g.fillRect(rng() * S, rng() * S, s, s);
  }
  grain(g, S, S, 28, 8);
  return finish(c);
}

/** Painel de azulejos original: quartos de círculo e losangos em azul-cobalto. */
export function tileTexture(): CanvasTexture {
  const S = 256;
  const [c, g] = canvas(S, S);
  const q = S / 2;
  g.fillStyle = '#f6f4ec'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const x = i * q, y = j * q;
    g.save(); g.beginPath(); g.rect(x, y, q, q); g.clip();
    g.strokeStyle = '#1e4fae'; g.lineWidth = 12;
    const cx = x + (i ? 0 : q), cy = y + (j ? 0 : q);
    g.beginPath(); g.arc(cx, cy, q * 0.72, 0, 7); g.stroke();
    g.lineWidth = 5; g.beginPath(); g.arc(cx, cy, q * 0.5, 0, 7); g.stroke();
    g.fillStyle = '#ffc02e'; g.beginPath(); g.arc(cx, cy, q * 0.22, 0, 7); g.fill();
    const ox = x + (i ? q : 0), oy = y + (j ? q : 0);
    g.fillStyle = '#1e4fae'; g.beginPath(); g.moveTo(ox - 30, oy); g.lineTo(ox, oy - 30); g.lineTo(ox + 30, oy); g.lineTo(ox, oy + 30); g.fill();
    g.restore();
    g.strokeStyle = '#c9c7bd'; g.lineWidth = 2; g.strokeRect(x, y, q, q);
  }
  return finish(c);
}

/** Cartazes de marcas fictícias. */
export function billboardTexture(): CanvasTexture {
  const [c, g] = canvas(1024, 512);
  const ads: [string, string, string, string][] = [
    ['#f0432a', '#f7f1e3', 'ROAD FURY', 'ATLANTIC HIGHWAY'],
    ['#1f4fae', '#ffc21a', 'ONDA BRAVA', 'pneus que não largam'],
    ['#ffc21a', '#20252f', 'GALGA', 'óleo de motor'],
    ['#0f7f8c', '#f7f1e3', 'SAL & VENTO', 'rádio 98.8'],
  ];
  ads.forEach(([bg, fg, a, b], i) => {
    const x = (i % 2) * 512, y = Math.floor(i / 2) * 256;
    g.fillStyle = bg; g.fillRect(x, y, 512, 256);
    g.save(); g.beginPath(); g.rect(x, y, 512, 256); g.clip();
    g.globalAlpha = 0.16; g.fillStyle = fg;
    for (let k = 0; k < 5; k++) { g.beginPath(); g.moveTo(x + k * 130 - 60, y + 256); g.lineTo(x + k * 130, y); g.lineTo(x + k * 130 + 50, y); g.lineTo(x + k * 130 - 10, y + 256); g.fill(); }
    g.restore();
    g.fillStyle = fg; g.textAlign = 'center';
    g.font = 'italic 900 74px "Arial Narrow", "Roboto Condensed", Arial, sans-serif'; g.fillText(a, x + 256, y + 138, 470);
    g.font = '700 30px Arial, sans-serif'; g.fillText(b, x + 256, y + 192, 450);
  });
  return finish(c);
}
