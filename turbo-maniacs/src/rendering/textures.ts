import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { createRng } from '../utils/math';
import type { ThemeVisual } from './themes';

// Hand-painted-looking procedural textures drawn on canvases at load time.
// No external image files are needed (and none have licensing questions).

const cache = new Map<string, CanvasTexture>();

function canvasTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): CanvasTexture {
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  draw(g, w, h);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = SRGBColorSpace;
  cache.set(key, t);
  return t;
}

function speckle(g: CanvasRenderingContext2D, w: number, h: number, colors: string[], count: number, min: number, max: number, seed: number, alpha = 0.5): void {
  const r = createRng(seed);
  for (let i = 0; i < count; i++) {
    g.globalAlpha = alpha * (0.4 + r() * 0.6);
    g.fillStyle = colors[Math.floor(r() * colors.length)]!;
    const s = min + r() * (max - min);
    g.beginPath();
    g.ellipse(r() * w, r() * h, s, s * (0.5 + r() * 0.8), r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

/** Road surface: u across the road (0..1), v along it (one tile = road width). */
export function roadTexture(theme: ThemeVisual): Texture {
  const { base, dark, line, style } = theme.road;
  return canvasTex(`road-${theme.id}`, 512, 512, (g, w, h) => {
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    const seed = style.length * 31;
    if (style === 'asphalt') {
      speckle(g, w, h, [dark, '#3a3950', '#151422'], 2200, 1, 3, seed, 0.7);
      // lane dashes + neon edge lines
      g.fillStyle = line;
      g.globalAlpha = 0.85;
      for (let y = 0; y < h; y += 128) g.fillRect(w / 2 - 5, y + 20, 10, 70);
      g.globalAlpha = 1;
      g.fillRect(18, 0, 7, h);
      g.fillRect(w - 25, 0, 7, h);
    } else if (style === 'sand') {
      speckle(g, w, h, [dark, '#f3dca8', '#b8945c'], 1600, 2, 7, seed, 0.45);
      // packed tyre ruts
      g.globalAlpha = 0.18;
      g.fillStyle = dark;
      g.fillRect(w * 0.28, 0, 40, h);
      g.fillRect(w * 0.64, 0, 40, h);
      g.globalAlpha = 1;
    } else if (style === 'dirt') {
      speckle(g, w, h, [dark, '#c49461', '#6e4a2a', '#9c7a4a'], 1800, 2, 9, seed, 0.5);
      g.globalAlpha = 0.22;
      g.fillStyle = '#5a3a1e';
      g.fillRect(w * 0.25, 0, 46, h);
      g.fillRect(w * 0.66, 0, 46, h);
      g.globalAlpha = 1;
    } else if (style === 'basalt') {
      speckle(g, w, h, [dark, '#4a4242', '#1c1818'], 1600, 3, 14, seed, 0.6);
      g.strokeStyle = '#ff6a1a';
      g.globalAlpha = 0.35;
      g.lineWidth = 2;
      const r = createRng(seed + 1);
      for (let i = 0; i < 14; i++) {
        g.beginPath();
        let x = r() * w;
        let y = r() * h;
        g.moveTo(x, y);
        for (let k = 0; k < 6; k++) {
          x += (r() - 0.5) * 60;
          y += (r() - 0.5) * 60;
          g.lineTo(x, y);
        }
        g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = line;
      for (let y = 0; y < h; y += 128) g.fillRect(w / 2 - 4, y + 30, 8, 60);
    } else if (style === 'candy') {
      // frosting swirls + sprinkles
      speckle(g, w, h, [dark, '#ffd0e4'], 400, 8, 26, seed, 0.35);
      const r = createRng(seed + 7);
      const sprinkle = ['#ffef5a', '#5ad1ff', '#7dff8a', '#ffffff', '#c58aff'];
      for (let i = 0; i < 260; i++) {
        g.save();
        g.translate(r() * w, r() * h);
        g.rotate(r() * Math.PI);
        g.fillStyle = sprinkle[Math.floor(r() * sprinkle.length)]!;
        g.fillRect(-6, -2, 12, 4);
        g.restore();
      }
    } else {
      // snow-packed ice
      speckle(g, w, h, [dark, '#ffffff', '#e2f1ff'], 1400, 2, 10, seed, 0.55);
      g.globalAlpha = 0.25;
      g.fillStyle = '#ffffff';
      g.fillRect(w * 0.27, 0, 44, h);
      g.fillRect(w * 0.64, 0, 44, h);
      g.globalAlpha = 1;
    }
  });
}

export function curbTexture(theme: ThemeVisual): Texture {
  const [a, b] = theme.curb;
  return canvasTex(`curb-${theme.id}`, 64, 256, (g, w, h) => {
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i % 2 ? b : a;
      g.fillRect(0, (i * h) / 4, w, h / 4);
    }
    g.globalAlpha = 0.15;
    g.fillStyle = '#000';
    g.fillRect(0, 0, 6, h);
    g.globalAlpha = 1;
  });
}

export function wallTexture(theme: ThemeVisual): Texture {
  const { style, a, b } = theme.wall;
  return canvasTex(`wall-${theme.id}`, 256, 128, (g, w, h) => {
    g.fillStyle = a;
    g.fillRect(0, 0, w, h);
    if (style === 'tires') {
      for (let i = 0; i < 4; i++) {
        const x = (i + 0.5) * (w / 4);
        g.fillStyle = '#1e1e22';
        g.beginPath();
        g.ellipse(x, h / 2, w / 8 - 2, h / 2 - 4, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = i % 2 ? b : '#ffffff';
        g.fillRect(x - w / 8 + 4, h * 0.42, w / 4 - 8, h * 0.16);
      }
    } else if (style === 'neon') {
      g.fillStyle = '#0c0c18';
      g.fillRect(0, 0, w, h);
      g.fillStyle = b;
      g.fillRect(0, h * 0.18, w, 8);
      g.fillRect(0, h * 0.78, w, 8);
      g.fillStyle = '#2be8ff';
      for (let x = 0; x < w; x += 64) g.fillRect(x, h * 0.3, 4, h * 0.4);
    } else if (style === 'logs') {
      for (let y = 0; y < h; y += h / 3) {
        g.fillStyle = y % 2 ? a : b;
        g.fillRect(0, y + 2, w, h / 3 - 4);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(0, y + h / 3 - 8, w, 6);
      }
      speckle(g, w, h, ['#4a2e14', '#c08a52'], 120, 2, 6, 3, 0.4);
    } else if (style === 'rock') {
      speckle(g, w, h, ['#3d3534', '#1a1514', '#524746'], 400, 6, 20, 9, 0.7);
      g.fillStyle = b;
      g.globalAlpha = 0.9;
      g.fillRect(0, h - 10, w, 6);
      g.globalAlpha = 1;
    } else if (style === 'candy') {
      for (let i = -4; i < 12; i++) {
        g.fillStyle = b;
        g.beginPath();
        g.moveTo(i * 32, 0);
        g.lineTo(i * 32 + 16, 0);
        g.lineTo(i * 32 + 16 + h, h);
        g.lineTo(i * 32 + h, h);
        g.fill();
      }
    } else {
      speckle(g, w, h, ['#ffffff', b, '#cfeaff'], 300, 4, 16, 5, 0.6);
    }
  });
}

export function planksTexture(): Texture {
  return canvasTex('planks', 256, 256, (g, w, h) => {
    const r = createRng(11);
    for (let y = 0; y < h; y += 32) {
      const shade = 100 + Math.floor(r() * 40);
      g.fillStyle = `rgb(${shade + 40}, ${shade}, ${shade - 50})`;
      g.fillRect(0, y, w, 30);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(0, y + 30, w, 2);
      g.fillStyle = 'rgba(60,40,20,0.5)';
      g.fillRect(20 + r() * 40, y + 12, 5, 5);
      g.fillRect(w - 60 + r() * 30, y + 12, 5, 5);
    }
    speckle(g, w, h, ['#5a3a1e', '#c89a62'], 200, 1, 5, 13, 0.3);
  });
}

export function rockTexture(tint: string): Texture {
  return canvasTex(`rock-${tint}`, 256, 256, (g, w, h) => {
    g.fillStyle = tint;
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, ['#000000', '#ffffff'], 500, 4, 22, 17, 0.12);
  });
}

/** Grey-scale detail for terrain (multiplied with vertex colours). */
export function terrainDetailTexture(): Texture {
  return canvasTex('terrain-detail', 256, 256, (g, w, h) => {
    g.fillStyle = '#d8d8d8';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, ['#ffffff', '#9a9a9a', '#bdbdbd'], 1400, 1, 6, 23, 0.5);
  });
}

export function boostPadTexture(): Texture {
  return canvasTex('boost', 128, 256, (g, w, h) => {
    g.fillStyle = '#ff8a00';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffe14a';
    for (let i = 0; i < 4; i++) {
      const y = i * 64 + 10;
      g.beginPath();
      g.moveTo(10, y + 40);
      g.lineTo(w / 2, y);
      g.lineTo(w - 10, y + 40);
      g.lineTo(w - 30, y + 48);
      g.lineTo(w / 2, y + 22);
      g.lineTo(30, y + 48);
      g.fill();
    }
  });
}

export function checkerTexture(): Texture {
  return canvasTex('checker', 128, 32, (g, w, h) => {
    const n = 16;
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < 4; y++) {
        g.fillStyle = (x + y) % 2 ? '#111111' : '#ffffff';
        g.fillRect((x * w) / n, (y * h) / 4, w / n, h / 4);
      }
    }
  });
}

/** Soft round particle sprite (linear data, white). */
export function particleTexture(): Texture {
  return canvasTex('particle', 64, 64, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.8)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }, false);
}

export function skidTexture(): Texture {
  return canvasTex('skid', 32, 64, (g, w, h) => {
    g.fillStyle = 'rgba(20,20,20,1)';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(70,70,70,1)';
    for (let y = 0; y < h; y += 8) g.fillRect(4, y, w - 8, 3);
  }, false);
}

export function liquidTexture(theme: ThemeVisual): Texture {
  return canvasTex(`liquid-${theme.id}`, 256, 256, (g, w, h) => {
    g.fillStyle = theme.liquid.color;
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, [theme.liquid.deep, '#ffffff'], 260, 6, 26, 29, 0.18);
  });
}
