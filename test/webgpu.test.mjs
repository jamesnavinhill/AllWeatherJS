import test from 'node:test'
import assert from 'node:assert/strict'
import { ArrayCamera, Group, OrthographicCamera, PerspectiveCamera, Raycaster, Scene, Vector3 } from 'three'
import { createWeather, createWeatherSky } from 'allweatherjs'
import { createCloudShadow } from 'allweatherjs/shadow-gpu'
import { positionWorld } from 'three/tsl'
import { densityTexture } from '../src/clouds/field.js'
import { volumeWidth } from '../src/clouds/noise.js'
import { airSize } from '../src/weather/solar-air.js'
import { prepareVolume, prepareVolumeGL, volumeLevels } from '../src/gpu/volume.js'

test('RG8 levels filter all three axes and keep the channels independent', () => {
  const width = 6, data = new Uint8Array(2 * width ** 3)
  let k = 0
  for (let z = 0; z < width; z++) for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    const value = x * 2 + y * 8 + z * 32
    data[k++] = value
    data[k++] = 255 - value
  }
  const levels = volumeLevels({ data, width, height: width, depth: width })
  assert.deepEqual(levels.map(m => m.width), [6, 3, 1])
  assert.deepEqual([...levels[1].data.slice(0, 4)], [21, 234, 25, 230])
  assert.deepEqual([...levels[2].data], [105, 150])
  assert.throws(() => volumeLevels({ data, width, height: 5, depth: width }), TypeError)
})

test('WebGL and WebGPU upload the same volume chain, including after restoration', () => {
  const width = 24
  const bytes = Uint8Array.from({ length: 2 * width ** 3 }, (_, i) => (i * 13 + i ** 2) % 256)
  const glCalls = [], gpuCalls = []
  let epoch = 0, prior = 0
  const glRenderer = {
    getContext() {
      const context = epoch
      return {
        TEXTURE_3D: 1, RG: 2, UNSIGNED_BYTE: 3,
        texSubImage3D(target, level, x, y, z, w, h, d, format, type, data) {
          assert.deepEqual([target, x, y, z, format, type], [1, 0, 0, 0, 2, 3])
          glCalls.push([context, level, w, h, d, data])
        }
      }
    }
  }
  const gpuRenderer = { backend: {
    get: () => ({ texture: epoch }),
    device: { queue: {
      writeTexture({ texture, mipLevel }, data, layout, size) {
        assert.deepEqual(layout, { bytesPerRow: size[0] * 2, rowsPerImage: size[1] })
        gpuCalls.push([texture, mipLevel, ...size, data])
      }
    } }
  } }
  const gl = densityTexture(bytes, width), gpu = densityTexture(bytes, width)
  gl.onUpdate = () => prior++
  prepareVolumeGL(glRenderer, gl)
  prepareVolumeGL(glRenderer, gl)
  prepareVolume(gpuRenderer, gpu)
  assert.equal(gl.generateMipmaps || gpu.generateMipmaps, false)
  assert.equal(gl.unpackAlignment, 1)
  assert.equal(glCalls.length + gpuCalls.length, 0)
  for (; epoch < 2; epoch++) {
    gl.onUpdate(gl)
    gpu.onUpdate(gpu)
  }
  assert.equal(prior, 2)
  assert.equal(glCalls.length, 8)
  assert.equal(glCalls[4][0], 1)
  assert.deepEqual(glCalls, gpuCalls)
})

// Inspect the scene graph and state management without creating a graphics
// device. tools/webgpu.mjs separately compiles the shaders and tests pixels.
function recordingRenderer() {
  const passes = []
  const initial = [{ name: 'host target' }, 2, 1]
  return {
    isWebGPURenderer: true, xr: { enabled: true }, passes, initial, clip: true, mrt: { name: 'host MRT' },
    getMRT() { return this.mrt },
    setMRT(value) { this.mrt = value },
    getScissorTest() { return this.clip },
    setScissorTest(value) { this.clip = value },
    current: initial, init: async () => {},
    backend: { isWebGPUBackend: true, device: { limits: { maxTextureDimension2D: 4096 } } },
    getRenderTarget() { return this.current[0] },
    getActiveCubeFace() { return this.current[1] },
    getActiveMipmapLevel() { return this.current[2] },
    setRenderTarget(...args) { this.current = args },
    render(scene, camera) {
      assert.equal(this.xr.enabled, false)
      assert.equal(this.getScissorTest(), false)
      assert.equal(this.getMRT(), null)
      assert.equal(typeof camera.updateProjectionMatrix, 'function')
      const mesh = scene.children[0]
      assert.ok(mesh.material.isNodeMaterial)
      assert.equal(mesh.material.depthWrite || mesh.material.depthTest, false)
      mesh.onBeforeRender()
      const target = this.current[0]
      passes.push({ mesh, target, viewport: target.viewport.toArray() })
    }
  }
}

const fields = {
  noise: new Uint8Array(2 * volumeWidth ** 3),
  daylight: new Uint8Array(4 * airSize.view * airSize.sun * airSize.back)
}

test('the public sky API preserves host targets and reuses the same moving viewport', async () => {
  const scene = new Scene(), camera = new PerspectiveCamera(65, 1.503, .1, 1000)
  const renderer = recordingRenderer()
  await assert.rejects(createWeatherSky({ scene, renderer, camera, fields, quality: 'invalid' }), RangeError)
  assert.equal(scene.children.length, 0)
  const sky = await createWeatherSky({ scene, renderer, camera, fields, quality: 'low' })
  const climate = createWeather({ preset: 'rain', timeScale: 0 })
  assert.throws(() => createCloudShadow({}), TypeError)
  const shadow = createCloudShadow(sky.shadowUniforms)
  assert.ok(shadow().isNode && shadow(positionWorld).isNode)
  assert.ok(sky.sky.material.isNodeMaterial && sky.sky.material.depthTest)
  sky.update(climate.state)
  assert.equal(renderer.passes.length, 3)
  assert.deepEqual(renderer.current, renderer.initial)
  assert.equal(renderer.xr.enabled, true)
  assert.equal(sky.shadowUniforms.cloudShadeMap.value, renderer.passes[0].target.texture)
  assert.equal(sky.reflection.skyTexture.value, renderer.passes[2].target.texture)
  const [width, height] = sky.stats().cloudTarget
  assert.deepEqual(renderer.passes[1].viewport, [0, 0, width, height])
  sky.update(climate.state)
  assert.equal(renderer.passes.length, 3)
  camera.position.x += .05
  sky.update(climate.update(.02, camera.position))
  assert.equal(sky.stats().history.reused, 1)
  assert.deepEqual(renderer.passes.at(-2).viewport, [0, 0, Math.ceil(width / 2), Math.ceil(height / 2)])
  assert.notEqual(sky.reflection.skyTexture.value, renderer.passes[2].target.texture)
  sky.invalidateHistory()
  sky.update(climate.state)
  assert.equal(sky.stats().history.first, 2)
  assert.deepEqual(renderer.passes.at(-2).viewport, [0, 0, width, height])
  const targets = new Set(renderer.passes.map(p => p.target))
  assert.equal(targets.size, 4)
  for (const target of targets) target.addEventListener('dispose', () => targets.delete(target))
  sky.dispose()
  assert.equal(scene.children.length + targets.size, 0)
})

test('switching cloud layers invalidates both maps and reuses the original passes', async () => {
  const renderer = recordingRenderer(), scene = new Scene(), camera = new PerspectiveCamera()
  const sky = await createWeatherSky({ scene, renderer, camera, fields, quality: 'low' })
  const plain = createWeather({ preset: 'rain' })
  const bank = createWeather({ preset: 'rain', cloudscape: {
    shower: { x: 0, z: -900, width: 720, depth: 440 }, shelf: .9, ripples: .35
  } })
  sky.update(plain.state)
  const normal = renderer.passes.map(p => p.mesh)
  sky.update(bank.state)
  assert.equal(sky.stats().layers, 3)
  assert.equal(sky.stats().history.first, 2)
  assert.equal(sky.stats().shadow.writes, 2)
  const layers = renderer.passes.slice(3).map(p => p.mesh)
  assert.notEqual(normal[0], layers[0])
  assert.notEqual(normal[1], layers[1])
  assert.equal(normal[2], layers[2])
  sky.update(bank.state)
  assert.equal(renderer.passes.length, 6)
  bank.setDirection(90)
  sky.update(bank.state)
  assert.equal(sky.stats().shadow.writes, 3)
  sky.update(bank.update(.02))
  assert.equal(sky.stats().history.reused, 1)
  sky.update(plain.state)
  assert.equal(sky.stats().layers, 2)
  assert.equal(sky.shadowUniforms.cloudPath.value, 0)
  assert.deepEqual(renderer.passes.slice(-3).map(p => p.mesh), normal)
  const live = new Set([...layers, ...normal])
  for (const mesh of live) mesh.material.addEventListener('dispose', () => live.delete(mesh))
  sky.dispose()
  assert.equal(live.size, 0)
})

test('scene teardown can release both shared maps without reallocating the sky rig', async () => {
  const renderer = recordingRenderer(), scene = new Scene(), camera = new PerspectiveCamera()
  const sky = await createWeatherSky({ scene, renderer, camera, fields, quality: 'low' })
  const climate = createWeather({ preset: 'rain' })
  sky.update(climate.state)
  sky.update(climate.update(.05, camera.position))
  const targets = new Set(renderer.passes.map(p => p.target))
  const released = new Set()
  for (const target of targets) target.addEventListener('dispose', () => released.add(target))
  sky.invalidateHistory()
  assert.equal(released.size, 0)
  sky.invalidateHistory({ releaseTargets: true })
  const [shadow, raw, reflection] = renderer.passes.map(p => p.target)
  assert.equal(released.size, 3)
  assert.ok(released.has(shadow) && released.has(reflection) && !released.has(raw))
  const before = renderer.passes.length
  sky.update(climate.state)
  assert.deepEqual(renderer.passes.slice(before).map(p => p.target), [shadow, raw, reflection])
  assert.equal(sky.stats().history.first, 2)
  sky.dispose()
  assert.equal(released.size, 4)
})

test('a failed pass restores XR and the active face and mip of a host target', async () => {
  const renderer = recordingRenderer()
  const mrt = renderer.getMRT()
  const options = { scene: new Scene(), camera: new PerspectiveCamera(), renderer, fields }
  const sky = await createWeatherSky(options)
  const state = createWeather().state
  sky.update(state)
  const draw = renderer.render
  renderer.render = () => { throw new Error('injected pass failure') }
  assert.throws(() => sky.update(state, 'low'), /injected pass failure/)
  assert.deepEqual(renderer.current, renderer.initial)
  assert.equal(renderer.xr.enabled, true)
  assert.equal(renderer.getMRT(), mrt)
  assert.equal(renderer.getScissorTest(), true)
  renderer.render = draw
  sky.update(state)
  assert.equal(renderer.passes.length, 6, 'resuming a failed resize must refresh all three passes')
  sky.dispose()
})

test('switching cameras invalidates one frame and keeps the background out of picking', async () => {
  const renderer = recordingRenderer(), scene = new Scene()
  const camera = new PerspectiveCamera(60, 16 / 9, .1, 1500)
  const sky = await createWeatherSky({ scene, renderer, camera, fields, quality: 'low' })
  const climate = createWeather({ timeScale: 0 })
  sky.update(climate.state)
  const initial = sky.stats().history.first
  const hit = new Raycaster(new Vector3(0, 0, 1), new Vector3(0, 0, -1))
  assert.equal(hit.intersectObject(scene).length, 0)
  assert.throws(() => sky.setCamera(new OrthographicCamera()), TypeError)
  assert.throws(() => sky.setCamera(new ArrayCamera()), TypeError)
  sky.setCamera(camera)
  sky.update(climate.state)
  assert.equal(sky.stats().history.first, initial)
  const next = camera.clone(), rig = new Group()
  rig.position.set(13, 1.8, -9)
  rig.add(next)
  sky.setCamera(next)
  sky.update(climate.state)
  assert.deepEqual(sky.shadowUniforms.cloudCentre.value.toArray(), rig.position.toArray())
  assert.equal(sky.stats().history.first, initial + 1)
  rig.scale.x = 0
  assert.throws(() => sky.update(climate.state), /invertible/)
  rig.scale.x = 1
  sky.setCamera(next)
  sky.update(climate.state)
  assert.equal(sky.stats().history.first, initial + 1)
  next.setViewOffset(1600, 900, 0, 0, 800, 900)
  sky.update(climate.state)
  assert.deepEqual(sky.stats().cloudTarget, [192, 216])
  const other = new Group()
  other.add(sky.sky)
  let releases = 0
  const last = structuredClone(sky.stats())
  for (const resource of [sky.sky.geometry, sky.sky.material]) {
    resource.addEventListener('dispose', () => releases++)
  }
  sky.dispose()
  sky.dispose()
  assert.deepEqual(sky.stats(), last)
  assert.equal(other.children.length, 0)
  assert.equal(releases, 2)
  assert.throws(() => sky.setCamera(camera), /disposed/)
  assert.throws(() => sky.update(climate.state), /disposed/)
})
