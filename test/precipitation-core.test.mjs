import test from 'node:test'
import assert from 'node:assert/strict'
import { createPrecipitationField, precipitationBudgets } from '../src/precipitation-core.js'
import { createLeafRunoff } from 'allweatherjs/runoff'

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

const volume = { radius: 8, above: 5, below: 2.5 }
const rates = [25, 30, 60, 90, 120]

test('default dimensions preserve the seeded field, contacts and sampling budget', () => {
  const options = { quality: 'low', seed: 571, groundAt: x => .016 * x, roofAt: x => x > 3 ? 2 : null }
  const a = createPrecipitationField(options)
  const b = createPrecipitationField({ ...options, volume: { radius: 13, above: 10, below: 6 } })
  for (let f = 0; f < 40; f++) {
    const here = { ...eye, x: .08 * f }
    a.update(here, mixed, .025)
    b.update(here, mixed, .025)
  }
  assert.deepEqual(a.stats, b.stats)
  assert.deepEqual(live(a), live(b))
  assert.deepEqual(a.rain.slots, b.rain.slots)
  assert.deepEqual(a.snow.slots, b.snow.slots)
  for (const volume of [null, [], 0, { below: 0 }, { above: NaN }, { radius: -1 }]) {
    assert.throws(() => createPrecipitationField({ volume }))
  }
  assert.throws(() => createPrecipitationField({ receiver: {} }), TypeError)
})

test('denser snowfall preserves the rain seed, impact budget and first flakes', () => {
  const options = { seed: 754, quality: 'low', volume }
  const a = createPrecipitationField(options)
  const b = createPrecipitationField({ ...options, snowDensity: 6 })
  const c = createPrecipitationField({ ...options, snowDensity: 1.33 })
  assert.equal(c.stats.budget.snow, Math.ceil(1.33 * a.stats.budget.snow))
  assert.equal(b.stats.budget.snow, 6 * a.stats.budget.snow)
  assert.equal(b.stats.budget.impacts, a.stats.budget.impacts)
  assert.equal(b.stats.budget.rain, a.stats.budget.rain)
  assert.ok(Object.isFrozen(b.stats.budget))
  const state = { snow: 1, season: 3, windX: -11, windZ: 5 }
  const high = { ...eye, y: 9 }
  for (const f of [a, b]) for (let i = 0; i < 4; i++) f.update(high, state, .02)
  assert.deepEqual(b.rain.slots, a.rain.slots)
  assert.deepEqual(b.snow.slots.slice(0, a.snow.count), a.snow.slots)
  assert.ok(b.stats.snow > a.stats.snow * 4)
  assert.equal(b.update(high, { snow: 0 }, 0).snow, 0)
  for (const snowDensity of [0, -1, 6.01, NaN, Infinity, '3', null]) {
    assert.throws(() => createPrecipitationField({ snowDensity }), RangeError)
  }
})

test('metric diameters drive both terminal speed and the contact radius', () => {
  const radii = []
  const receiver = { intercept(...args) { radii.push(args[6]); return false } }
  const f = createPrecipitationField({ quality: 'low', volume, receiver, dropDiameters: [.002, .002] })
  const rain = 1 / f.stats.budget.rain
  f.update(eye, { rain }, 0)
  const p = f.rain.slots[0]
  Object.assign(p, { x: 0, y: 1.1, z: 0, hidden: false })
  f.update(eye, { rain }, .02)
  assert.equal(p.diameter, .002)
  assert.ok(p.speed > 6.54 && p.speed < 6.56)
  close(p.y, 1.1 - p.speed * .02)
  assert.deepEqual(radii, [.001])
  for (const dropDiameters of [null, 1, [], [.002], [0, .003], [.005, .004], [.001, .007], [NaN, .003]]) {
    assert.throws(() => createPrecipitationField({ dropDiameters }), RangeError)
  }
})

test('the last partial fall before a vertical wrap leaves exactly one ground contact', () => {
  for (const fps of rates) {
    const f = createPrecipitationField({ quality: 'low', volume: { ...volume, below: eye.y + .01 } })
    const rain = 1 / f.stats.budget.rain
    f.update(eye, { rain }, 0)
    assert.equal(f.stats.impacts, 0)
    const p = f.rain.slots[0], cycle = p.cycle
    Object.assign(p, { x: .8, y: .04, z: 0, hidden: false })
    f.update(eye, { rain }, 1 / fps)
    assert.equal(p.cycle, cycle + 1)
    assert.equal(f.stats.impacts, 1)
    close(f.impacts[0].x, .8)
    close(f.impacts[0].age, 1 / fps - .04 / p.speed)
    assert.ok(p.y > 4)
  }
})

test('wind-driven drops cross the receiver exactly once at 25–120 FPS, even when full', () => {
  for (const fps of rates) {
    const leaf = { surface(u, v, p) { p.x = .08 * (u - .5); p.y = .21; p.z = .08 * (v - .5) } }
    const receiver = createLeafRunoff({ leaves: [leaf], capacity: 1, directRain: false })
    const f = createPrecipitationField({ quality: 'low', volume, receiver })
    const w = { rain: 1 / f.stats.budget.rain, windX: 9, windZ: -5 }
    f.update(eye, w, 0)
    const p = f.rain.slots[0]
    for (let i = 0; i < 2; i++) {
      receiver.update(w, 1 / fps)
      Object.assign(p, { x: -p.vx / (2 * fps), y: .21 + p.speed / (2 * fps), z: -p.vz / (2 * fps), hidden: false })
      f.update(eye, w, 1 / fps)
      assert.equal(f.stats.received, 1)
      assert.equal(f.stats.intercepted, 1)
      assert.equal(receiver.count, 1)
      assert.equal(receiver.stats.overflow, i)
      close(receiver.drops[0].u, .5)
      close(receiver.drops[0].v, .5)
      assert.ok(p.hidden && !p.alpha)
      f.update(eye, w, 1 / fps)
      assert.equal(f.stats.received + f.stats.impacts, 0)
    }
  }
})

test('receiver segments stop at terrain or eaves and never span a wrap, reset or pause', () => {
  const segments = []
  const receiver = { intercept(...args) { segments.push(args); return false } }
  let roof = null
  const f = createPrecipitationField({ quality: 'low', volume, receiver,
    groundAt: x => .02 * x, roofAt: () => roof })
  const w = { rain: 1 / f.stats.budget.rain, snow: .5, windX: 6 }
  f.update(eye, w, 0)
  f.update(eye, w, 0)
  const p = f.rain.slots[0]
  Object.assign(p, { x: 7.999, y: 3, z: 1, hidden: false })
  f.update(eye, w, .04)
  assert.equal(segments.length, 0)
  Object.assign(p, { x: .5, y: .21, z: 1, hidden: false })
  f.update(eye, w, .04)
  assert.equal(segments.length, 1)
  const [x0, y0, z0, x1, y1, z1, radius, end] = segments.pop()
  close(x0, .5)
  close(y0, .21)
  close(z0, 1)
  close(z1, 1)
  close(y1, .02 * x1)
  assert.ok(end > 0 && end < 1 && radius > 0)
  roof = .34
  Object.assign(p, { x: .5, y: .55, z: 1, hidden: false })
  f.update(eye, w, .04)
  assert.equal(segments.length, 1)
  close(segments.pop()[4], roof)
  Object.assign(p, { x: .5, y: .33, z: 1, hidden: false })
  f.update(eye, w, .04)
  f.update({ ...eye, z: 55 }, w, .04)
  f.update(eye, { ...w, time: 12 }, .04)
  f.update(eye, { ...w, time: 8 }, 0)
  assert.equal(segments.length, 0)
})
