import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, PerspectiveCamera, Scene, Vector3 } from 'three'
import { createLightning } from '../src/lightning.js'
import { buildChannel } from '../src/weather/channel.js'
import { createWeather, createStormFront } from '../src/weather.js'

const flash = { id: 7, x: 42, y: 520, z: -31, time: 1.2, strength: .84 }
const state = (bolt, overrides = {}) => ({
  time: 1.2,
  charge: .7,
  flash: { ...flash },
  passage: { bolt },
  ...overrides
})

function make(seed = 17, groundAt = () => 12, scene = new Scene()) {
  const effect = createLightning({ scene, seed, groundAt })
  const camera = new PerspectiveCamera(60, 1, .1, 2000)
  return { scene, effect, camera }
}

function geometrySnapshot(mesh) {
  const { geometry } = mesh
  const vertexCount = geometry.drawRange.count / 6 * 4
  const componentCount = vertexCount * 3
  return {
    indices: geometry.index.array.slice(0, geometry.drawRange.count),
    positions: geometry.attributes.position.array.slice(0, componentCount),
    colors: geometry.attributes.color.array.slice(0, componentCount),
    bounds: geometry.boundingSphere.clone()
  }
}

test('requires a scene and a valid deterministic seed', () => {
  assert.throws(() => createLightning(), TypeError)
  assert.throws(() => createLightning({ scene: new Scene(), seed: 1.5 }), TypeError)
  assert.throws(() => createLightning({ scene: new Scene(), groundAt: 12 }), TypeError)
})

test('stays dormant without an active passage bolt and attaches directly to the scene', () => {
  const { scene, effect, camera } = make()
  assert.equal(effect.group.parent, scene)
  assert.equal(effect.group.visible, false)
  assert.equal(effect.group.children.length, 1)
  const before = effect.group.children.map(mesh => mesh.geometry.attributes.position.version)

  effect.update(camera, state(0))
  effect.update(camera, { time: 1.2, flash: { ...flash }, charge: 1 })

  assert.equal(effect.visible, false)
  assert.deepEqual(effect.group.children.map(mesh => mesh.geometry.drawRange.count), [0])
  assert.deepEqual(effect.group.children.map(mesh => mesh.geometry.attributes.position.version), before)
  effect.dispose()
})

test('builds a finite, bounded cloud-to-ground bolt with a narrow core and halo', () => {
  let samples = 0
  const { scene, effect, camera } = make(17, (x, z) => {
    samples++
    assert.ok(Number.isFinite(x) && Number.isFinite(z))
    return 12
  })
  effect.update(camera, state(.75))
  assert.equal(effect.visible, true)
  assert.equal(effect.eventId, flash.id)
  assert.equal(samples, 1)

  const [core] = effect.group.children
  assert.ok(core.geometry.drawRange.count > 46 * 36 * 2)
  assert.equal(core.material.depthTest, true)
  assert.equal(core.material.fog, false)
  const colour = core.geometry.attributes.color
  const trunk = buildChannel(flash, 17, 12).filter(s => s.level === 0)
  let exposed = 0
  for (let i = 0; i < trunk.length; i++) {
    const channel = colour.getX(i * 8), halo = colour.getX(i * 8 + 4)
    if (!channel) { assert.equal(halo, 0); continue }
    assert.ok(channel > halo && halo > 0, 'each exposed channel segment has a dimmer halo')
    exposed++
  }
  assert.ok(exposed > trunk.length * .65 && exposed < trunk.length)
  for (const mesh of effect.group.children) {
    const snapshot = geometrySnapshot(mesh)
    const positions = snapshot.positions
    assert.ok(positions.length > 0)
    assert.ok([...positions].every(Number.isFinite))
    const ys = []
    for (let i = 1; i < positions.length; i += 3) ys.push(positions[i])
    assert.ok(Math.max(...ys) > flash.y - 1)
    assert.ok(Math.min(...ys) < 13)
    for (let i = 0; i < positions.length; i += 3) {
      assert.ok(snapshot.bounds.center.distanceTo({ x: positions[i], y: positions[i + 1], z: positions[i + 2] })
        <= snapshot.bounds.radius + .001)
    }
  }
  assert.ok(core.geometry.drawRange.count <= core.geometry.index.count)
  effect.dispose()
  assert.equal(scene.children.length, 0)
})

test('is deterministic per seed and event, independent of camera motion', () => {
  const a = make(99), b = make(99), c = make(100)
  for (const instance of [a, b, c]) instance.effect.update(instance.camera, state(1))
  const sameA = a.effect.group.children.map(geometrySnapshot)
  const sameB = b.effect.group.children.map(geometrySnapshot)
  const otherSeed = c.effect.group.children.map(geometrySnapshot)
  assert.deepEqual(sameA.map(item => [item.indices, item.positions]), sameB.map(item => [item.indices, item.positions]))
  assert.notDeepEqual(sameA[0].positions, otherSeed[0].positions)

  a.camera.position.set(120, 35, -80)
  a.camera.rotation.set(.4, 1.2, -.2)
  a.camera.updateMatrixWorld(true)
  a.effect.update(a.camera, state(.8))
  assert.deepEqual(a.effect.group.children.map(geometrySnapshot).map(item => item.positions),
    sameA.map(item => item.positions))
  for (const instance of [a, b, c]) instance.effect.dispose()
})

test('rebuilds only for a new event and releases scene and GPU resources on dispose', () => {
  const { scene, effect, camera } = make(22)
  let geometryDisposals = 0, materialDisposals = 0
  effect.update(camera, state(1))
  const reusedGeometry = effect.group.children[0].geometry
  const first = geometrySnapshot(effect.group.children[0]).positions
  for (const mesh of effect.group.children) {
    mesh.geometry.addEventListener('dispose', () => geometryDisposals++)
    mesh.material.addEventListener('dispose', () => materialDisposals++)
  }

  effect.update(camera, state(0))
  assert.equal(effect.visible, false)
  effect.update(camera, state(1, { flash: { ...flash, id: 8 } }))
  assert.equal(effect.eventId, 8)
  assert.notDeepEqual(geometrySnapshot(effect.group.children[0]).positions, first)
  assert.equal(effect.group.children[0].geometry, reusedGeometry)

  effect.dispose()
  effect.dispose()
  assert.equal(scene.children.length, 0)
  assert.equal(geometryDisposals, 1)
  assert.equal(materialDisposals, 1)
  assert.equal(effect.group.children.length, 0)
})

test('works when attached to a transformed group within the scene', () => {
  const scene = new Scene()
  const parent = new Group()
  parent.position.set(30, 2, -14)
  parent.rotation.y = Math.PI / 3
  scene.add(parent)
  const { effect, camera } = make(5, () => 8, parent)
  effect.update(camera, state(1))
  const positions = geometrySnapshot(effect.group.children[0]).positions
  assert.ok([...positions].every(Number.isFinite))
  const world = effect.group.children[0].geometry.attributes.position
  const root = effect.group
  root.updateWorldMatrix(true, false)
  const firstVertex = root.localToWorld(new Vector3(world.array[0], world.array[1], world.array[2]))
  assert.ok(Number.isFinite(firstVertex.x))
  effect.dispose()
})

test('a descending leader and both returns update radiance on the same buffers', () => {
  const front = createStormFront({ seed: 2026 })
  const w = createWeather({ stormFront: front })
  const { effect, camera } = make(1950)
  const drawAt = age => effect.update(camera, w.update(front.events[1].time + age - w.state.time))
  drawAt(-.052)
  assert.equal(effect.visible, true)
  const { position, color } = effect.group.children[0].geometry.attributes
  const revision = position.version, initial = color.version
  for (const age of [.018, .147, .39]) {
    drawAt(age)
    assert.equal(effect.eventId, 2)
    assert.equal(position.version, revision)
    assert.ok(color.version > initial)
    assert.equal(effect.visible, true)
  }
  drawAt(1.3)
  assert.equal(effect.visible, false)
  assert.ok(w.state.charge > 0)
  effect.dispose()
})
