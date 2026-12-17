import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ArrayCamera, FloatType, HalfFloatType, OrthographicCamera,
  PerspectiveCamera, RenderTarget, Scene, Vector4
} from 'three'
import { createLens, lensParameters } from '../demo/lens.js'

const settings = { focus: .55, aperture: .008, maxRadius: 22 }
const camera = () => new PerspectiveCamera(35, 1.6, .025, 40000)

test('metric entrance pupil and depth reconstruct the projected radius, also with reversed depth', () => {
  const view = camera(), output = new Vector4()
  for (const zoom of [.75, 1, 2]) {
    view.zoom = zoom
    view.updateProjectionMatrix()
    for (const focus of [.3, .55, 4]) for (const height of [479, 1080]) {
      for (const reversed of [false, true]) {
        const q = lensParameters(view, height, { ...settings, focus }, reversed, output)
        assert.equal(q, output)
        assert.equal(q.w, 22)
        for (const z of [view.near, .2, focus, 1, 4, 600, view.far]) {
          const { near, far, fov } = view
          const depth = far * (z - near) / (z * (far - near))
          const t = reversed ? 1 - depth : depth
          const actual = q.z * (1 - ((1 - t) * q.x + t * q.y))
          const radius = .5 * settings.aperture * (1 / focus - 1 / z)
          const expected = radius * zoom * height * .5 / Math.tan(fov * Math.PI / 360)
          assert.ok(Math.abs(actual - expected) < 1e-8, 'signed radius at ' + z + ' m')
        }
      }
    }
  }
})

test('unsupported projections, invalid metric inputs and missing renderer fail explicitly', async () => {
  for (const view of [new OrthographicCamera(), new ArrayCamera(), new PerspectiveCamera(38, 1, 0, 100)]) {
    assert.throws(() => lensParameters(view, 100, settings), TypeError)
  }
  for (const bad of [{ focus: 0 }, { aperture: -.01 }, { maxRadius: Infinity }, { focus: NaN }]) {
    assert.throws(() => lensParameters(camera(), 100, { ...settings, ...bad }), RangeError)
  }
  await assert.rejects(createLens({}), TypeError)
  await assert.rejects(createLens({ isWebGLRenderer: true, extensions: { has: () => false } }), /half-float/)
  const renderer = { isWebGPURenderer: true, async init() { this.backend = { isWebGPUBackend: true } } }
  const lens = await createLens(renderer)
  lens.dispose()
})

// Exercise the same public renderer contract without a DOM. Real pixels
// and real weather materials are checked in tools/lens.mjs.
function stub(gpu) {
  return {
    isWebGLRenderer: !gpu,
    backend: gpu ? { isWebGPUBackend: true } : undefined,
    target: null, mrt: { name: 'caller' }, face: 0, mip: 0,
    xr: { enabled: true }, autoClear: false, calls: [],
    getDrawingBufferSize(size) { return size.set(501, 317) },
    getRenderTarget() { return this.target },
    getActiveCubeFace() { return this.face },
    getActiveMipmapLevel() { return this.mip },
    setRenderTarget(target, face = 0, mip = 0) { Object.assign(this, { target, face, mip }) },
    getMRT() { return this.mrt },
    setMRT(value) { this.mrt = value },
    render(scene, camera) {
      this.calls.push({ scene, camera, target: this.target, mrt: this.mrt,
        auto: this.autoClear, xr: this.xr.enabled })
      if (this.fail === this.calls.length) throw Error('Interrupted draw')
    }
  }
}

for (const gpu of [false, true]) {
  const backend = gpu ? 'WebGPU' : 'WebGL2'
  test(backend + ' captures once, reuses HDR buffers, preserves state and releases only owned resources', async () => {
    const r = stub(gpu), lens = await createLens(r)
    const scene = new Scene(), view = camera(), caller = r.mrt
    const savedProjection = view.projectionMatrix.clone()
    lens.render(scene, view, settings)
    const calls = r.calls.splice(0)
    assert.equal(calls.filter(c => c.scene === scene).length, 1)
    assert.equal(calls[0].camera, view)
    assert.ok(calls.every(c => !c.xr && c.mrt === null))
    assert.ok(calls.slice(0, -1).every(c => c.auto))
    assert.equal(calls.at(-1).auto, false)
    assert.equal(calls.at(-1).target, null)
    const frame = calls[0].target
    assert.deepEqual([frame.width, frame.height], [501, 317])
    assert.equal(frame.texture.type, HalfFloatType)
    assert.equal(frame.depthTexture.type, FloatType)
    assert.equal(frame.depthTexture.isDepthTexture, true)
    const owned = new Set([frame])
    for (const { scene, target } of calls.slice(1)) {
      const { material, geometry } = scene.children[0]
      owned.add(material).add(geometry)
      assert.equal(!!material.isNodeMaterial, gpu)
      assert.equal(material.toneMapped, !target)
      assert.equal(material.depthWrite, false)
      if (!target) continue
      owned.add(target)
      assert.equal(target.depthBuffer, false)
      const mask = material.name.endsWith('footprint')
      assert.deepEqual([target.width, target.height], mask ? [13, 8] : [251, 159])
      if (!mask) assert.equal(target.texture.type, HalfFloatType)
    }
    const dst = new RenderTarget(1024, 512)
    r.setRenderTarget(dst, 2, 1)
    lens.render(scene, view, { ...settings, focus: 3.45 })
    assert.equal(r.calls[0].target, frame)
    assert.deepEqual([frame.width, frame.height], [512, 256])
    assert.equal(r.calls.at(-1).target, dst)
    r.calls.length = 0
    r.fail = 3
    assert.throws(() => lens.render(scene, view, settings), /Interrupted/)
    assert.equal(r.xr.enabled, true)
    assert.equal(r.autoClear, false)
    assert.equal(r.getMRT(), caller)
    assert.equal(r.getRenderTarget(), dst)
    assert.deepEqual([r.face, r.mip], [2, 1])
    assert.ok(view.projectionMatrix.equals(savedProjection))
    const disposed = new Set()
    for (const item of [...owned, dst]) item.addEventListener('dispose', () => {
      assert.ok(!disposed.has(item))
      disposed.add(item)
    })
    lens.dispose()
    lens.dispose()
    assert.equal(disposed.size, owned.size)
    assert.ok(!disposed.has(dst))
    assert.throws(() => lens.render(scene, view, settings), /disposed/)
    dst.dispose()
  })
}

test('closed pupil and zero radius bypass every offscreen pass', async () => {
  const r = stub(false), lens = await createLens(r)
  const scene = new Scene(), view = camera()
  for (const zero of [{ aperture: 0 }, { maxRadius: 0 }]) {
    lens.render(scene, view, { ...settings, ...zero })
    assert.equal(r.calls.length, 1)
    const call = r.calls.pop()
    assert.equal(call.scene, scene)
    assert.equal(call.camera, view)
    assert.equal(call.xr, true)
    assert.equal(call.target, null)
  }
  lens.dispose()
})
