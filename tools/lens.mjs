import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { launchChromium } from './chromium.mjs'

// Keep the test local. The renderer and every import are served from memory.
const root = fileURLToPath(new URL('../', import.meta.url))
const entry = fileURLToPath(new URL('./lens-entry.js', import.meta.url))
const built = await build({
  configFile: false, publicDir: false, base: './', root, logLevel: 'error',
  plugins: [{
    name: 'macro-lens-check',
    resolveId(id) { return id === entry ? id : null },
    load(id) {
      if (id !== entry) return
      return [
        ...(process.argv.includes('--woodland') ? ["export { createWoodland } from '../demo/woodland/index.js'"] : []),
        "export { createLens } from '../demo/lens.js'",
        "export { createWeatherSky, prepareSky, createWeather, createPrecipitation } from 'allweatherjs'",
        "export { Scene, PerspectiveCamera, Color, Mesh, PlaneGeometry, MeshBasicMaterial,",
        " ACESFilmicToneMapping, WebGLRenderer, WebGLRenderTarget, RenderTarget, HalfFloatType, DataUtils } from 'three'",
        "export { WebGPURenderer } from 'three/webgpu'"
      ].join('\n')
    }
  }],
  build: { write: false, lib: { entry, formats: ['es'] } }
})
const chunks = (Array.isArray(built) ? built : [built]).flatMap(b => b.output)
const browser = await launchChromium({ software: process.argv.includes('--software') })
try {
  const page = await browser.newPage(), errors = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  page.on('console', m => {
    if (m.type() === 'error' || /GPUValidationError|VALIDATION_ERROR/.test(m.text())) errors.push(m.text())
    if (m.type() === 'error' || process.argv.includes('--verbose')) console.error(m.text().slice(0, 1000))
  })
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname.slice(1)
    if (!path) return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    const chunk = chunks.find(c => c.fileName === path)
    if (!chunk) return route.abort()
    return route.fulfill({ contentType: 'application/javascript', body: chunk.code ?? chunk.source })
  })
  await page.goto('http://127.0.0.1/')
  const result = await page.evaluate(async ({ path, reversed, snapshot }) => {
    const T = await import(path)
    const w = 320, h = 208, fields = await T.prepareSky()
    const readings = [], comparisons = [], samples = [], baseline = new Map()
    const surface = document.createElement('canvas'), ctx = surface.getContext('2d', { willReadFrequently: true })
    surface.width = w
    surface.height = h
    function read(r) {
      ctx.drawImage(r.domElement, 0, 0, w, h)
      return ctx.getImageData(0, 0, w, h).data
    }
    function diff(a, b) {
      let sum = 0, peak = 0, outliers = 0
      for (let i = 0; i < a.length; i++) if (i % 4 !== 3) {
        const d = Math.abs(a[i] - b[i])
        sum += d
        peak = Math.max(peak, d)
        if (d > 12) outliers++
      }
      return { mean: sum / (w * h * 3), peak, outliers: outliers / (w * h * 3) }
    }
    function compare(name, a, native) {
      if (native) comparisons.push({ name, ...diff(a, baseline.get(name)) })
      else baseline.set(name, a)
    }
    function rgb(pixels, x, y) {
      const i = 4 * (y * w + x)
      return Array.from(pixels.subarray(i, i + 3))
    }
    function disk(pixels, x, y, channel) {
      const positions = []
      for (let j = -26; j <= 26; j++) for (let i = -26; i <= 26; i++) {
        const value = pixels[4 * ((j + y) * w + i + x) + channel]
        if (value > 85) positions.push([i, j, value])
      }
      const n = Math.max(positions.length, 1)
      const mx = positions.reduce((v, p) => v + p[0], 0) / n
      const my = positions.reduce((v, p) => v + p[1], 0) / n
      const radius = Math.sqrt(n / Math.PI)
      const core = positions.filter(([x, y]) => Math.hypot(x - mx, y - my) < .6 * radius).map(p => p[2])
      const outliers = positions.filter(([x, y]) => Math.hypot(x - mx, y - my) > radius + 1.5).length
      return { radius, spread: Math.max(...core) - Math.min(...core), outliers, offset: Math.hypot(mx, my) }
    }
    for (const native of [false, true]) {
      const config = { antialias: true, reversedDepthBuffer: reversed }
      const r = native ? new T.WebGPURenderer(config) : new T.WebGLRenderer(config)
      if (native) {
        await r.init()
        if (!r.backend.isWebGPUBackend) throw Error('A native WebGPU device is required')
      }
      r.setSize(w, h)
      r.toneMapping = T.ACESFilmicToneMapping
      r.toneMappingExposure = .846
      const lens = await T.createLens(r)
      // Re-render with the occupancy mask forced fully on. The masked
      // shortcut must keep the actual framebuffer byte-identical.
      function unmasked(draw) {
        const render = r.render
        let marked = false, skipped = 0
        r.render = function (scene, camera) {
          if (scene.children[0]?.material?.name !== 'Macro lens footprint') {
            return render.call(r, scene, camera)
          }
          const color = r.getClearColor(new T.Color()), alpha = r.getClearAlpha()
          // The last measured draw left its mask on this target. Count
          // untouched neighbourhoods before replacing it with all ones.
          if (!native) {
            const gl = r.getContext(), { width: w, height: h } = r.getRenderTarget()
            const bytes = new Uint8Array(w * h * 4)
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
              let signal = 0
              for (let j = Math.max(y - 1, 0); j <= Math.min(y + 1, h - 1); j++) {
                for (let i = Math.max(x - 1, 0); i <= Math.min(x + 1, w - 1); i++) {
                  signal += bytes[(j * w + i) * 4]
                }
              }
              if (!signal) skipped++
            }
            skipped /= w * h
          }
          r.setClearColor(0xffffff, 1)
          try { r.clear(); marked = true } finally { r.setClearColor(color, alpha) }
        }
        try {
          draw()
          if (!marked) throw Error('Missing foreground mask')
          return { image: read(r), skipped }
        } finally { r.render = render }
      }
      const scene = new T.Scene(), camera = new T.PerspectiveCamera(42, w / h, .025, 40000)
      const settings = { focus: .55, aperture: .08, maxRadius: 22 }
      const plate = (x, y, width, height, z, color) => {
        const m = z * 2 / (h * camera.projectionMatrix.elements[5])
        const mesh = new T.Mesh(new T.PlaneGeometry(width * m, height * m),
          new T.MeshBasicMaterial({ color: new T.Color(...color) }))
        mesh.position.set((x - w / 2) * m, (h / 2 - y) * m, -z)
        scene.add(mesh)
      }
      plate(160, 104, 344, 220, 4, [.012, .025, .02])
      plate(56, 53, 2, 2, 3.4, [72, 34, 11])
      plate(160, 102, 110, 150, 2.2, [4.1, 3.6, 2.8])
      plate(160, 103, 38, 124, .55, [.017, .09, .024])
      plate(267, 66, 4, 4, .26, [10, 25, 16])
      plate(58, 158, 16, 8, .55, [.28, .11, .33])
      plate(259, 154, 38, 34, .55, [6.8, 3, 1])
      r.render(scene, camera)
      const sharp = read(r)
      lens.render(scene, camera, settings)
      const image = read(r)
      compare('chart', image, native)
      if (snapshot) samples.push(surface.toDataURL())
      lens.render(scene, camera, settings)
      const stable = diff(image, read(r))
      lens.render(scene, camera, { ...settings, aperture: 0 })
      const bypass = diff(sharp, read(r))
      const report = { native, reversed: !!(r.reversedDepthBuffer || r.capabilities?.reversedDepthBuffer),
        stable, bypass, sharp: rgb(sharp, 160, 102), focus: rgb(image, 160, 102),
        edge: rgb(image, 141, 103), back: rgb(image, 56, 53), ring: rgb(image, 66, 53),
        outside: rgb(image, 81, 53), front: rgb(image, 267, 66), scene: rgb(image, 193, 103),
        nearDisk: disk(image, 267, 66, 1), farDisk: disk(image, 56, 53, 0) }
      readings.push(report)
      const full = unmasked(() => lens.render(scene, camera, settings))
      report.mask = diff(image, full.image)
      report.skipped = full.skipped
      lens.render(scene, camera, { ...settings, aperture: .04 })
      const reduced = read(r)
      report.halfDisk = disk(reduced, 56, 53, 0)
      compare('reduced aperture', reduced, native)
      lens.render(scene, camera, { ...settings, focus: 3.4 })
      const rack = read(r)
      report.rack = rgb(rack, 56, 53)
      report.recovered = rgb(rack, 267, 66)
      compare('rack focus', rack, native)
      if (snapshot) samples.push(surface.toDataURL())
      // Check linear light directly in a destination with odd dimensions.
      const Target = native ? T.RenderTarget : T.WebGLRenderTarget
      const dst = new Target(w + 1, h + 1, { type: T.HalfFloatType })
      r.setRenderTarget(dst)
      lens.render(scene, camera, settings)
      if (r.getRenderTarget() !== dst) throw Error('Lost the caller render target')
      const bytes = native
        ? await r.readRenderTargetPixelsAsync(dst, 259, 154, 1, 1)
        : await r.readRenderTargetPixelsAsync(dst, 259, h - 154, 1, 1, new Uint16Array(4))
      report.hdr = Array.from(bytes.slice(0, 3), T.DataUtils.fromHalfFloat)
      r.setRenderTarget(null)
      dst.dispose()
      lens.render(scene, camera, settings)
      report.resized = diff(image, read(r))
      camera.position.x = .015
      camera.zoom = 1.08
      camera.updateProjectionMatrix()
      lens.render(scene, camera, settings)
      const moved = read(r)
      report.motion = diff(image, moved).mean
      compare('camera movement', moved, native)
      const weatherScene = new T.Scene()
      const sky = await T.createWeatherSky({ scene: weatherScene, camera, renderer: r, fields, quality: 'low' })
      const precip = T.createPrecipitation({ scene: weatherScene, quality: 'low', seed: 31 })
      const weather = T.createWeather({ transition: 0, timeScale: 0, preset: 'rain' })
      camera.position.y = 1.1
      camera.rotation.x = .18
      for (const preset of ['rain', 'snow']) {
        weather.set(preset)
        const state = weather.update(.05, camera.position)
        sky.update(state)
        precip.update(camera, state, .05)
        lens.render(weatherScene, camera, settings)
        compare(preset, read(r), native)
        if (snapshot) samples.push(surface.toDataURL())
      }
      precip.dispose()
      if (T.createWoodland) {
        const grove = await T.createWoodland(weatherScene, r, 'low')
        const spray = T.createPrecipitation({ quality: 'low', groundAt: grove.groundAt, ...grove.precipitation })
        weather.set('rain')
        camera.zoom = 1
        grove.position(camera, 'leaf')
        function advance(view, dt) {
          const state = weather.update(dt, camera.position)
          sky.update(state)
          grove.update(state, dt)
          spray.update(camera, state, dt, grove.optics(view))
        }
        advance('leaf', .05)
        if (!spray.stats.rain || spray.stats.rings) throw Error('Invalid rain or rings on soil')
        for (const f of [0, .0065, .033]) {
          grove.frame(camera, 'leaf', { aperture: f })
          const leaf = read(r)
          compare('woodland ' + f, leaf, native)
          if (snapshot) samples.push(surface.toDataURL())
          if (f === .033) {
            const full = unmasked(() => grove.frame(camera, 'leaf', { aperture: f }))
            report.leafMask = diff(leaf, full.image)
            report.leafSkipped = full.skipped
          }
        }
        if (grove.air.stats.passes !== 0) throw Error('Sun shafts under closed cloud cover')
        grove.frame(camera, 'leaf')
        const wet = read(r)
        spray.group.visible = false
        grove.frame(camera, 'leaf')
        if (diff(wet, read(r)).peak < 4) throw Error('Missing particle layer')
        spray.group.visible = true
        weather.set('clear')
        weather.setHour(14)
        grove.position(camera, 'grove')
        for (let i = 0; i < 3; i++) {
          camera.position.x += .018
          advance('grove', .025)
          grove.frame(camera, 'grove')
          if (grove.air.stats.history !== (i > 0)) throw Error('Incorrect air history after camera cut')
        }
        const half = read(r), air = grove.air.stats
        if (air.width !== w / 2 || air.height !== h / 2) throw Error('Incorrect scattering grid')
        compare('moving canopy', half, native)
        grove.frame(camera, 'grove')
        if (air.reused !== 1 || diff(half, read(r)).peak !== 0) throw Error('Paused air changed')
        grove.frame(camera, 'grove', { fullAir: true })
        if (air.history || air.width !== w || air.height !== h) throw Error('Air history survived resize')
        compare('full scattering', read(r), native)
        spray.dispose()
        grove.dispose()
      }
      sky.dispose()
      lens.dispose()
      lens.dispose()
      report.gl = native ? 0 : r.getContext().getError()
      for (const mesh of scene.children) { mesh.geometry.dispose(); mesh.material.dispose() }
      r.dispose()
    }
    return { readings, comparisons, samples }
  }, { path: './' + chunks.find(c => c.isEntry).fileName,
    reversed: process.argv.includes('--reversed'), snapshot: process.argv.includes('--samples') })
  if (result.samples.length) {
    const { writeFile, mkdtemp } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = await mkdtemp(join(tmpdir(), 'lens-'))
    for (const [i, image] of result.samples.entries()) {
      await writeFile(join(dir, i + '.png'), Buffer.from(image.split(',')[1], 'base64'))
    }
    console.log(dir)
  }
  const { readings, comparisons } = result
  for (const r of readings) {
    for (const key of ['stable', 'bypass', 'mask', 'resized', ...(r.leafMask ? ['leafMask'] : [])]) {
      assert.equal(r[key].peak, 0, key)
    }
    assert.deepEqual(r.sharp, r.focus)
    assert.deepEqual(r.sharp, r.edge)
    assert.ok(r.back[0] > 140 && r.front[1] > 120 && r.outside[0] < 20)
    assert.ok(r.scene[0] > 228 && r.rack[0] > 230)
    assert.ok(r.recovered[1] < 175, 'Unblurred foreground core after rack focus')
    assert.ok(r.motion > 1)
    assert.equal(r.gl, 0)
    for (const [i, expected] of [6.8, 3, 1].entries()) assert.ok(Math.abs(r.hdr[i] - expected) < .04)
    for (const [dot, expected] of [[r.nearDisk, 22], [r.farDisk, 17], [r.halfDisk, 9]]) {
      assert.ok(Math.abs(dot.radius - expected) < 2)
      assert.ok(dot.spread <= 6 && dot.offset < 1.6 && dot.outliers <= 1)
    }
  }
  for (const c of comparisons) {
    // The woodland control without a lens uses backend-specific MSAA.
    const control = c.name === 'woodland 0'
    assert.ok(c.mean < (control ? 5 : 1.5) && c.outliers < (control ? .09 : .003), JSON.stringify(c))
  }
  assert.deepEqual(errors.slice(0, 2), [])
  const r = readings[0]
  assert.ok(r.skipped > .5 && r.skipped < 1)
  const quality = Object.fromEntries(comparisons.map(c => [c.name, +c.mean.toFixed(3)]))
  console.log(JSON.stringify({ reversed: readings.map(r => r.reversed), meanRGBError: quality,
    hdr: r.hdr, skipped: r.skipped, leafSkipped: r.leafSkipped,
    radii: [r.nearDisk, r.farDisk, r.halfDisk].map(d => +d.radius.toFixed(1)), maskPeak: r.mask.peak }))
} finally {
  await browser.close()
}
