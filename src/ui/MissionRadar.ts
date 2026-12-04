import type { Rect, Solid } from '../game/mission/geometry';
import type { AlertPhase, NpcState } from '../game/mission/Npc';
import { el } from './dom';
import { blipTone, pinned, project, radarRange, radarSolidKind, rectCorners, rectNear, screenHeading, type BlipTone, type Point, type RadarFrame } from './radarModel';

/** What the radar reads (the mission simulation satisfies it). */
export interface RadarSource {
  readonly player: { readonly x: number; readonly z: number; readonly yaw: number };
  readonly npcs: ReadonlyArray<{
    readonly x: number;
    readonly z: number;
    readonly yaw: number;
    readonly state: NpcState;
    readonly role: 'guard' | 'target';
    readonly hidden: boolean;
    readonly isDown: boolean;
    readonly perception: { readonly fovHalf: number; readonly viewDistance: number };
  }>;
  readonly solids: ReadonlyArray<Solid & { readonly kind?: string }>;
  readonly level: { readonly extraction: Rect; readonly exits?: ReadonlyArray<Rect> };
  readonly targetDown: boolean;
  readonly phase: AlertPhase;
}

/** Redraws per second: guards walk ~1.3 m/s, so this is smooth at radar scale. */
const RATE = 15;

/** Tone colours (main.css tokens: --text, --amber, --danger, --ok). */
const TONE: Record<BlipTone, string> = { calm: '#e8e6e1', wary: '#d4983c', alert: '#d0644f' };
const OK = '#8fae7b';

/**
 * Mission radar: a small heading-up plan of the ground around the player
 * (walls, water, guards with their view cones, the target and the exits),
 * drawn on a 2D canvas in a corner of the HUD. It redraws at most 15 times a
 * second and only while visible. It reads the simulation and decides nothing.
 */
export class MissionRadar {
  readonly element: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly frame: RadarFrame = { cx: 0, cz: 0, yaw: 0, range: 24, radius: 60 };
  private readonly corners = new Float32Array(8);
  private readonly p: Point = { x: 0, y: 0 };
  private readonly pin: Point & { inside: boolean } = { x: 0, y: 0, inside: true };
  private last = -Infinity;
  private size = 0;
  private dpr = 1;
  private enabled = true;

  constructor() {
    this.canvas = el('canvas', { class: 'tb-radar__canvas', attrs: { 'aria-hidden': 'true' } });
    this.ctx = this.canvas.getContext('2d');
    this.element = el('div', { class: 'tb-radar', attrs: { role: 'img', 'aria-label': 'Radar: nearby guards, walls and exits' } }, [this.canvas]);
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    this.element.hidden = !on;
    this.last = -Infinity;
  }

  /** @param now ms (performance.now) */
  update(src: RadarSource, now: number, force = false): void {
    if (!this.enabled || !this.ctx) return;
    if (!force && now - this.last < 1000 / RATE) return;
    this.last = now;
    if (!this.resize()) return;
    this.draw(src);
  }

  private resize(): boolean {
    const css = this.canvas.clientWidth;
    if (css <= 0) return false;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    if (css !== this.size || dpr !== this.dpr) {
      this.size = css;
      this.dpr = dpr;
      this.canvas.width = Math.round(css * dpr);
      this.canvas.height = Math.round(css * dpr);
    }
    return true;
  }

  private draw(src: RadarSource): void {
    const ctx = this.ctx!;
    const half = this.size / 2;
    const f = this.frame;
    f.cx = src.player.x;
    f.cz = src.player.z;
    f.yaw = src.player.yaw;
    f.radius = half - 3;
    f.range = radarRange(f.radius);
    const k = f.radius / f.range;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.size, this.size);
    ctx.translate(half, half);
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, f.radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(14, 15, 17, 0.78)';
    ctx.fill();
    ctx.clip();

    // Range ring every 10 m and a faint cross.
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(232, 230, 225, 0.07)';
    ctx.beginPath();
    for (let r = 10; r < f.range; r += 10) {
      ctx.moveTo(r * k, 0);
      ctx.arc(0, 0, r * k, 0, Math.PI * 2);
    }
    ctx.moveTo(-f.radius, 0);
    ctx.lineTo(f.radius, 0);
    ctx.moveTo(0, -f.radius);
    ctx.lineTo(0, f.radius);
    ctx.stroke();

    // Ground: water first, then low obstacles, then walls.
    for (const pass of ['water', 'low', 'wall'] as const) {
      ctx.beginPath();
      for (const s of src.solids) {
        if (radarSolidKind(s) !== pass || !rectNear(f, s)) continue;
        const c = rectCorners(f, s, this.corners, this.p);
        ctx.moveTo(c[0], c[1]);
        ctx.lineTo(c[2], c[3]);
        ctx.lineTo(c[4], c[5]);
        ctx.lineTo(c[6], c[7]);
        ctx.closePath();
      }
      if (pass === 'water') {
        ctx.fillStyle = 'rgba(92, 118, 140, 0.22)';
        ctx.fill();
      } else if (pass === 'low') {
        ctx.strokeStyle = 'rgba(232, 230, 225, 0.26)';
        ctx.setLineDash([2, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = 'rgba(232, 230, 225, 0.15)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 230, 225, 0.34)';
        ctx.stroke();
      }
    }

    // Exits: the extraction zone and any extra exits (brighter once the target is down).
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = OK;
    ctx.globalAlpha = src.targetDown ? 1 : 0.55;
    const exits = src.level.exits ?? [];
    for (let i = -1; i < exits.length; i++) {
      const r = i < 0 ? src.level.extraction : exits[i];
      pinned(f, (r.minX + r.maxX) / 2, (r.minZ + r.maxZ) / 2, 6, this.pin);
      ctx.strokeRect(this.pin.x - 3.5, this.pin.y - 3.5, 7, 7);
    }
    ctx.globalAlpha = 1;

    // View cones, then the figures on top.
    for (const n of src.npcs) {
      if (n.hidden || n.isDown) continue;
      const tone = blipTone(n.state);
      const a = screenHeading(f, n.yaw);
      const p = this.p;
      if (!pinned(f, n.x, n.z, 0, this.pin).inside && Math.hypot(n.x - f.cx, n.z - f.cz) > f.range + n.perception.viewDistance) continue;
      project(f, n.x, n.z, p);
      const reach = n.perception.viewDistance * k;
      const cone = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, reach);
      cone.addColorStop(0, rgba(TONE[tone], tone === 'calm' ? 0.2 : 0.3));
      cone.addColorStop(1, rgba(TONE[tone], 0));
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.arc(p.x, p.y, reach, a - n.perception.fovHalf, a + n.perception.fovHalf);
      ctx.closePath();
      ctx.fill();
    }
    for (const n of src.npcs) {
      if (n.hidden) continue;
      const p = this.p;
      project(f, n.x, n.z, p);
      if (Math.hypot(p.x, p.y) > f.radius + 4) continue;
      if (n.isDown) {
        // A body on the ground: a small cross.
        ctx.strokeStyle = 'rgba(232, 230, 225, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(p.x - 2.5, p.y - 2.5);
        ctx.lineTo(p.x + 2.5, p.y + 2.5);
        ctx.moveTo(p.x + 2.5, p.y - 2.5);
        ctx.lineTo(p.x - 2.5, p.y + 2.5);
        ctx.stroke();
        continue;
      }
      const tone = blipTone(n.state);
      blip(ctx, p.x, p.y, screenHeading(f, n.yaw), TONE[tone]);
      if (n.role === 'target') diamond(ctx, p.x, p.y, 6.5, '#d4983c');
    }
    // The target off the radar: pinned to the rim in its direction.
    for (const n of src.npcs) {
      if (n.role !== 'target' || n.isDown || n.hidden) continue;
      if (pinned(f, n.x, n.z, 5, this.pin).inside) continue;
      diamond(ctx, this.pin.x, this.pin.y, 4, '#d4983c', true);
    }

    // The player: an amber chevron, always facing up.
    ctx.fillStyle = '#d4983c';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 4.5);
    ctx.lineTo(0, 2);
    ctx.lineTo(-4.5, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Rim, tinted by the alert phase, and a north tick.
    ctx.lineWidth = 1;
    ctx.strokeStyle = src.phase === 'alert' ? rgba(TONE.alert, 0.9) : src.phase === 'caution' ? rgba(TONE.wary, 0.8) : 'rgba(232, 230, 225, 0.22)';
    ctx.beginPath();
    ctx.arc(0, 0, f.radius, 0, Math.PI * 2);
    ctx.stroke();
    const north = screenHeading(f, 0);
    ctx.fillStyle = 'rgba(232, 230, 225, 0.7)';
    ctx.font = '600 8px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', Math.cos(north) * (f.radius - 7), Math.sin(north) * (f.radius - 7));
  }

  dispose(): void {
    this.element.remove();
  }
}

/** A figure: a small triangle pointing where it faces. */
function blip(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, color: string): void {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x + c * 5, y + s * 5);
  ctx.lineTo(x - c * 3 - s * 3.2, y - s * 3 + c * 3.2);
  ctx.lineTo(x - c * 3 + s * 3.2, y - s * 3 - c * 3.2);
  ctx.closePath();
  ctx.fill();
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, fill = false): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
