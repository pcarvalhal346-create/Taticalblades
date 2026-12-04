import { describe, expect, it } from 'vitest';
import { MeshStandardMaterial } from 'three';
import { applyWaterline, applyWaterShading, WATER_WAVES, waveSlope, waveSpeed } from '../src/scenes/mission/waterShading';

describe('harbour water', () => {
  it('keeps the swell calm: slopes stay small everywhere', () => {
    const out = { x: 0, y: 0 };
    let max = 0;
    for (let x = -40; x <= 40; x += 0.37) for (let z = 18; z <= 30; z += 0.41) max = Math.max(max, Math.hypot(waveSlope(x, z, 3.3, out).x, out.y));
    const bound = WATER_WAVES.reduce((s, [, , k, a]) => s + a * k, 0);
    expect(max).toBeGreaterThan(0.02);
    expect(max).toBeLessThanOrEqual(bound + 1e-9);
    expect(bound).toBeLessThan(0.2);
  });

  it('moves waves at deep-water speed: short waves are slower than long ones', () => {
    for (const [dx, dz] of WATER_WAVES) expect(Math.hypot(dx, dz)).toBeCloseTo(1, 1);
    expect(waveSpeed(1)).toBeCloseTo(Math.sqrt(9.81), 9);
    // Phase speed ω / k falls with k.
    const [a, b] = [WATER_WAVES[0][2], WATER_WAVES[3][2]];
    expect(waveSpeed(a) / a).toBeGreaterThan(waveSpeed(b) / b);
  });

  it('patches the materials with their own shader programs', () => {
    const water = new MeshStandardMaterial();
    const shading = applyWaterShading(water, { lamps: [{ x: 1, y: 5, z: 2 }], lampColor: '#ffb36b', lampIntensity: 7 });
    shading.setTime(2);
    const u = water.userData.waterUniforms as { uTbTime: { value: number }; uLampCount: { value: number } };
    expect(u.uTbTime.value).toBe(2);
    expect(u.uLampCount.value).toBe(1);
    const kerb = new MeshStandardMaterial();
    applyWaterline(kerb, -0.35);
    expect(water.customProgramCacheKey()).not.toBe(kerb.customProgramCacheKey());
    // The shader sources patch cleanly into three's chunks.
    const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: ['common', 'normal_fragment_maps', 'roughnessmap_fragment', 'lights_fragment_begin', 'lights_fragment_maps', 'map_fragment'].map((c) => `#include <${c}>`).join('\n') };
    water.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain('tbSwell');
    expect(shader.fragmentShader).toContain('V_GGX_SmithCorrelated');
  });
});
