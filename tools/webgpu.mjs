// Compare the packaged browser entry on both renderers. Only the test reads
// pixels back. Build into memory and serve the chunks through Playwright.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { launchChromium } from './chromium.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const entry = fileURLToPath(new URL('./weather-check.js', import.meta.url))
const built = await build({
  configFile: false, publicDir: false, base: './', root, logLevel: 'error',
  plugins: [{
    name: 'weather-test-entry',
    resolveId(id) { return id === entry ? id : null },
    load(id) {
      if (id !== entry) return
      return [
        "export { createWeatherSky, createWeather, createPrecipitation, prepareSky, shadowLookup } from 'allweatherjs'",
        "export { createStormFront, createLightning, createSquall, createMistBanks } from 'allweatherjs'",
        "export { createCloudShadow } from 'allweatherjs/shadow-gpu'",
        "export { REVISION, Scene, PerspectiveCamera, WebGLRenderer, LinearSRGBColorSpace, OrthographicCamera,",
        "  Mesh, PlaneGeometry, ShaderMaterial, DataTexture, LinearFilter, Group, Vector3, Vector4,",
        "  MeshBasicMaterial, WebGLRenderTarget, RenderTarget } from 'three'",
        "export { WebGPURenderer, MeshBasicNodeMaterial } from 'three/webgpu'",
        "export { vec3 } from 'three/tsl'"
      ].join('\n')
    }
  }],
  build: { write: false, lib: { entry, formats: ['es'] } }
})
const chunks = (Array.isArray(built) ? built : [built]).flatMap(b => b.output)
const main = chunks.find(c => c.isEntry)
assert.ok(main && chunks.some(c => c.isDynamicEntry), 'Expected a separate native sky import')
const browser = await launchChromium({ software: process.argv.includes('--software') })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error' || m.text().includes('GPUValidationError')) errors.push(m.text())
  })
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname.slice(1)
    if (!path) return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    const chunk = chunks.find(c => c.fileName === path)
    if (!chunk) return route.abort()
    return route.fulfill({ contentType: 'application/javascript', body: chunk.code ?? chunk.source })
  })
  await page.goto('http://127.0.0.1/')
  const result = await page.evaluate(async ({ path, reversedDepthBuffer }) => {
    const api = await import(path)
    const fields = await api.prepareSky()
    const width = 288, height = 216
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    const shots = [['fair', 16], ['fair', 16], ['rain', 11], ['snow', 15], ['clear', 1]]
    const reference = new Map(), comparisons = []
    let adapter, restored = false
    function read(renderer) {
      context.drawImage(renderer.domElement, 0, 0)
      return context.getImageData(0, 0, width, height).data
    }
    function compare(name, pixels, native) {
      if (!native) return reference.set(name, pixels)
      const base = reference.get(name)
      let error = 0, energy = 0, outliers = 0
      for (let j = 0; j < pixels.length; j++) if (j % 4 !== 3) {
        const d = Math.abs(pixels[j] - base[j])
        if (d > 12) outliers++
        error += d
        energy += pixels[j]
      }
      const count = width * height * 3
      comparisons.push({ name, meanError: error / count, outliers: outliers / count, mean: energy / count })
    }
    function shadows(renderer, sky, native) {
      const u = Object.fromEntries(Object.entries(sky.shadowUniforms).map(([k, v]) => [k, { value: v.value }]))
      const target = new api.Scene()
      const eye = new api.OrthographicCamera(-2048, 2048, 1536, -1536, 1, 200)
      eye.position.y = 100
      eye.up.set(0, 0, -1)
      eye.lookAt(0, 0, 0)
      const material = native ? new api.MeshBasicNodeMaterial() : new api.ShaderMaterial({
        uniforms: u,
        vertexShader: 'varying vec3 p; void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}',
        fragmentShader: api.shadowLookup + 'varying vec3 p; void main(){gl_FragColor=vec4(vec3(cloudShadow(p)),1.);}'
      })
      if (native) material.colorNode = api.vec3(api.createCloudShadow(u)())
      const plane = new api.Mesh(new api.PlaneGeometry(4096, 3072), material)
      plane.rotation.x = -Math.PI / 2
      target.add(plane)
      const sample = name => {
        renderer.render(target, eye)
        compare(name, read(renderer), native)
      }
      sample('shadow')
      u.cloudCentre.value = u.cloudCentre.value.clone().set(382, 54, -113)
      u.cloudAxisU.value = u.cloudAxisU.value.clone().negate()
      u.cloudAxisV.value = u.cloudAxisV.value.clone().multiplyScalar(.73)
      u.cloudStrength.value *= .55
      sample('shifted')
      // An asymmetric replacement atlas exposes stale bindings and Y flips.
      const pixels = Uint8Array.from({ length: 4 * 32 * 32 }, (_, i) => (i >> 7) * 8)
      const ramp = new api.DataTexture(pixels, 32, 32)
      ramp.minFilter = ramp.magFilter = api.LinearFilter
      ramp.needsUpdate = true
      u.cloudShadeMap.value = ramp
      sample('ramp')
      ramp.dispose()
      plane.geometry.dispose()
      material.dispose()
    }
    async function restore(renderer) {
      const event = name => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Missing ' + name)), 8000)
        renderer.domElement.addEventListener(name, () => {
          clearTimeout(timer)
          resolve()
        }, { once: true })
      })
      const lost = event('webglcontextlost')
      renderer.forceContextLoss()
      await lost
      // Wait until Chromium has finished dispatching the cancellable event.
      await new Promise(resolve => setTimeout(resolve, 0))
      const ready = event('webglcontextrestored')
      renderer.forceContextRestore()
      await ready
    }
    function cameraCut(renderer, scene, sky, climate, native) {
      const rig = new api.Group(), camera = new api.PerspectiveCamera(61, 1, .05, 700)
      rig.position.set(6, 2, -3)
      rig.rotation.y = .31
      rig.scale.set(1.3, 1.8, 1.55)
      rig.add(camera)
      camera.rotation.set(.31, .18, -.07)
      camera.zoom = 1.15
      camera.filmOffset = -1.6
      camera.setViewOffset(1280, 720, 128, 113, 736, 552)
      const target = native ? new api.RenderTarget(128, 96) : new api.WebGLRenderTarget(128, 96)
      target.viewport.set(13, 7, 96, 80)
      target.scissor.set(17, 9, 64, 48)
      renderer.setRenderTarget(target)
      renderer.setViewport(3, 4, 50, 37)
      renderer.setScissor(7, 8, 31, 20)
      renderer.setScissorTest(true)
      const snapshot = () => {
        const gl = native ? null : renderer.getContext()
        return JSON.stringify([renderer.getRenderTarget() === target, renderer.getScissorTest(),
          renderer.getViewport(new api.Vector4()).toArray(), renderer.getScissor(new api.Vector4()).toArray(),
          gl?.getParameter(gl.VIEWPORT), gl?.getParameter(gl.SCISSOR_BOX), gl?.isEnabled(gl.SCISSOR_TEST)])
      }
      const before = snapshot()
      climate.set('fair')
      climate.setHour(16)
      sky.setCamera(camera)
      sky.update(climate.update(.03, rig.position))
      if (before !== snapshot()) throw new Error('Sky disturbed a nested target or its raster state')
      renderer.setRenderTarget(null)
      renderer.setScissorTest(false)
      renderer.setViewport(0, 0, width, height)
      renderer.setScissor(0, 0, width, height)
      target.dispose()
      // Check a nearby opaque receiver in front of the far-plane quad.
      const marker = new api.Mesh(new api.PlaneGeometry(.06, .06), new api.MeshBasicMaterial({ color: 0xff0000 }))
      marker.matrixAutoUpdate = false
      scene.add(marker)
      const capture = name => {
        const centre = new api.Vector3(0, 0, .5).applyMatrix4(camera.projectionMatrixInverse)
        centre.multiplyScalar(-.45 / centre.z)
        marker.matrix.makeTranslation(centre).premultiply(camera.matrixWorldInverse.clone().invert())
        marker.matrixWorldNeedsUpdate = true
        renderer.render(scene, camera)
        const pixels = read(renderer), k = 4 * (width * (height / 2) + width / 2)
        if (pixels[k] < 250 || pixels[k + 1] > 4 || pixels[k + 2] > 4) {
          throw new Error('Sky covered nearby geometry in ' + name + (native ? ' WebGPU' : ' WebGL'))
        }
        compare(name, pixels, native)
      }
      capture('offset')
      const reuse = sky.stats().history.reused
      camera.view.offsetX += 5
      camera.zoom += .025
      camera.updateProjectionMatrix()
      rig.position.x += .07
      sky.update(climate.update(.03, rig.position))
      if (sky.stats().history.reused !== reuse + 1) throw new Error('Off-axis motion lost its history')
      capture('zoom')
      marker.removeFromParent()
      marker.geometry.dispose()
      marker.material.dispose()
    }
    for (const native of [false, true]) {
      const renderer = native ? new api.WebGPURenderer({ reversedDepthBuffer })
        : new api.WebGLRenderer({ reversedDepthBuffer })
      const scene = new api.Scene()
      const camera = new api.PerspectiveCamera(54, width / height, .07, 700)
      renderer.outputColorSpace = api.LinearSRGBColorSpace
      renderer.setSize(width, height)
      const sky = await api.createWeatherSky({ scene, renderer, camera, quality: 'low', fields })
      if (reversedDepthBuffer && !(native ? renderer.reversedDepthBuffer : renderer.capabilities.reversedDepthBuffer)) {
        throw new Error('Reversed depth requires WebGL EXT_clip_control and a native WebGPU adapter')
      }
      const baseline = { ...renderer.info.memory }
      if (native) {
        if (!renderer.backend.isWebGPUBackend || !sky.sky.material.isNodeMaterial) {
          throw new Error('The WebGPU pass must use a native adapter')
        }
        const info = renderer.backend.device.adapterInfo
        adapter = [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' ') || 'WebGPU'
      }
      const climate = api.createWeather({ transition: 0, timeScale: 0, preset: 'fair' })
      const particles = api.createPrecipitation({ scene, seed: 31, quality: 'low' })
      for (const [i, [name, hour]] of shots.entries()) {
        camera.position.set(1 + .21 * i, 1.6, -.18 * i)
        camera.lookAt(0, 3, -4.5)
        climate.set(name)
        climate.setHour(hour)
        const state = climate.update(.03, camera.position)
        sky.update(state)
        if (i === 1) sky.update(state)
        particles.update(camera, state, .03)
        renderer.render(scene, camera)
        const pixels = read(renderer)
        compare(i === 1 ? 'moving' : name, pixels, native)
        if (i === 0 && !native) {
          const before = sky.stats()
          const first = before.history.first, writes = before.shadow.writes
          await restore(renderer)
          sky.update(state)
          renderer.render(scene, camera)
          const repeat = read(renderer)
          const after = sky.stats()
          const gl = renderer.getContext()
          restored = after.history.first === first + 1 && after.shadow.writes === writes + 1 &&
            gl.getError() === gl.NO_ERROR && pixels.every((value, j) => Math.abs(repeat[j] - value) <= 1)
        }
        if (i === 0) shadows(renderer, sky, native)
      }
      const { history, shadow } = sky.stats()
      if (history.reused < 1 || history.stationary < 1 || shadow.writes < 3) {
        throw new Error('Missing history reuse, stationary hold or shadow refresh')
      }
      particles.dispose()
      // Include a finite rain curtain, an opening in the low deck and
      // two independently moving high layers. Switching back for the
      // storm must also release both variants when the sky is disposed.
      const local = api.createWeather({
        seed: 191, day: 260, hour: 17 + 25 / 60, north: 57,
        preset: { clouds: .64, rain: .91, speed: 8.2, fog: .011 },
        cloudscape: {
          bearing: 355, development: .58, streets: .61, shelf: .88,
          cirrus: .24, ripples: .52, stratus: .28,
          shower: { x: 407, z: -1030, width: 1161, depth: 1205 },
          opening: { x: -1215, z: -1845, width: 1045, depth: 1290 }
        }
      })
      camera.position.set(0, 108, 0)
      camera.rotation.set(.212, .18, 0, 'YXZ')
      for (const [label, dt] of [['shelf', 0], ['advected', .03], ['curtain', 27]]) {
        sky.update(local.update(dt, camera.position))
        renderer.render(scene, camera)
        compare(label, read(renderer), native)
      }
      // Check the optional modules in the same scene on both entry points.
      // Use the entire sequence, including the second strike and the frame
      // after teardown, so stale buffers and stationary histories are visible.
      const front = api.createStormFront({ seed: 2026 })
      const rig = api.createWeather({ seed: 2026, stormFront: front, hour: 17.12, day: 276, north: 60 })
      const bolt = api.createLightning({ scene, seed: 2026 })
      const spray = await api.createSquall(renderer)
      const banks = api.createMistBanks({ scene, groundAt: () => 0, radius: 300, count: 36 })
      camera.position.set(0, 1.5, 0)
      camera.rotation.set(.14, .24, 0, 'YXZ')
      const far = camera.far
      camera.far = 6000
      camera.updateProjectionMatrix()
      spray.attach(scene)
      for (const [label, t] of [['approach', 5], ['channel', 9.83], ['squall', 14],
        ['return', 17.119], ['clearing', 23], ['retired', 30]]) {
        const dt = t - rig.state.time
        const s = rig.update(dt, camera.position)
        sky.update(s)
        bolt.update(camera, s)
        if (bolt.visible !== (label === 'channel' || label === 'return')) throw new Error('Unexpected strike at ' + t)
        spray.advect(s, dt)
        spray.update(camera, s, 'autumn', 'low', { groundY: 0 })
        banks.update(camera, s, label === 'clearing' ? .4 : 0)
        renderer.render(scene, camera)
        compare(label, read(renderer), native)
      }
      spray.dispose()
      bolt.dispose()
      banks.dispose()
      camera.far = far
      camera.updateProjectionMatrix()
      sky.invalidateHistory()
      cameraCut(renderer, scene, sky, climate, native)
      sky.dispose()
      for (const key of ['geometries', 'textures', 'renderTargets']) {
        if (renderer.info.memory[key] !== baseline[key]) throw new Error('Unreleased ' + key)
      }
      renderer.dispose()
      if (scene.children.length) throw new Error('Weather objects left in the scene')
    }
    return { adapter, comparisons, restored, revision: api.REVISION }
  }, { path: '/' + main.fileName, reversedDepthBuffer: process.argv.includes('--reversed-depth') })
  assert.deepEqual(errors, [])
  assert.ok(result.restored, 'WebGL restored without the original noise levels or scene state')
  for (const frame of result.comparisons) {
    assert.ok(frame.mean > .25 && frame.mean < 250, 'Empty or clipped ' + frame.name + ' sky')
    assert.ok(frame.meanError < 1 && frame.outliers < .005, 'Renderer mismatch ' + JSON.stringify(frame))
  }
  console.log('Three.js r' + result.revision, result.adapter, 'WebGL context restored')
  console.table(result.comparisons)
} finally {
  await browser.close()
}
