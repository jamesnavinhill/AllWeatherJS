# Rendering the sky

The controller draws an opaque background at the far depth, with depth writes disabled. Geometry and particles still render in the host scene. The sky has no world mesh to pick, no imported environment map and no built-in controls. The application owns the camera, frame loop, scene lights, exposure, fog on materials and final output.

## Inputs and ownership

```js
import { createWeather, createWeatherSky, prepareSky } from 'allweatherjs'

const weather = createWeather({ seed: 94 })
const fields = await prepareSky()
const sky = await createWeatherSky({
  renderer, camera, scene, fields, quality: 'medium'
})
```

Use a Three.js scene and a perspective camera in metres with +Y up. A WebGL renderer needs WebGL 2 and `EXT_color_buffer_float`. A WebGPU renderer needs a real WebGPU backend. See the [native renderer guide](webgpu.md) for node materials, camera changes and depth configuration.

`prepareSky()` is optional. Calling it before the scene is ready lets the application overlap sky preparation with asset work. It returns a promise for the daylight and density byte arrays. A module worker does the baking where available. If worker creation fails the package retries on the main thread. `prepareSky({worker:false})` bakes on the calling thread, including under Node. This can take a noticeable fraction of a second. Treat the results as immutable and keep the original buffers attached when sharing them. Each sky owns its textures.

An ESM-aware bundler needs to resolve worker and audio URLs relative to their source files. When developing against an installed package in Vite, add `optimizeDeps: { exclude: ['allweatherjs'] }` if dependency prebundling changes those relative URLs. For a strict content security policy, permit same-origin module workers or supply the fields yourself. See [sound](sound.md) for the audio worklet.

## Frame order

1. Move the camera and update its projection when the viewport changes.
2. Call `weather.update(dt, camera.getWorldPosition(eye))` once. Pass seconds and a reusable vector. Update application lights and surface responses from this state.
3. Call `sky.update(state)`. Pass an optional second argument such as `'high'` for a per-update quality override. The sky updates the cloud shadow map, traces the volume and resolves its history before returning.
4. Update [precipitation](precipitation.md) and [sound](sound.md) as needed. Render the scene once through the application's normal renderer or composer.

Pass a new perspective camera with `sky.setCamera(next)` before its first update. Use `sky.invalidateHistory()` for an edit that should discard earlier samples. Simultaneous independent views need separate sky controllers and a way to isolate their background meshes. A single background is not a stereo or cubic capture. To remove it, call `sky.dispose()`. This releases its passes, textures and render targets. Dispose the renderer separately.

When replacing a scene that used the shared reflection and shadow maps,
`sky.invalidateHistory({ releaseTargets: true })` also disposes the resolved
sky and cloud shadow target allocations. Keep the existing uniform references
and call `sky.update` before using them again. For a clock edit or a camera
cut, `sky.invalidateHistory()` retains the allocations.

### Local mist

The root export `localAirGLSL` supplies fragment helpers for a short segment
between eye and surface. `awMistDepth(distanceMetres, heightChange, density, falloff)`
integrates extinction from the eye. Height change is signed in metres. Density
and height falloff are in inverse metres. Zero falloff gives homogeneous fog.

`awAirColour(surface, ambient, beam, mu, depth, visibility)` combines linear
colours with that optical depth. Supply the cosine between the view ray and
light direction as `mu`, and the lit fraction of optical depth in the range
0–1 as `visibility`. The host supplies occlusion, world-space positions and
depth reconstruction for its own projection. The shader string binds no textures.

## Resolution and cost

| Quality | Maximum trace height | Primary steps while moving | Light samples per occupied step | Shadow width |
| --- | ---: | ---: | ---: | ---: |
| low | 216 | 24 | 3 | 144 |
| medium | 432 | 48 | 5 | 256 |
| high | 768 | 76 | 6 | 384 |

The width follows the actual projection. Ultra-wide views reduce the height to limit total work. A fresh view traces the full target at 1.5 times the nominal steps. Coherent motion uses a smaller, offset tracing viewport and reprojects the previous radiance using cloud distance, wind and camera motion. Repeating an unchanged state and camera reuses the result. Inspect `sky.stats()` for target dimensions, samples, shadow writes and history counters. The caps are independent of canvas pixel ratio.

Three half-float RGBA images hold the current trace and two alternating resolved frames. At 1365 × 768 these colour targets alone occupy about 24 MiB. Additional memory includes the density volume, field map, daylight table, shadow atlas, shader programs and renderer overhead. Test the most expensive weather and the first frame after a cut on the actual device.

## Lighting geometry

The sky follows the solar vector in the state. Update the host directional light in the same frame and use linear-sRGB colours. A material that only samples `scene.environment` cannot see a screen background. For an opaque WebGL shader, supply the shadow uniforms by reference and include the GLSL functions once.

```js
import { shadowLookup, airShafts, airProfile, aerialPerspective } from 'allweatherjs'
import { Vector4 } from 'three'

const weatherUniforms = {
  ...sky.shadowUniforms,
  layers: { value: new Vector4() }
}
const weatherGLSL = [shadowLookup, airShafts, aerialPerspective].join('\n')

// Before rendering each frame
airProfile(weather.state, 0, weatherUniforms.layers.value)
```

```glsl
// Declare uniform vec4 layers in the material. Pass world positions.
vec3 ray = normalize(worldPosition - cameraPosition);
float d = distance(worldPosition, cameraPosition);
float forward = max(0., dot(ray, directionToSun));
float visible = 1. - cloudShadow(worldPosition);
vec3 surface = ambientContribution + visible * directContribution;
float tr = weatherTransmission(layers, d, cameraPosition.y, worldPosition.y);
vec3 lit = weatherAir(surface, horizon, coolFill, sunlight, tr, forward, energy, fog);
lit += sunWindow(cameraPosition, ray, d, forward);
```

`cloudShadow` returns occlusion. Apply it to direct illumination. The map follows the camera and fades at its boundaries. `sunWindow` estimates forward scattering between the eye and the surface. The two functions share the light-space field. `weatherAir` expects linear light and a fog amount in [0, 1]. Choose the altitude of the low layer with the second argument to `airProfile`. For a CPU query use `transmission(profile, distance, y0, y1)`. Avoid applying two independent fog models to the same segment.

## Reflections

Spread `sky.reflection` into a WebGL material's uniforms and include the exported `skyReflection` GLSL string. `weatherReflection(ray)` takes a unit reflected direction in **view space**. Compute it from a world ray using `mat3(viewMatrix)` for a rigid camera. The result is linear RGB. For example, blend it with the water body colour using a Fresnel term. The [demo water](../demo/valley.js) uses this helper.

The two resolving images alternate. Keep the uniform objects by reference so consumers follow the current texture. A native node binding also needs to follow the changing value. This lookup fades to the horizon outside the sky view. It contains neither buildings nor trees and cannot reveal missing offscreen scenery. A host may combine it with local screen-space reflections or a probe. Alpha stores an estimated optical distance and carries no surface opacity.
