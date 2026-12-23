import { MeshStandardMaterial, type Side } from 'three';

/**
 * Material único partilhado por quase todo o jogo. Cada vértice traz a sua cor e o atributo
 * `aSurf` = (rugosidade, metal, emissão, máscara de pintura por instância), por isso uma mota inteira
 * com borracha, metal, tinta e LEDs cabe numa só draw call.
 */
export function createSurfaceMaterial(opts: { side?: Side; envMapIntensity?: number } = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, ...opts });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSurf;\nvarying vec3 vSurf;')
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(color.rgb, 1.0);
        vSurf = aSurf.xyz;
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix(vec3(1.0), instanceColor.rgb, aSurf.w);
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurf;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * vSurf.z;');
  };
  m.customProgramCacheKey = () => 'road-fury-surface';
  return m;
}
