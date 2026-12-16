import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, PerspectiveCamera, Scene } from 'three'
import { createPrecipitation } from 'allweatherjs/precipitation'

const weather = { rain: 1, snow: 1, wetness: 1, windX: 3, windZ: -2, season: 3, time: 0 }
const slope = (x, z) => .06 * x - .02 * z
const near = (x, y) => assert.ok(Math.abs(x - y) < 2e-6, x + ' differs from ' + y)

function setup(options = {}) {
  const scene = new Scene()
  const camera = new PerspectiveCamera(63, 16 / 9, .07, 60)
  camera.position.set(0, 1.6, 0)
  camera.lookAt(0, .29, -5.7)
  const p = createPrecipitation({ scene, seed: 345, groundAt: slope, ...options })
  return { scene, camera, p }
}

test('one visible instance range per layer, no shadow casters or depth writes', () => {
  const { scene, camera, p } = setup()
  const state = p.update(camera, weather, .02)
  assert.equal(state, p.stats)
  assert.equal(state.quality, 'medium')
  assert.equal(scene.children[0], p.group)
  assert.equal(state.draws, 4)
  const counts = [state.rings, state.splashes, state.snow + state.powder, state.rain]
  for (const [i, mesh] of p.group.children.entries()) {
    assert.ok(mesh.isInstancedMesh && mesh.visible)
    assert.equal(mesh.count, counts[i])
    assert.equal(mesh.castShadow || mesh.receiveShadow || mesh.material.depthWrite, false)
    assert.ok(mesh.material.transparent && mesh.material.forceSinglePass && mesh.material.map.isDataTexture)
    assert.equal(mesh.geometry.index.count, 6)
    for (const attr of [mesh.instanceMatrix, mesh.geometry.attributes.color]) {
      assert.equal(attr.isInstancedBufferAttribute, true)
      const count = mesh.count * attr.itemSize
      assert.deepEqual(attr.updateRanges, [{ start: 0, count }])
      assert.ok(attr.array.subarray(0, count).every(Number.isFinite))
    }
    for (let j = 0; j < mesh.count; j++) {
      const opacity = mesh.geometry.attributes.color.getW(j)
      assert.ok(opacity > 0 && opacity <= 1)
      assert.equal(mesh.instanceMatrix.array[j * 16 + 15], 1)
    }
  }
  p.dispose()
})

test('rain streaks point into the flow and ring axes lie on the actual slope', () => {
  const { camera, p } = setup()
  p.update(camera, weather, 0)
  const [ring, , , rain] = p.group.children
  assert.ok(rain.count > 30 && ring.count > 5)
  for (let i = 0; i < rain.count; i++) {
    const m = rain.instanceMatrix.array, j = 16 * i
    // The local positive Y axis points from the descending tip to its tail.
    assert.ok(m[j + 4] < 0 && m[j + 5] > 0 && m[j + 6] > 0)
    near(m[j + 4] / m[j + 6], weather.windX / weather.windZ)
    assert.ok(m[j + 13] - .5 * m[j + 5] >
      slope(m[j + 12] - .5 * m[j + 4], m[j + 14] - .5 * m[j + 6]))
  }
  for (let i = 0; i < ring.count; i++) {
    const m = ring.instanceMatrix.array, j = 16 * i
    near(m[j + 13], slope(m[j + 12], m[j + 14]) + .012)
    near(m[j + 1], slope(m[j], m[j + 2]))
    near(m[j + 5], slope(m[j + 4], m[j + 6]))
  }
  p.dispose()
})

test('dry surfaces, wet ground, snow and shelter use distinct responses', () => {
  let roof = false
  const { camera, p } = setup({ roofAt: () => roof ? 17 : null })
  const state = p.update(camera, { ...weather, time: 9, snow: 0, wetness: 0 }, .02)
  assert.ok(state.splashes > 0 && state.rain > 0)
  assert.equal(state.rings + state.powder + state.snow, 0)
  assert.equal(state.draws, 2)
  p.update(camera, { ...weather, time: 24, rain: 0, wetness: 0 }, .02)
  assert.ok(state.powder > 0 && state.snow > 0)
  assert.equal(state.rings + state.splashes + state.rain, 0)
  assert.equal(state.draws, 1)
  p.update(camera, { ...weather, time: 50, snow: 0 }, .02)
  assert.ok(state.rings > 0 && state.splashes > 0)
  assert.equal(state.draws, 3)
  roof = true
  p.update(camera, { ...weather, time: 50.03 }, .03)
  assert.equal(state.draws + state.impacts, 0)
  assert.ok(p.group.children.every(mesh => !mesh.visible && mesh.count === 0))
  const versions = p.group.children.map(mesh => mesh.instanceMatrix.version)
  p.update(camera, {}, .12)
  assert.deepEqual(p.group.children.map(mesh => mesh.instanceMatrix.version), versions)
  p.dispose()
})

test('parented cameras update in world space with no dependency on a prior render', () => {
  const options = { groundAt: () => 0 }
  const a = setup(options), b = setup(options)
  const rig = new Group()
  rig.add(a.camera)
  rig.position.set(61, .65, -2)
  b.camera.position.add(rig.position)
  for (const { p, camera } of [a, b]) p.update(camera, weather, .02)
  assert.deepEqual(a.p.stats, b.p.stats)
  assert.ok(a.p.stats.rain > 0)
  for (const [i, mesh] of a.p.group.children.entries()) {
    const other = b.p.group.children[i].instanceMatrix.array
    // Multiplication by the parent matrix can change the sign of zero.
    assert.ok(mesh.instanceMatrix.array.every((value, j) => value === other[j]))
  }
  rig.position.x = -760
  a.p.update(a.camera, weather, 0)
  const mesh = a.p.group.children[3]
  assert.ok(mesh.count > 0)
  for (let i = 0; i < mesh.count; i++) {
    assert.ok(Math.abs(mesh.instanceMatrix.array[16 * i + 12] - rig.position.x) < 18)
  }
  a.p.dispose()
  b.p.dispose()
})

test('idempotent disposal releases only the owned resources and stops updates', () => {
  assert.throws(() => createPrecipitation(), TypeError)
  const { scene, camera, p } = setup()
  assert.throws(() => p.update({}, weather, 0), TypeError)
  const sibling = new Group()
  scene.add(sibling)
  p.update(camera, weather, .02)
  const released = []
  for (const mesh of p.group.children) {
    for (const item of [mesh, mesh.material, mesh.material.map, mesh.geometry]) {
      item.addEventListener('dispose', () => released.push(item))
    }
  }
  p.dispose()
  p.dispose()
  assert.equal(p.update(camera, weather, .02).draws, 0)
  assert.equal(released.length, 16)
  assert.equal(new Set(released).size, 16)
  assert.equal(p.group.parent, null)
  assert.equal(p.group.children.length, 0)
  assert.deepEqual(scene.children, [sibling])
})
