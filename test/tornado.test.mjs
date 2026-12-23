import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PerspectiveCamera, Scene, Vector3 } from 'three'
import { createVortex } from '../src/weather.js'
import { column, debrisAt, windAt } from '../src/weather/vortex.js'
import { createTornado } from '../src/tornado.js'
import { airSize } from '../src/weather/solar-air.js'
import { volumeWidth } from '../src/clouds/noise.js'

const shape = {
  seed: 3, lean: { x: -90, z: -30 },
  path: [{ time: 0, x: 150, z: -600 }, { time: 5, x: 90, z: -520 }, { time: 12, x: 20, z: -470 }],
  life: [{ time: 0, wind: 26, radius: 30 }, { time: 5, wind: 64, radius: 34 }, { time: 12, wind: 84, radius: 44 }]
}
const fields = {
  daylight: new Uint8Array(4 * airSize.view * airSize.sun * airSize.back),
  noise: new Uint8Array(2 * volumeWidth ** 3).fill(128)
}
const renderer = { isWebGLRenderer: true }
const copy = value => JSON.parse(JSON.stringify(value))

test('any moment is independent of what was evaluated before', () => {
  const a = createVortex(shape), b = createVortex(shape)
  for (let i = 0; i < 300; i++) a.at(i / 30)
  assert.deepEqual(a.at(7.3), b.at(7.3))
  const late = debrisAt(a, 12, 11, a.at(11))
  debrisAt(a, 40, 2, a.at(2))
  assert.deepEqual(debrisAt(a, 12, 11, a.at(11)), late)
  assert.notEqual(createVortex({ ...shape, seed: 4 }).at(7.3).phase, a.at(7.3).phase)
})

test('the track passes its keys without a jump in position or velocity', () => {
  const v = createVortex(shape), e = 1e-4
  for (const key of shape.path) {
    const p = v.at(key.time)
    assert.ok(Math.abs(p.x - key.x) < 1e-9 && Math.abs(p.z - key.z) < 1e-9)
  }
  const speed = t => (v.at(t + e).x - v.at(t).x) / e
  assert.ok(Math.abs(speed(5) - speed(5 - e)) < .02)
  assert.equal(v.at(99).x, 20)
})

test('the funnel descends with wind and withdraws in dry air, the wind does not', () => {
  const tip = (wind, moisture = 1) => createVortex({ life: [{ time: 0, wind, moisture }] }).at(0).tip
  assert.ok(tip(25) > tip(35) && tip(35) > tip(42) && tip(25) < 307)
  assert.equal(tip(80), 0)
  const wet = createVortex({ life: [{ time: 0, moisture: 1 }] }), dry = createVortex({ life: [{ time: 0, moisture: .3 }] })
  assert.ok(dry.at(0).tip > wet.at(0).tip)
  assert.deepEqual(wet.wind(50, 10, 0, 0), dry.wind(50, 10, 0, 0))
})

test('wind turns counterclockwise, peaks at the radius and lowers the pressure inside', () => {
  const v = createVortex({ life: [{ time: 0, wind: 70, radius: 40 }] }), p = v.at(0)
  const c = column(p, 60), east = r => windAt(p, c.x + r, 60, c.z)
  assert.ok(east(c.radius).z < 0, 'east of the axis the air moves north, towards -Z')
  const swirl = r => Math.abs(east(r).z)
  assert.ok(swirl(c.radius) > swirl(c.radius * .6) && swirl(c.radius) > swirl(c.radius * 1.6))
  assert.ok(Math.abs(swirl(c.radius) - c.wind) < 1e-6)
  assert.ok(east(0).pressure < east(c.radius).pressure && east(c.radius).pressure < 0)
  assert.ok(Math.abs(windAt(p, 30, 0, 0).y) < 1e-9, 'no flow through the ground')
})

test('debris stays above ground, moves continuously and waits for strong wind', () => {
  const v = createVortex(shape)
  let live = 0
  for (let i = 0; i < 200; i++) {
    const a = { ...debrisAt(v, i, 9, v.at(9)) }, b = { ...debrisAt(v, i, 9.001, v.at(9.001)) }
    if (!a.live || !b.live) continue
    live++
    assert.ok(a.height >= 0)
    if (a.appear > 0 && b.appear > 0) assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < .5)
  }
  assert.ok(live > 150)
  const calm = createVortex({ life: [{ time: 0, wind: 20 }] })
  for (let i = 0; i < 100; i++) assert.equal(debrisAt(calm, i, 3, calm.at(3)).live, false)
})

test('rejects invalid input', () => {
  assert.throws(() => createVortex({ path: [] }), TypeError)
  assert.throws(() => createVortex({ path: [{ time: 1, x: 0, z: 0 }, { time: 1, x: 1, z: 0 }] }), RangeError)
  assert.throws(() => createVortex({ life: [{ time: 0, wind: 300 }] }), RangeError)
  assert.throws(() => createVortex({ groundAt: 3 }), TypeError)
  assert.throws(() => createVortex().at(NaN), TypeError)
})

test('covers the storm in view, works inside it and releases its meshes', async () => {
  const scene = new Scene(), camera = new PerspectiveCamera(50, 16 / 9, .1, 5000)
  const tornado = await createTornado({ scene, renderer, fields, debris: 80, ...shape })
  camera.position.set(0, 3, 30)
  camera.lookAt(20, 80, -470)
  tornado.setTime(12)
  tornado.update(camera)
  for (const height of [0, -1, NaN, Infinity]) {
    assert.throws(() => tornado.update(camera, null, { height }), RangeError)
  }
  const [cloud, pieces, caster, veil] = tornado.group.children
  // The shadow hull follows the axis from the cloud base to the ground.
  assert.ok(caster.castShadow && caster.visible && !caster.material.colorWrite)
  caster.geometry.computeBoundingBox()
  const { min, max } = caster.geometry.boundingBox
  assert.ok(Math.abs(min.y) < 1e-3 && Math.abs(max.y - 307) < 1e-3)
  assert.ok(min.x < 20 - 30 && max.x > 20 + 30)
  const u = cloud.material.uniforms
  assert.ok(cloud.visible && pieces.count > 20)
  for (const u_ of [u.planeCentre, u.planeX, u.planeY]) assert.ok(u_.value.toArray().every(Number.isFinite))
  // The foot and the upper rim project inside the drawn rectangle.
  const inside = point => {
    const d = new Vector3().subVectors(point, u.eye.value), n = new Vector3().crossVectors(u.planeX.value, u.planeY.value)
    const hit = d.multiplyScalar(new Vector3().subVectors(u.planeCentre.value, u.eye.value).dot(n) / d.dot(n))
      .add(u.eye.value).sub(u.planeCentre.value)
    return Math.abs(hit.dot(u.planeX.value) / u.planeX.value.lengthSq()) <= 1 &&
      Math.abs(hit.dot(u.planeY.value) / u.planeY.value.lengthSq()) <= 1
  }
  assert.ok(inside(new Vector3(20, .1, -470)) && inside(new Vector3(-70, 330, -500)))
  assert.ok(veil.castShadow && veil.visible && veil.material.alphaTest < .5)
  camera.position.set(22, 3, -470)
  tornado.update(camera)
  assert.ok(u.planeCentre.value.distanceTo(camera.position) < 1)
  const state = { windX: 1, windZ: 2, rain: .4 }, out = tornado.applyTo(state, { x: 60, y: 2, z: -470 })
  assert.deepEqual(state, { windX: 1, windZ: 2, rain: .4 })
  assert.ok(out.rain === .4 && Math.hypot(out.windX, out.windZ) > 20)
  const turning = tornado.applyTo(state, null, {})
  assert.equal(turning.windX, 1, 'without a position the wind stays as it is')
  assert.ok(turning.vortex.weight === 1 && turning.vortex.radius > 500 && turning.vortex.time === 12)
  assert.equal(state.vortex, undefined)
  tornado.dispose()
  tornado.dispose()
  assert.equal(scene.children.length, 0)
})

test('the shader repeats the constants of the column', () => {
  const js = readFileSync(new URL('../src/weather/vortex.js', import.meta.url), 'utf8')
  const gl = readFileSync(new URL('../src/tornado.js', import.meta.url), 'utf8')
  const flare = js.match(/const flare=([\d.]+)/)[1]
  assert.ok(gl.includes('const float flare=' + flare + ';'))
  for (const part of ['s*(.35+.65*s)', 's*(1.35-.5*s)', '3.1*s+.37*', '2.6*s-.29*', '1.7*']) {
    assert.ok(js.includes(part) && gl.includes(part), part)
  }
})

test('the shader avoids what the WGSL translation gets wrong', () => {
  const source = readFileSync(new URL('../src/tornado.js', import.meta.url), 'utf8')
  const glsl = source.match(/const volume = \/\* glsl \*\/`([\s\S]*?)`/)[1]
  // The r185 encoder drops the parentheses of a negated group.
  assert.doesNotMatch(glsl, /[(,=*/]\s*-\(/)
  assert.doesNotMatch(readFileSync(new URL('../src/clouds/density.js', import.meta.url), 'utf8'), /\batan\(/)
  // Reserved in WGSL but valid in GLSL.
  assert.doesNotMatch(glsl, /\b(?:float|int|vec[234])\s+(?:target|from|ref|move|self|type|use|with|module|match|resource)\b/)
})
