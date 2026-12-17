import test from 'node:test'
import assert from 'node:assert/strict'
import { MeshBasicMaterial, PerspectiveCamera, Scene } from 'three'
import { createPrecipitation, createWeather } from 'allweatherjs'
import { Batch, vec } from '../demo/botany.js'
import { gust } from '../demo/squall.js'
import { createSprig } from '../demo/woodland/sprig.js'
import { floorAt } from '../demo/woodland/stand.js'

function sprig() {
  const wood = new Batch(), scene = new Scene()
  wood.anchor = vec(-2.39, 1.14, -1.7)
  const subject = createSprig(scene, wood, new MeshBasicMaterial(), new MeshBasicMaterial(), floorAt, 'high')
  return { scene, ...subject }
}

test('chestnut roots stay on the stems and the collision surface follows the drawn triangles', () => {
  const { leaves, leaf, update, reset, sync, shells } = sprig()
  const weather = createWeather({ preset: 'clear' })
  const at = (u, v) => {
    const p = vec()
    leaves[0].surface(u, v, p)
    return p
  }
  update(weather.state, 0)
  const root = at(.5, 0), tip = at(.5, 1)
  weather.set({ speed: 32 }, { immediate: true })
  for (let frame = 0; frame < 36; frame++) {
    const s = weather.update(1 / 30)
    gust(s, 'autumn')
    update(s, 1 / 30)
    assert.deepEqual(at(.5, 0), root)
    const { position, uv } = leaf.geometry.attributes
    for (const k of [0, 1, 123, 488, 789, 1131]) {
      const i = leaf.geometry.index.getX(k)
      const point = at(uv.getX(i), uv.getY(i))
      assert.ok(point.distanceTo(vec().fromBufferAttribute(position, i)) < 1e-6)
    }
  }
  assert.ok(tip.distanceTo(at(.5, 1)) > .001)
  reset()
  sync()
  assert.equal(shells.visible, false)
  assert.equal(shells.geometry.instanceCount, 0)
})

test('intercepted rain, edge drips, a second blade and drying share one weather clock', () => {
  const { scene, sim, shells, update, sync } = sprig()
  const camera = new PerspectiveCamera(24.5, 16 / 9, .023, 40000)
  camera.position.set(.007, 1.383, 0)
  camera.rotation.x = -.017
  const weather = createWeather({ preset: 'rain', seed: 2885, hour: 16.65, north: 60, day: 236 })
  const rain = createPrecipitation({ scene, quality: 'medium', seed: 441, groundAt: floorAt,
    volume: { radius: 6.3, above: 4.15, below: 1.7 }, rainDensity: 4, dropDiameters: [.0011, .0032],
    receiver: sim, ringAt: () => false })
  const lens = { focus: .471, aperture: .0086, maxRadius: 32, height: 810, exposure: .0048 }
  const inFlight = new Set()
  let received = 0, caught = 0, perched = 0
  update(weather.state, 0)
  for (let frame = 0; frame < 120; frame++) {
    const dt = 1 / 30, s = weather.update(dt, camera.position)
    gust(s, null)
    update(s, dt)
    const stats = rain.update(camera, s, dt, lens)
    assert.equal(stats.rings, 0)
    received += stats.received
    sync()
    assert.equal(shells.geometry.instanceCount, sim.count)
    for (let i = 0; i < sim.count; i++) {
      const p = sim.drops[i]
      if (p.flying && p.source === 0) inFlight.add(p.id)
      if (!p.flying && inFlight.delete(p.id) && p.leaf === 8) caught++
      if (!p.flying && shells.geometry.attributes.bio.getZ(i) === 1) perched++
    }
  }
  assert.ok(received > 0 && perched > 0 && caught > 0)
  assert.equal(sim.stats.overflow, 0)
  const held = { ...sim.stats }
  update(weather.update(0), 0)
  assert.deepEqual(sim.stats, held)
  weather.set('clear', { immediate: true })
  for (let i = 0; i < 1600 && sim.count; i++) update(weather.update(.1), .1)
  sync()
  assert.ok(sim.stats.evaporated > 0)
  assert.equal(sim.count, 0)
  assert.equal(shells.visible, false)
  rain.dispose()
})
