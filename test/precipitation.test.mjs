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

const volume = { radius: 8, above: 5, below: 2.5 }

test('rain density grows just the rain field and remains bounded', () => {
  const normal = setup({ volume }), dense = setup({ volume, rainDensity: 3 })
  const a = normal.p.update(normal.camera, weather, 0), b = dense.p.update(dense.camera, weather, 0)
  assert.equal(b.budget.rain, a.budget.rain * 3)
  assert.equal(b.budget.snow, a.budget.snow)
  assert.equal(b.budget.impacts, a.budget.impacts)
  assert.ok(b.rain > a.rain * 2)
  assert.ok(b.impacts <= b.budget.impacts)
  normal.p.dispose()
  dense.p.dispose()
  for (const rainDensity of [0, -1, 6.01, NaN, Infinity]) assert.throws(() => setup({ rainDensity }))
})

test('a change of camera shutter alters the streak but preserves its leading edge', () => {
  const { camera, p } = setup({ volume, exposure: .004, dropDiameters: [.002, .002], snowDensity: 2 })
  const optics = { focus: 1, height: 1080, aperture: 0, maxRadius: 16 }
  const rain = p.group.children[3]
  p.update(camera, weather, 0, optics)
  const leading = m => [0, 1, 2].map(j => m[j + 12] - .5 * m[j + 4])
  const a = rain.instanceMatrix.array.slice(0, 16)
  p.update(camera, weather, 0, { ...optics, exposure: .012 })
  const b = rain.instanceMatrix.array
  assert.ok(rain.count > 30 && a[5] > 0)
  near(a[5] * 3, b[5])
  for (const [j, value] of leading(a).entries()) near(value, leading(b)[j])
  p.update(camera, weather, 0, optics)
  near(a[5], b[5])
  for (const exposure of [0, -1, NaN, Infinity]) {
    assert.throws(() => p.update(camera, weather, 0, { ...optics, exposure }), RangeError)
  }
  p.dispose()
})

test('paused particles use their own axial distance and pupil for blur', () => {
  const { camera, p } = setup({ quality: 'high', volume, exposure: .0046, ringAt: () => false })
  const optics = { focus: .471, height: 1080, aperture: 0, maxRadius: 28 }
  const [, , snow, rain] = p.group.children
  p.update(camera, weather, 0, optics)
  const sharp = rain.instanceMatrix.array.slice(), crisp = rain.geometry.attributes.color.array.slice()
  const cold = snow.instanceMatrix.array.slice()
  const { rain: count, rings } = p.update(camera, weather, 0, { ...optics, aperture: .014 })
  assert.equal(rings, 0)
  const back = camera.matrixWorld.elements
  const width = (m, j) => Math.hypot(m[j], m[j + 1], m[j + 2])
  let widened = 0
  for (let i = 0; i < count; i++) {
    const j = i * 16, m = rain.instanceMatrix.array
    const z = (back[12] - m[j + 12]) * back[8] + (back[13] - m[j + 13]) * back[9] +
      (back[14] - m[j + 14]) * back[10]
    const expected = Math.min(56 * z / (.5 * 1080 * camera.projectionMatrix.elements[5]), .014 * Math.abs(1 - z / .471))
    assert.ok(width(m, j) + .000001 >= Math.max(width(sharp, j), expected))
    assert.deepEqual(m.subarray(j + 12, j + 15), sharp.subarray(j + 12, j + 15))
    if (width(m, j) > width(sharp, j) + .00001) {
      widened++
      assert.ok(rain.geometry.attributes.color.getW(i) < crisp[4 * i + 3])
    }
  }
  assert.ok(widened > count * .9)
  assert.ok(width(snow.instanceMatrix.array, 16 * p.stats.powder) > width(cold, 16 * p.stats.powder))
  const soft = rain.material.map
  p.update(camera, weather, 0)
  assert.notEqual(rain.material.map, soft)
  let disposed = 0
  soft.addEventListener('dispose', () => disposed++)
  for (const bad of [{ focus: 0 }, { height: 0 }, { aperture: -.01 }, { maxRadius: NaN }]) {
    assert.throws(() => p.update(camera, weather, 0, { ...optics, ...bad }), RangeError)
  }
  p.dispose()
  assert.equal(disposed, 1)
})

test('local rain and snow fill the smaller volume with the same capacity and a shorter streak', () => {
  const { camera, p } = setup({ volume, exposure: .009 })
  const control = setup()
  const state = p.update(camera, weather, 0)
  control.p.update(camera, weather, 0)
  assert.equal(state.budget, control.p.stats.budget)
  assert.ok(state.snow > 30 && state.rain > 30)
  for (const mesh of p.group.children.slice(2)) {
    const rain = mesh === p.group.children[3]
    for (let i = rain ? 0 : state.powder; i < mesh.count; i++) {
      const m = mesh.instanceMatrix.array, j = 16 * i
      const x = m[j + 12] - (rain ? .5 * m[j + 4] : 0)
      const y = m[j + 13] - (rain ? .5 * m[j + 5] : 0)
      const z = m[j + 14] - (rain ? .5 * m[j + 6] : 0)
      assert.ok(Math.max(Math.abs(x), Math.abs(z)) <= 8 && y >= -.9 && y <= 6.6)
      if (rain) assert.ok(m[j + 5] >= 10.8 * .009 && m[j + 5] <= 19 * .009)
    }
  }
  p.dispose()
  control.p.dispose()
  for (const options of [{ volume: { above: 0 } }, { ringAt: 1 }, { exposure: NaN }, { exposure: 0 }]) {
    assert.throws(() => setup(options))
  }
})

test('a changing water boundary fits the full ring without affecting spray or snow', () => {
  let boundary = -Infinity, samples = 0
  const { camera, p } = setup({ volume, quality: 'high',
    ringAt(x, z) { samples++; return x + .5 * z < boundary } })
  const state = p.update(camera, weather, 0)
  const jets = state.splashes, flakes = state.snow, powder = state.powder
  assert.ok(jets > 0 && samples > 0 && state.rings === 0)
  boundary = Infinity
  p.update(camera, weather, 0)
  const all = state.rings
  assert.ok(all > 0)
  boundary = -1
  p.update(camera, weather, 0)
  assert.ok(state.rings > 0 && state.rings < all)
  const mesh = p.group.children[0]
  for (let i = 0; i < mesh.count; i++) {
    const m = mesh.instanceMatrix.array, j = 16 * i
    const radius = .5 * Math.hypot(m[j], m[j + 2])
    assert.ok(m[j + 12] + .5 * m[j + 14] + radius * Math.hypot(1, .5) < boundary)
  }
  assert.equal(state.splashes, jets)
  assert.equal(state.snow, flakes)
  assert.equal(state.powder, powder)
  p.dispose()
})

test('local contact budgets avoid a jet gap on startup and immediately after a teleport', () => {
  for (const fps of [25, 30, 60, 90, 120]) {
    const { camera, p } = setup({ volume, exposure: .009, quality: 'high',
      groundAt: () => 0, ringAt: () => false })
    const w = { rain: 1, windX: 4, windZ: -1, wetness: 1 }
    for (const x of [0, 60]) {
      camera.position.x = x
      for (let i = 0; i < .55 * fps; i++) {
        const state = p.update(camera, w, 1 / fps)
        assert.ok(state.rain > 40 && state.splashes > 0)
        assert.equal(state.rings, 0)
        assert.ok(state.impacts <= state.budget.impacts)
        const splash = p.group.children[1]
        for (let k = 0; k < splash.count; k++) {
          assert.ok(Math.abs(splash.instanceMatrix.array[16 * k + 12] - x) < 8.04)
        }
      }
    }
    p.dispose()
  }
})
