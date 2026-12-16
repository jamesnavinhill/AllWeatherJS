import test from 'node:test'
import assert from 'node:assert/strict'
import { Color, Group, Matrix4, PerspectiveCamera, Vector2, Vector3, WebGPUCoordinateSystem } from 'three'
import { createSkyLens } from '../src/clouds/lens.js'
import { createSkyHistory } from '../src/clouds/history.js'

const v = (x, y, z) => new Vector3(x, y, z)
const input = value => ({ value })
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' differs from ' + y)
const screen = (x, y, u) => v(x * u.aspect.value * u.tanFov.value, y * u.tanFov.value, -1)
const unproject = (x, y, projection) => v(x, y, .5).applyMatrix4(projection.clone().invert()).normalize()

function inputs() {
  const u = {
    cameraBasis: input(new Matrix4()), skyAxis: input(v(0, 1, 0)), origin: input(v()),
    pixelSize: input(new Vector2()), offset: input(new Vector2()), flow: input(v()),
    horizonColor: input(new Color()), sunDir: input(v(.8, .6, 0)), lightMix: input(new Vector2(1, 0)),
    cloudNoise: input({}), weatherFieldMap: input({})
  }
  for (const key of ['aspect', 'tanFov', 'heightASL', 'clock', 'mode', 'night', 'sunset',
    'rainfall', 'snowfall', 'rainFront', 'haze', 'charge', 'cloud', 'airSpeed', 'jitter']) {
    u[key] = input(0)
  }
  return u
}

function rig(pitch, scale, crop) {
  const camera = new PerspectiveCamera(62, 16 / 9, .1, 3500)
  const parent = new Group()
  parent.rotation.y = .63
  parent.scale.fromArray(scale)
  parent.position.set(1, 3, -9)
  parent.add(camera)
  camera.position.set(1, .6, 1)
  camera.rotation.set(pitch, .24, .1)
  camera.zoom = 1.27
  if (crop) {
    camera.filmOffset = 1
    camera.setViewOffset(1280, 720, 122, 179, 900, 453)
    if (crop === 'skew') {
      camera.projectionMatrix.elements[4] = .08
      camera.projectionMatrix.elements[1] = -.013
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    }
  } else camera.updateProjectionMatrix()
  camera.updateWorldMatrix(true, false)
  return camera
}

test('screen, reflection and star directions match Three unprojection across a scaled rig', () => {
  const lens = createSkyLens(), u = inputs()
  for (const scale of [[1, 1, 1], [1.4, 1.4, 1.4], [1.3, 2.1, 1.7]]) {
    for (const crop of [false, true, 'skew']) for (const pitch of [.44, -.44]) {
      const camera = rig(pitch, scale, crop)
      const original = camera.projectionMatrix.clone()
      const world = camera.matrixWorldInverse.clone().invert()
      lens.aim(camera, u)
      assert.deepEqual(camera.projectionMatrix, original)
      for (const x of [-.7, 0, .8]) for (const y of [-.6, 0, .8]) {
        const viewRay = unproject(x, y, original)
        const expected = viewRay.clone().transformDirection(world)
        const coord = screen(x, y, u).applyMatrix3(lens.screen.value)
        const real = viewRay.applyMatrix3(lens.projection.value)
        close(coord.x / coord.z, real.x / real.z)
        close(coord.y / coord.z, real.y / real.z)
        const traced = screen(2 * coord.x / coord.z - 1, 2 * coord.y / coord.z - 1, u)
          .transformDirection(u.cameraBasis.value)
        close(traced.distanceTo(expected), 0)
        if (lens.correctView.value) {
          const stars = coord.clone().applyMatrix3(lens.skyToWorld.value).normalize()
          close(stars.distanceTo(expected), 0)
        }
        if (pitch < 0) {
          const reflected = expected.clone().reflect(v(0, 1, 0)).transformDirection(camera.matrixWorldInverse)
            .applyMatrix3(lens.projection.value)
          close(reflected.x / reflected.z, .5 + x * .5)
          close(reflected.y / reflected.z, .5 - y * .5)
        }
      }
    }
  }
})

test('history projects a moving three-dimensional point into the previous off-axis lens', () => {
  for (const scale of [[1, 1, 1], [1.4, 1.4, 1.4], [1.3, 2.1, 1.7]]) for (const pitch of [.36, -.36]) {
    const lens = createSkyLens(), history = createSkyHistory(), u = inputs()
    const camera = rig(pitch, scale, true)
    const frame = () => {
      camera.updateWorldMatrix(true, false)
      u.origin.value.setFromMatrixPosition(camera.matrixWorld)
      u.heightASL.value = u.origin.value.y
      const view = lens.aim(camera, u)
      const result = history.prepare(view, u, 321, 217, 1)
      history.save(view, u, 1)
      return { result, view }
    }
    const first = frame()
    assert.equal(first.result, 'first')
    const oldProjection = first.view.projectionMatrix.clone()
    const oldView = first.view.matrixWorldInverse.clone()
    camera.near = .02
    camera.far = 140
    camera.coordinateSystem = WebGPUCoordinateSystem
    camera.updateProjectionMatrix()
    assert.equal(frame().result, 'hold')
    camera.position.x += .07
    camera.rotation.y += .02
    camera.view.offsetX += 4
    camera.view.offsetY -= 6
    camera.zoom += .025
    camera.fov += 1
    camera.updateProjectionMatrix()
    u.flow.value.set(.2, 0, -.13)
    u.clock.value += .03
    const { result, view } = frame()
    assert.equal(result, 'motion')
    assert.deepEqual(history.stats.traced, [161, 109])
    const { toPrevious, moved, oldLens, oldOffset, previousBasis, scaledView } = history.resolve
    const shift = oldOffset.value
    for (const x of [-.5, 0, .5]) for (const y of [-.48, 0, .48]) {
      const expected = unproject(x, y, view.projectionMatrix).transformDirection(view.matrixWorld)
        .multiplyScalar(260).add(u.origin.value).add(u.flow.value)
        .applyMatrix4(oldView).applyMatrix4(oldProjection)
      const prior = v(x, y, -1).applyMatrix3(toPrevious.value).normalize()
      if (scaledView.value) prior.divideScalar(prior.clone().applyMatrix3(previousBasis.value).length())
      prior.multiplyScalar(260).add(moved.value)
      close(.5 + (oldLens.value.x * prior.x + shift.z * prior.y) / -prior.z - shift.x, .5 + .5 * expected.x)
      close(.5 + (oldLens.value.y * prior.y + shift.w * prior.x) / -prior.z - shift.y, .5 + .5 * expected.y)
    }
    camera.view.offsetX += 200
    camera.updateProjectionMatrix()
    u.clock.value += .03
    assert.equal(frame().result, 'first')
  }
})
