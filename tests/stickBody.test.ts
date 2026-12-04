import { describe, expect, it } from 'vitest';
import type { Solid } from '../src/game/mission/geometry';
import { StickBody, type StickWorld } from '../src/scenes/mission/stickBody';

const flat: StickWorld = { solids: [], ground: () => 0 };
const len = (s: StickBody) => Math.hypot(s.pos[3] - s.pos[0], s.pos[4] - s.pos[1], s.pos[5] - s.pos[2]);

describe('rigid rod', () => {
  it('bounces, skids, then lies flat and sleeps, keeping its length', () => {
    const s = new StickBody(0.5, 0.02, flat);
    s.launch(0, 1.2, 0, 1, 0.3, 0, 3, -1, 0, 9);
    let bounced = false;
    let wasFalling = false;
    let lastY = 1.2;
    for (let t = 0; t < 5; t += 1 / 60) {
      s.update(1 / 60);
      const y = (s.pos[1] + s.pos[4]) / 2;
      if (wasFalling && y > lastY + 1e-4 && lastY < 0.3) bounced = true;
      wasFalling = y < lastY;
      lastY = y;
      expect(Math.abs(len(s) - 0.5)).toBeLessThan(0.01);
      expect(Math.min(s.pos[1], s.pos[4])).toBeGreaterThan(0.0199);
    }
    expect(bounced).toBe(true);
    expect(s.asleep).toBe(true);
    expect(s.pos[1]).toBeCloseTo(0.02, 2);
    expect(s.pos[4]).toBeCloseTo(0.02, 2);
    // It travelled forward and skidded to a stop within a few metres.
    const x = (s.pos[0] + s.pos[3]) / 2;
    expect(x).toBeGreaterThan(0.5);
    expect(x).toBeLessThan(4);
  });

  it('bounces back off a wall instead of passing through it', () => {
    const wall: Solid = { minX: 1, maxX: 1.3, minZ: -2, maxZ: 2, height: 2.5 };
    const s = new StickBody(0.13, 0.02, { solids: [wall], ground: () => 0 });
    s.launch(0, 1, 0, 1, 0, 0, 6, 0, 0, 14);
    for (let t = 0; t < 5; t += 1 / 60) {
      s.update(1 / 60);
      expect(s.pos[0]).toBeLessThan(1);
      expect(s.pos[3]).toBeLessThan(1);
    }
    expect(s.asleep).toBe(true);
  });

  it('lands on top of a crate', () => {
    const crate: Solid = { minX: -1, maxX: 1, minZ: -1, maxZ: 1, height: 0.8 };
    const s = new StickBody(0.13, 0.02, { solids: [crate], ground: () => 0 });
    s.launch(0, 2, 0, 1, 0, 0, 0.3, 0, 0, 4);
    for (let t = 0; t < 4; t += 1 / 60) s.update(1 / 60);
    expect((s.pos[1] + s.pos[4]) / 2).toBeCloseTo(0.82, 2);
  });

  it('is deterministic and nearly frame-rate independent', () => {
    const play = (fps: number) => {
      const s = new StickBody(0.5, 0.025, flat);
      s.launch(0, 1, 0, 0.3, 1, 0.2, 1.5, 1, -0.5, 6);
      for (let t = 0; t < 4; t += 1 / fps) s.update(1 / fps);
      return Array.from(s.pos);
    };
    expect(play(60)).toEqual(play(60));
    const a = play(30);
    const b = play(144);
    for (let i = 0; i < 6; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(0.1);
  });
});
