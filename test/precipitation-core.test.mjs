import test from 'node:test'
import assert from 'node:assert/strict'
import { createPrecipitationField, precipitationBudgets } from '../src/precipitation-core.js'

const eye = { x: 0, y: 1.65, z: 0 }
const mixed = { rain: .84, snow: .65, wetness: 1, wind: .7, windX: 3, windZ: -2 }
const live = field => field.impacts.slice(0, field.stats.impacts)
const active = layer => layer.slots.slice(0, layer.count)
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' differs from ' + y)

test('seeded fields reproduce moving cameras, timeline seeks and jumps', () => {
  const options = { seed: -41, quality: 'low' }
  const a = createPrecipitationField(options), b = createPrecipitationField(options)
  const other = createPrecipitationField({ ...options, seed: -42 })
  for (let i = 0; i < 80; i++) {
    const here = { ...eye, x: i / 12, z: -i / 9 }
    const weather = { ...mixed, time: i / 60 }
    a.update(here, weather)
    b.update(here, weather)
    other.update(here, weather)
  }
  assert.deepEqual(a.rain.slots, b.rain.slots)
  assert.deepEqual(a.snow.slots, b.snow.slots)
  assert.deepEqual(live(a), live(b))
  assert.notEqual(a.rain.slots[0].x, other.rain.slots[0].x)
  for (const [x, y, time] of [[-900, 2, 1.35], [-900, 17, 1.36], [-899, 17, 0], [-899, 17, 64]]) {
    const expected = createPrecipitationField(options)
    for (const field of [a, expected]) field.update({ x, y, z: -6 }, { ...mixed, time })
    assert.deepEqual(active(a.rain), active(expected.rain))
    assert.deepEqual(active(a.snow), active(expected.snow))
    assert.deepEqual(live(a), live(expected))
  }
})

test('particle pools stay bounded and clear weather stops all sampling', () => {
  for (const [quality, budget] of Object.entries(precipitationBudgets)) {
    const f = createPrecipitationField({ quality, groundAt: () => 0, roofAt: () => null })
    const first = f.rain.slots[0], impacts = new Set(f.impacts)
    assert.equal(f.stats.budget, budget)
    assert.equal(f.stats.quality, quality)
    for (let i = 0; i < 12; i++) {
      const state = f.update(eye, { ...mixed, rain: 5, snow: 2, wind: 7 }, .07)
      assert.equal(state.rain <= budget.rain && state.rain > 0, true)
      assert.equal(state.snow <= budget.snow && state.snow > 0, true)
      assert.equal(state.impacts <= budget.impacts && state.impacts > 0, true)
      assert.equal(f.rain.count, budget.rain)
      assert.equal(f.snow.count, budget.snow)
      assert.equal(new Set(f.impacts).size, budget.impacts)
      assert.ok(f.impacts.every(hit => impacts.has(hit)))
    }
    assert.equal(f.rain.slots[0], first)
    f.update(eye, { rain: .5, snow: -.3 }, .02)
    assert.equal(f.rain.count, budget.rain / 2)
    assert.equal(f.snow.count, 0)
    for (let i = 0; i < 6; i++) f.update(eye, { season: 'winter' }, .1)
    assert.equal(f.stats.groundSamples + f.stats.roofSamples + f.stats.impacts, 0)
    assert.equal(f.stats.rain + f.stats.snow, 0)
  }
})

test('exponentially fading rain retires the final drop without stray splashes', () => {
  const f = createPrecipitationField({ groundAt: () => 0, roofAt: () => null })
  const rain = 1.5 / f.stats.budget.rain
  f.update(eye, { rain }, 0)
  Object.assign(f.rain.slots[0], { x: 2, y: 8, z: 0, hidden: false })
  Object.assign(f.rain.slots[1], { x: 2, y: .04, z: 0, hidden: false })
  f.update(eye, { rain }, .01)
  assert.equal(f.stats.impacts, 0)
  f.update(eye, { rain: 1e-10, snow: 1e-10 }, .01)
  assert.equal(f.rain.count + f.snow.count, 0)
  assert.equal(f.stats.roofSamples + f.stats.groundSamples, 0)
})

test('both layers flow downwind and a moving eye leaves nearby particles world-locked', () => {
  const f = createPrecipitationField()
  f.update(eye, mixed, .01)
  for (const sign of [1, -1]) {
    const sample = layer => layer.slots.find(p => p.alpha > 0 && p.y > 4 && Math.abs(p.x) < 10)
    const drop = sample(f.rain), flake = sample(f.snow)
    const previous = [{ ...drop }, { ...flake }]
    f.update({ ...eye, x: .6 }, { ...mixed, windX: sign * 2, windZ: -sign * 6 }, .02)
    for (const [i, p] of [drop, flake].entries()) {
      assert.equal(Math.sign(p.vx), sign)
      assert.equal(Math.sign(p.vz), -sign)
      close(p.x - previous[i].x, p.vx * .02)
      close(p.z - previous[i].z, p.vz * .02)
      close(p.y - previous[i].y, -p.speed * .02)
    }
    assert.ok(drop.speed > flake.speed * 5)
  }
})

test('moving roof edges occlude flakes and the full footprint of existing contacts', () => {
  let edge = -.28, samples = 0
  const groundAt = (x, z) => .025 * x - .04 * z
  const roofAt = x => { samples++; return x <= edge ? 3.8 : null }
  const f = createPrecipitationField({ groundAt, roofAt })
  for (let i = 0; i < 32; i++) {
    edge += .041
    samples = 0
    const state = f.update(eye, mixed, .02)
    assert.equal(state.roofSamples, samples)
    assert.ok(state.impacts > 0)
    for (const hit of live(f)) {
      assert.ok(hit.x - hit.margin - Math.abs(hit.dx) > edge)
      close(hit.y, groundAt(hit.x, hit.z))
      close(hit.slopeX, .025)
      close(hit.slopeZ, -.04)
    }
    for (const layer of [f.rain, f.snow]) {
      for (const p of active(layer)) if (p.alpha) {
        assert.ok(p.y > groundAt(p.x, p.z))
        if (p.x <= edge) assert.ok(p.y - (layer.snow ? .5 * p.size : 0) > 3.8)
      }
    }
  }
  edge = 50
  f.update(eye, mixed, 0)
  assert.equal(f.stats.impacts, 0)
  assert.ok(f.stats.intercepted > 0)
})

test('long steps intercept drops crossing a narrow overhang even if both endpoints are outside', () => {
  const f = createPrecipitationField({ roofAt: x => Math.abs(x) < .16 ? 4 : null })
  const weather = { rain: 1 / f.stats.budget.rain, windX: 10 }
  f.update(eye, weather, 0)
  const drop = f.rain.slots[0]
  Object.assign(drop, { x: -.42, y: 3.5, z: 0, hidden: false })
  f.update(eye, weather, .125)
  assert.ok(drop.x > .16 && drop.y > 0)
  assert.equal(f.stats.intercepted, 1)
  f.update(eye, weather, .14)
  assert.ok(drop.y < 0 && drop.hidden)
  assert.equal(f.stats.impacts, 0)
})

test('a contact spanning a step is discarded and season only controls powder lifetime', () => {
  const f = createPrecipitationField({ groundAt: x => x >= 0 ? 1 : 0 })
  f.update(eye, { rain: 1, snow: 1 }, .01)
  assert.ok(live(f).length > 0 && live(f).every(p => Math.abs(p.x) >= p.margin))
  const lives = season => {
    const field = createPrecipitationField()
    field.update(eye, { snow: 1, season }, 0)
    const hits = live(field)
    assert.ok(hits.length > 0 && hits.every(hit => hit.snow))
    return hits.map(hit => hit.life)
  }
  assert.deepEqual(lives('winter'), lives(3))
  assert.ok(lives('summer')[0] < lives(3)[0])
})

test('invalid inputs never silently populate the field with non-finite heights', () => {
  for (const options of [{ quality: 'toString' }, { seed: .5 }, { roofAt: 1 }, { groundAt: null }]) {
    assert.throws(() => createPrecipitationField(options))
  }
  for (const options of [{ groundAt: () => NaN }, { roofAt: () => undefined }]) {
    const field = createPrecipitationField(options)
    assert.throws(() => field.update(eye, mixed), TypeError)
  }
  const field = createPrecipitationField()
  assert.throws(() => field.update({}, mixed), TypeError)
  assert.throws(() => field.update(eye, { windX: Infinity }), TypeError)
  assert.throws(() => field.update(eye, { season: 4 }), RangeError)
})
