# Rendering Pipeline

How TACTICAL BLADES renders the inspection scene (three.js 0.187, WebGL 2).
Realism comes from assets, lighting and materials, not from heavy
screen-space post-processing.

## 1. Frame flow

```
GameLoop (render on demand) → Engine.tick → InspectionScene.update
  ├─ if static state is dirty: shadowMap.needsUpdate + ContactShadows.update (bake)
  ├─ InspectionCameraController.update (damping / tween / turntable)
  └─ Renderer.render(scene, camera)   — ACES filmic, sRGB output
```

* The loop sleeps when nothing moves. Interaction, tweens, turntable and
  explicit `engine.invalidate()` wake it.
* `renderer.shadowMap.autoUpdate = false`: the shadow map and the contact
  shadow are re-rendered **only** when the object, its pose, the presentation
  mode or the lights change (`InspectionScene.markStaticDirty()`). Orbiting
  the camera costs one scene render per frame and nothing else.

## 2. Lighting architecture

`rendering/LightingPresets.ts` defines four presets. Each one drives the real
renderer:

| Preset | Exposure | Reflection studio | Direct lights | Backdrop |
| --- | --- | --- | --- | --- |
| Industrial Studio | 1.00 | dark room, warm top softbox, cool/warm strips | warm key, cool fill, neutral rim | graphite |
| Technical Inspection | 1.05 | bright grey room, many large panels | soft key + strong fill, low rim | mid grey |
| Cinematic Dark | 0.95 | near-black room, narrow strips | narrow key, almost no fill, strong cool rim | near black |
| Photography Studio | 1.00 | light room, large soft panels | balanced key/fill/rim | light grey sweep |

Components:

* **InspectionLighting** (`rendering/Lighting.ts`): key (casts shadows),
  fill, rim directional lights and a hemisphere ambient. Directions are
  azimuth/elevation relative to the object and the shadow frustum is fitted
  to the object's bounding sphere.
* **EnvironmentManager** (`rendering/EnvironmentManager.ts`): the
  *reflection* environment (`scene.environment`).
  * Procedural studio per preset: a dark room with emissive panels, rendered
    once to a PMREM cube (`PMREMGenerator.fromScene`, size per quality).
  * Optional HDRI per preset (`hdriPath`) via `HDRLoader`. If it is missing or
    broken the procedural studio is used and a warning is shown.
  * Player-supplied `.hdr` (Lighting tab → “Load .hdr from device”), session only.
  * LRU cache of 3 PMREM targets; rebuilt after WebGL context loss.
  * `scene.environmentIntensity` and `scene.environmentRotation` are exposed
    as “Reflection intensity” and “Environment rotation”.
* **StudioStage** (`rendering/StudioStage.ts`): the *visible* backdrop is a
  separate subtle radial-gradient texture (or, in photo mode, solid colours or
  the blurred environment). Reflection source and visible background are
  therefore independent.

No HDRI files ship with the game: none with a verified licence was added in
Phase 02. The procedural studio is the default and needs no downloads.

## 3. Presentation modes & shadows

| Mode | Geometry | Object placement | Camera limit |
| --- | --- | --- | --- |
| Bench | brushed steel workbench, rubber mat, scale ticks, distant floor | rests on the mat, thinnest axis vertical | above the horizon (0.49π) |
| Floating | shadow-catcher plane only | hovers at eye level, profile to camera | can look slightly from below (0.72π) |

Shadow strategy:

1. **Contact shadows** (`rendering/ContactShadows.ts`, all presets): a
   depth render from below the object (layer 1 only), blurred twice, shown on a
   transparent plane. Resolution 256/512/1024 by quality. Baked on change.
2. **Directional shadow map** (MEDIUM/HIGH): PCF, 1024/2048 px, frustum
   fitted to the object, received by the bench or the `ShadowMaterial` catcher.

## 4. Colour management

* `renderer.outputColorSpace = SRGBColorSpace`, `ACESFilmicToneMapping`.
* glTF colour textures are sRGB (set by GLTFLoader); data maps (normal,
  roughness/metalness, AO) stay linear.
* Procedural colour maps are created with `SRGBColorSpace`, data maps with
  `NoColorSpace`.
* Exposure = preset exposure × 2^EV (photo mode / Lighting tab, ±1.5 EV).

## 5. PBR materials

* `materials/MaterialManager.ts` clones every material of the displayed model
  (textures shared). Edits, presets, variants and wear touch only the clones;
  *Restore* re-clones the original; leaving the model puts originals back and
  disposes the clones. Cached glTFs are never modified.
* Presets needing clearcoat promote the clone to `MeshPhysicalMaterial`.
* 11 visual presets (`materials/MaterialPresets.ts`): satin, brushed and
  polished steel, dark metallic coating, matte black coating, stonewashed,
  carbon fibre look, textured polymer, rubberized, natural wood, textile.
  Procedural detail (normal/roughness/colour) is generated in JS
  (`materials/proceduralTextures.ts`), tileable, cached and shared
  (`TextureLibrary`).
* By default imported maps are kept; procedural detail is only added where a
  map is missing (avoids double detail and keeps the artist's intent).

## 6. Surface condition (visual only)

`materials/SurfaceCondition.ts` injects a small shader layer
(`onBeforeCompile`) into the material clones: a 256² RGBA mask (scratches,
scuffs, dust, discoloration) sampled tri-planarly in world space, so it works
with any UV layout (including Meshy atlases). Six states from Factory New to
Collector. All parameters are uniforms shared by every material, so switching
condition never recompiles shaders. Edge wear is approximated (no curvature
map) and documented as such.

## 7. Quality presets

| | LOW | MEDIUM | HIGH |
| --- | --- | --- | --- |
| Pixel ratio cap × scale | 1 × 0.85 | 1.5 × 1 | 2 × 1 |
| MSAA (reload to change) | off | on | on |
| Directional shadow map | off | 1024, PCF r4 | 2048, PCF r6 |
| Contact shadow | 256 | 512 | 1024 |
| Reflection PMREM | 128 | 256 | 512 |
| Procedural textures | 256 | 512 | 512 |
| Anisotropy | 1 | 4 | 8 |
| Rim light | ×0.85 | ×1 | ×1.15 |

* Touch devices and ≤4 GB / ≤4 cores start on LOW.
* **Adaptive quality** (default on): during interaction, if the median frame
  interval stays above ~55 ms the preset steps down one level (never up).
* No post-processing passes are used.

## 8. Photography mode

Hides all UI, offers lighting presets, backdrops and ±1.5 EV exposure.
Capture renders one frame and reads the canvas in the same task
(`systems/PhotoCapture.ts`), at the canvas' resolution — no extra render
targets. Delivery: Web Share (phones, when files can be shared) or a PNG
download.

## 9. Known limitations

* Render-on-demand FPS figures only mean something during interaction.
* No screen-space AO, SSR or bloom by design; very glossy assets rely on the
  studio environment for reflections.
* Wear has no true edge/curvature detection; it is a tri-planar mask.
* Antialiasing changes require a reload (WebGL context attribute).
* Headless/software rendering (CI) is far slower than real GPUs; real-device
  performance must be measured on phones.
