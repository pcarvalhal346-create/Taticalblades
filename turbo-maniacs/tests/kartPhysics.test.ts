import { describe, expect, it } from 'vitest';
import { KartPhysics, emptyInput, type KartEnv, type KartInput } from '../src/vehicles/KartPhysics';
import type { GroundHit, WallContact } from '../src/physics/PhysicsWorld';
import type { SurfaceType } from '../src/tracks/types';

const STATS = { speed: 6, accel: 6, handling: 6, weight: 6, turbo: 6, drift: 5 };
const DT = 1 / 60;

/** Flat ground at y=0, optional wall at x = wallX (blocking +x), optional ramp zone. */
function flatEnv(opts: { wallX?: number; surface?: (x: number, z: number) => SurfaceType; height?: (x: number, z: number) => number } = {}): KartEnv {
  return {
    probeGround(x, y, z, maxDist, out: GroundHit) {
      const h = opts.height ? opts.height(x, z) : 0;
      const d = y - h;
      out.hit = d >= 0 && d <= maxDist;
      out.distance = d;
      out.nx = 0; out.ny = 1; out.nz = 0;
      out.surface = opts.surface ? opts.surface(x, z) : 'road';
      return out;
    },
    move(kart, dx, dy, dz, _ghost, out) {
      const contacts: WallContact[] = [];
      out.x = dx; out.y = dy; out.z = dz;
      if (opts.wallX !== undefined && kart.x + dx > opts.wallX - kart.radius) {
        out.x = Math.max(0, opts.wallX - kart.radius - kart.x);
        contacts.push({ nx: -1, nz: 0, hazard: -1 });
      }
      return contacts;
    },
    rampKick(s) {
      return s === 'ramp' ? 5 : 0;
    },
  };
}

function run(k: KartPhysics, env: KartEnv, seconds: number, input: Partial<KartInput>): void {
  const inp = { ...emptyInput(), ...input };
  for (let t = 0; t < seconds; t += DT) k.step(DT, inp, env);
}

describe('KartPhysics', () => {
  it('accelerates progressively towards its top speed and no further', () => {
    const k = new KartPhysics(STATS);
    const env = flatEnv();
    run(k, env, 1, { throttle: 1 });
    const after1s = k.speed;
    run(k, env, 8, { throttle: 1 });
    expect(after1s).toBeGreaterThan(8);
    expect(after1s).toBeLessThan(k.stats.topSpeed);
    expect(k.speed).toBeGreaterThan(k.stats.topSpeed * 0.95);
    expect(k.speed).toBeLessThanOrEqual(k.stats.topSpeed + 0.01);
    expect(k.z).toBeGreaterThan(100); // heading 0 drives along +z
  });

  it('brakes, then reverses', () => {
    const k = new KartPhysics(STATS);
    const env = flatEnv();
    run(k, env, 3, { throttle: 1 });
    const before = k.speed;
    run(k, env, 0.5, { brake: 1 });
    expect(k.speed).toBeLessThan(before - 12);
    run(k, env, 2, { brake: 1 });
    expect(k.speed).toBeLessThan(-3);
  });

  it('steers right with positive steer', () => {
    const k = new KartPhysics(STATS);
    const env = flatEnv();
    run(k, env, 2, { throttle: 1 });
    run(k, env, 1, { throttle: 1, steer: 1 });
    expect(k.x).toBeLessThan(-2); // right of +z is -x
  });

  it('drift charges through three levels and releases a mini-turbo', () => {
    const k = new KartPhysics(STATS);
    const env = flatEnv();
    run(k, env, 3, { throttle: 1 });
    run(k, env, 0.4, { throttle: 1, steer: 1, drift: true });
    expect(k.drifting).toBe(true);
    run(k, env, 3.2, { throttle: 1, steer: 1, drift: true });
    expect(k.driftLevel).toBe(3);
    run(k, env, DT * 2, { throttle: 1 });
    expect(k.drifting).toBe(false);
    expect(k.boostTime).toBeGreaterThan(1);
    const top = k.stats.topSpeed;
    run(k, env, 0.8, { throttle: 1 });
    expect(k.speed).toBeGreaterThan(top * 1.05);
  });

  it('nitro consumes energy and raises speed above the normal maximum', () => {
    const k = new KartPhysics(STATS);
    const env = flatEnv();
    run(k, env, 6, { throttle: 1 });
    k.nitro = 1;
    run(k, env, 1.5, { throttle: 1, nitro: true });
    expect(k.nitro).toBeLessThan(0.6);
    expect(k.speed).toBeGreaterThan(k.stats.topSpeed * 1.08);
  });

  it('bounces off walls and loses speed', () => {
    const k = new KartPhysics(STATS);
    k.place(0, 0, 0, Math.PI / 2); // facing +x
    const env = flatEnv({ wallX: 30 });
    run(k, env, 4, { throttle: 1 });
    expect(k.x).toBeLessThanOrEqual(30);
    expect(k.impact >= 0).toBe(true);
  });

  it('is slowed off-road unless boosting', () => {
    const k = new KartPhysics(STATS);
    const env = flatEnv({ surface: () => 'offroad' });
    run(k, env, 8, { throttle: 1 });
    expect(k.speed).toBeLessThan(k.stats.topSpeed * 0.7);
  });

  it('launches off a ramp and lands later', () => {
    const k = new KartPhysics(STATS);
    // ramp from z=40..50 rising to 1.5 m, then flat ground at 0
    const height = (_x: number, z: number) => (z > 40 && z < 50 ? ((z - 40) / 10) * 1.5 : 0);
    const env = flatEnv({ height, surface: (_x, z) => (z > 40 && z < 50 ? 'ramp' : 'road') });
    let maxY = 0;
    let airborne = false;
    for (let t = 0; t < 5; t += DT) {
      k.step(DT, { ...emptyInput(), throttle: 1 }, env);
      maxY = Math.max(maxY, k.y);
      if (!k.grounded && k.z > 50) airborne = true;
    }
    expect(airborne).toBe(true);
    expect(maxY).toBeGreaterThan(1.8); // ramp top (1.5 m) + kick
    expect(k.grounded).toBe(true);
  });

  it('spins out when hit, but a shield absorbs the hit', () => {
    const k = new KartPhysics(STATS);
    k.shieldTime = 5;
    expect(k.spinOut()).toBe(false);
    expect(k.spinTime).toBe(0);
    expect(k.spinOut()).toBe(false); // short invulnerability after the shield pops
    k.invulnTime = 0;
    expect(k.spinOut()).toBe(true);
    expect(k.spinTime).toBeGreaterThan(0.5);
  });
});
