# AllWeatherJS

Procedural weather for Three.js. A wind shift moves the clouds, the light on the ground and the rain. When the rain stops, leaves dry before the soil. One simulation supplies the sky, material inputs, precipitation and stereo sound.

![The WebGPU demo looking across a reservoir at 17:40](https://raw.githubusercontent.com/maxliebscher/AllWeatherJS/main/demo/preview.jpg)

The image is a browser capture of the included demo. The landscape, cloud volume, atmospheric tables and sounds are generated locally. Your application can use the simulation alone, or add the parts it needs.

## Try it

Use Node.js 24 and npm for this checkout.

```sh
git clone https://github.com/maxliebscher/AllWeatherJS.git
cd AllWeatherJS
npm ci
npm run dev
```

Open the local address printed by Vite. Drag the sky or use the arrow keys to look around. Press Space to pause and Home to reset the view. Choose a preset, adjust the wind, scrub through the day or compare the quality settings. Sound starts only after you enable it. The demo starts paused and disables lightning pulses when the browser requests reduced motion.

The demo tries native WebGPU on a secure origin with an available adapter. It also supports WebGL 2 with floating-point colour buffers. Append `?renderer=webgl` to choose WebGL or `?quality=low` for smaller tracing targets.

## Add it to a project

Install the source from GitHub with a compatible Three.js version. For reproducible builds, pin the Git dependency to a commit and commit your lockfile.

```sh
npm install three@0.185.1 github:maxliebscher/AllWeatherJS
```

The package is ESM. Use one copy of Three.js across the renderer, node materials and your application. The supported range is `>=0.185.1 <0.188`.

```js
import * as THREE from 'three'
import { createWeather, createWeatherSky, createPrecipitation } from 'allweatherjs'

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 10000)
camera.position.set(0, 3, 0)
camera.rotation.x = 0.27

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setSize(960, 540)
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)

const weather = createWeather({ preset: 'fair', seed: 2885, hour: 16 })
const sky = await createWeatherSky({ scene, renderer, camera })
const drops = createPrecipitation({ scene, groundAt: () => 0 })
const eye = new THREE.Vector3()
let last

renderer.setAnimationLoop(ms => {
  const dt = Math.min(0.1, (ms - (last ?? ms)) / 1000)
  last = ms
  const state = weather.update(dt, camera.getWorldPosition(eye))
  sky.update(state)
  drops.update(camera, state, dt)
  renderer.render(scene, camera)
})

// Example change after the viewer has seen the initial sky
setTimeout(() => weather.set('rain'), 8000)
```

The camera uses metres and a positive Y axis pointing up. In an existing scene, keep your own renderer and animation loop. Update the sky **before** drawing the scene. The sky has a separate linear HDR target and leaves final tone mapping to your renderer. Apply the state's sun direction, light factors and moisture to your scene. The [demo shaders](demo/valley.js) show how.

During teardown, stop the animation loop, dispose the precipitation and sky controllers and release any audio bus. Dispose the renderer when its owner is finished with it.

## Pick the modules

| Guide | What it provides |
| --- | --- |
| [Weather](docs/weather.md) | Solar time, seasons, wind, seeded forecasts, localized rain, wetting and drying, lightning events |
| [Sky and air](docs/sky.md) | Volumetric clouds, twilight, moonlight, shadow projection, finite-path fog and sky reflections |
| [WebGPU](docs/webgpu.md) | Native renderer setup, TSL cloud shadows, camera rigs, render targets and backend checks |
| [Rain and snow](docs/precipitation.md) | Camera-relative particles, roof interception, ground impacts and quality budgets |
| [Sound](docs/sound.md) | A procedural stereo AudioWorklet with shelter, runoff and distance-delayed thunder |
| [Research notes](docs/research.md) | Equations, approximations, references and limitations |

`allweatherjs/weather` has no Three.js import. The `allweatherjs/sound` and `allweatherjs/precipitation` entry points can accept data from an existing simulation. The `allweatherjs/shadow-gpu` entry point is for native node materials.

## Scope

AllWeatherJS targets outdoor scenes near ground level. The sky uses a local cloud shell, precomputed clear-air single scattering and a real-time approximation for light inside clouds. It tracks one perspective camera per sky. The host supplies ground and roof heights for precipitation, scene lighting, surface shading and any local reflections. The package does not simulate fluid dynamics, global illumination or astronomical ephemerides.

## Check a checkout

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser -- --software
npm run test:browser -- --software --webgpu --preview
npm run test:webgpu -- --software
```

The first browser check exercises the demo under WebGL. The second runs the production build on WebGPU. The final suite compares both renderer paths, including camera changes, shadows and precipitation. Add `--reversed-depth` to the last command to check reversed depth. Software-rendered comparisons test correctness. Measure performance on the devices and in the scenes you intend to support.

[MIT license](LICENSE)
