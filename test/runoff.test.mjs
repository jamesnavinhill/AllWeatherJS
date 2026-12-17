import test from 'node:test'
import assert from 'node:assert/strict'
import { createLeafRunoff } from '../src/runoff.js'

const wet = { leafWater: 1 }
const rain = { rain: 1, windX: 2, windZ: -1, leafWater: .9 }
const close = (x, y, e = 1e-10) => assert.ok(Math.abs(x - y) < e, x + ' differs from ' + y)
const active = s => s.drops.slice(0, s.count)
const snapshot = s => structuredClone([s.stats, active(s)])
const step = (s, n, weather = wet, dt = 1 / 60) => {
  for (let i = 0; i < n; i++) s.update(weather, dt)
}

function blade(options) {
  return {
    x: 0, y: .4, z: 0, tilt: 0, skew: 0, ...options,
    surface(u, v, out) {
      const length = (v - .5) * .16
      out.x = this.x + (u - .5) * .08 + this.skew * length
      out.y = this.y - this.tilt * length
      out.z = this.z + length
    }
  }
}

test('rain replays from a cold reset with the same storage and seed', () => {
  const leaves = [blade({ tilt: .4 }), blade({ y: .22, z: .08 })]
  const s = createLeafRunoff({ leaves, seed: -42 })
  const other = createLeafRunoff({ leaves, seed: -43 })
  const stats = s.stats, pool = new Set(s.drops)
  step(s, 100, rain, .05)
  step(other, 100, rain, .05)
  const first = snapshot(s)
  assert.notDeepEqual(first, snapshot(other))
  assert.ok(s.stats.dripped > 0)
  s.reset()
  assert.equal(s.stats, stats)
  assert.equal(s.count, 0)
  assert.ok(Object.values(stats).every(value => value === 0))
  step(s, 100, rain, .05)
  assert.deepEqual(snapshot(s), first)
  assert.ok(s.drops.every(p => pool.has(p)))
  assert.equal(new Set(s.drops).size, pool.size)
})

test('a pause skips every callback and a long frame consumes at most six steps', () => {
  let samples = 0
  const leaf = blade(), read = leaf.surface
  leaf.surface = function (...args) { samples++; read.apply(this, args) }
  const s = createLeafRunoff({ leaves: [leaf] })
  step(s, 10)
  assert.equal(samples, 0)
  s.reset()
  s.addDrop(0, .5, 1, .003)
  s.update(rain, .1)
  const before = snapshot(s), count = samples
  assert.equal(s.stats.flying, 1)
  leaf.y += .1
  assert.equal(s.update({ windX: -4 }, 0), s.stats)
  assert.deepEqual(snapshot(s), before)
  assert.equal(samples, count)
  leaf.y -= .1
  s.reset()
  s.addDrop(0, .5, 1, .003)
  s.update(rain, 15)
  close(s.stats.time, .1)
  assert.deepEqual(snapshot(s), before)
})

test('a static slope drains consistently at 10 and 60 host frames per second', () => {
  const leaves = [blade({ tilt: .4 })]
  const slow = createLeafRunoff({ leaves }), fast = createLeafRunoff({ leaves })
  step(slow, 75, rain, .1)
  step(fast, 450, rain)
  assert.ok(slow.stats.landed > 0)
  assert.deepEqual(slow.stats, fast.stats)
  for (let i = 0; i < slow.count; i++) {
    const a = slow.drops[i], b = fast.drops[i]
    assert.equal(a.id, b.id)
    for (const key of ['x', 'y', 'z', 'radius']) close(a[key], b[key])
  }
})

test('pinned drops follow live surfaces and their normals across physics substeps', () => {
  const leaf = blade({ tilt: .7 })
  const s = createLeafRunoff({ leaves: [leaf] })
  const p = s.addDrop(0, .4, .58, .0004)
  const x = p.x
  leaf.x += .01
  s.update(wet, .1)
  close(p.x, x + .01)
  close(p.vx, .1)
  close(p.u, .4)
  close(p.v, .58)
  assert.equal(p.speed, 0)
  leaf.tilt = -.2
  s.update(wet, 1 / 60)
  const contact = {}
  leaf.surface(p.u, p.v, contact)
  close(p.ny, 1 / Math.hypot(1, leaf.tilt))
  close(p.nz, p.ny * leaf.tilt)
  close(p.y, contact.y + .58 * p.radius * p.ny)
  close(p.z, contact.z + .58 * p.radius * p.nz)
})

test('downhill motion solves skewed tangents and reverses with the blade', () => {
  const leaf = blade({ tilt: .5, skew: .25 })
  const s = createLeafRunoff({ leaves: [leaf] })
  const p = s.addDrop(0, .5, .5, .002)
  step(s, 12)
  assert.ok(p.u < .5 && p.v > .5 && p.vy < 0 && p.vz > 0)
  close(p.x, 0)
  const z = p.z
  leaf.tilt *= -1
  step(s, 12)
  assert.ok(p.z < z && p.vz < 0)
  close(p.x, 0)
  step(s, 60)
  assert.equal(s.stats.dripped, 1)
})

test('narrow tips and locally collapsed parameter lines remain finite', () => {
  const s = createLeafRunoff({ leaves: [{
    surface(u, v, p) {
      p.x = .08 * (u - .5) * Math.sin(Math.PI * v)
      p.y = .3 - v * .06
      p.z = .15 * v
    }
  }, { surface(u, v, p) { p.x = p.z = 0; p.y = .1 } }] })
  s.addDrop(0, .5, .92, .0025)
  s.addDrop(1, .5, .5)
  step(s, 30)
  assert.ok(s.stats.dripped > 0)
  assert.equal(s.count, 1)
  assert.equal(s.drops[0].leaf, 1)
  assert.equal(s.drops[0].ny, 1)
})

test('coalescence conserves volume and follows each blade separately', () => {
  const s = createLeafRunoff({ leaves: [blade(), blade()] })
  const a = s.addDrop(0, .48, .5, .001)
  s.addDrop(0, .5, .5, .002)
  const b = s.addDrop(1, .5, .5, .001)
  step(s, 1)
  assert.equal(s.stats.merged, 1)
  assert.equal(s.count, 2)
  assert.deepEqual(active(s), [a, b])
  close(a.radius ** 3, 9e-9, 1e-18)
  close(a.u, (.48 + 8 * .5) / 9)
  close(a.y, .4 + .58 * a.radius)
  close(b.radius, .001)
})

test('live visibility limits new impacts and growth without discarding existing beads', () => {
  const leaf = blade({ visibility: 0, area: .025 })
  const s = createLeafRunoff({ leaves: [leaf] })
  const p = s.addDrop(0, .5, .5)
  step(s, 60, rain)
  assert.equal(s.stats.spawned, 1)
  close(p.radius, .001)
  leaf.visibility = .5
  step(s, 60, rain)
  assert.equal(s.stats.spawned, 7)
  assert.ok(p.radius > .001)
  leaf.visibility = 0
  step(s, 60, rain)
  assert.equal(s.stats.spawned, 7)
  assert.ok(s.count > 0)
})

test('saturated level and cupped blades drain excess water during sustained rain', () => {
  const trough = { surface(u, v, p) {
    p.x = .08 * u
    p.y = .4 + .072 * (v - .5) ** 2
    p.z = .16 * v
  } }
  for (const leaf of [blade(), trough]) {
    const s = createLeafRunoff({ leaves: [leaf] })
    let largest = 0
    for (let f = 0; f < 600; f++) {
      s.update({ rain: 1, leafWater: 1 }, .1)
      for (let i = 0; i < s.count; i++) largest = Math.max(largest, s.drops[i].radius)
    }
    assert.ok(largest < .007)
    assert.ok(s.stats.landed > 40)
    assert.ok(s.stats.merged > 0)
  }
})

test('wind controls rain interception and the growth of existing droplets', () => {
  const counts = []
  for (const windZ of [-6, 0, 6]) {
    const s = createLeafRunoff({ leaves: [blade({ tilt: 1 })] })
    const p = s.addDrop(0, .5, .5, .0003)
    step(s, 60, { rain: 1, windZ })
    counts.push([s.stats.spawned, p.radius])
  }
  for (let k = 0; k < 2; k++) {
    assert.ok(counts[0][k] > counts[1][k] && counts[1][k] > counts[2][k])
  }
  assert.equal(counts[2][0], 1)
  close(counts[2][1], .0003)
})

test('leafWater takes precedence over wetness and small beads evaporate first', () => {
  const s = createLeafRunoff({ leaves: [blade()] })
  const a = s.addDrop(0, .25, .5, .00045), b = s.addDrop(0, .75, .5, .001)
  step(s, 40, { wetness: 1 }, .1)
  step(s, 50, { leafWater: 1, wetness: 0 }, .1)
  close(a.radius, .00045)
  close(b.radius, .001)
  step(s, 90, { leafWater: 0, wetness: 1 }, .1)
  assert.equal(s.stats.evaporated, 1)
  assert.equal(s.count, 1)
  assert.equal(s.drops[0], b)
  close(b.radius ** 2, .001 ** 2 - 9 * 2.4e-8, 1e-17)
  step(s, 240, { windX: 7 }, .1)
  assert.equal(s.stats.evaporated, 2)
  assert.equal(s.count, 0)
})

test('flight hits the closest receiving leaf, even when it is sheltered and listed last', () => {
  const hits = []
  const leaves = [blade(), blade({ y: .199, z: .08 }), blade({ y: .2, z: .08, visibility: 0 })]
  const s = createLeafRunoff({ leaves, onImpact(p, index) { hits.push([index, { ...p }]) } })
  const p = s.addDrop(0, .5, 1, .002)
  step(s, 20)
  assert.equal(hits.length, 1)
  assert.equal(hits[0][0], 2)
  assert.ok(hits[0][1].vy < -1)
  assert.equal(s.stats.caught, 1)
  assert.equal(s.stats.landed, 0)
  assert.equal(p.leaf, 2)
  assert.equal(p.flying, false)
  close(p.u, .5)
  close(p.v, .5)
  close(p.y, .2 + p.radius * .58)
})

test('the sweep catches an upward moving receiver between successive frames', () => {
  const receiver = blade({ y: .05, z: .08 })
  const s = createLeafRunoff({ leaves: [blade(), receiver] })
  const p = s.addDrop(0, .5, 1, .002)
  step(s, 6)
  assert.ok(p.flying && p.y > .3 && p.y < .4)
  receiver.y = .405
  step(s, 1)
  assert.equal(p.leaf, 1)
  close(p.y, receiver.y + p.radius * .58)
  assert.equal(s.stats.caught, 1)
})

test('external rain follows moving leaves, grows existing beads and respects a full pool', () => {
  const leaf = blade({ x: -.15 })
  const s = createLeafRunoff({ leaves: [leaf], directRain: false, capacity: 1 })
  step(s, 120, rain)
  assert.equal(s.count, 0)
  leaf.x = .15
  step(s, 1, rain)
  assert.equal(s.intercept(0, .5, 0, 0, .3, 0, .001, .2), false)
  assert.equal(s.intercept(0, .5, 0, 0, .3, 0), true)
  const p = s.drops[0]
  close(p.x, .15)
  close(p.u, .5)
  close(p.v, .5)
  step(s, 1, rain)
  assert.ok(p.radius > .001)
  assert.equal(s.intercept(.15, .55, 0, .15, .25, 0), true)
  assert.equal(s.stats.overflow, 1)
  assert.equal(s.stats.spawned, 1)
  assert.equal(s.intercept(.15, .2, 0, .15, .55, 0), false)
  assert.equal(s.intercept(.15, .55, .1, .15, .25, .1), false)
  assert.equal(s.stats.overflow, 1)
})

test('external segments use the first genuine contact and share one patch bound per frame', () => {
  let samples = 0
  const lower = blade({ y: .16 }), read = lower.surface
  lower.surface = function (...args) { samples++; read.apply(this, args) }
  const s = createLeafRunoff({ leaves: [lower, blade({ y: .18 })], directRain: false })
  s.update(rain, .02)
  const initial = samples
  for (let i = 0; i < 2000; i++) assert.equal(s.intercept(2, 3, 3, 1, -3, 3), false)
  assert.equal(samples, initial)
  assert.equal(s.intercept(-.2, .38, 0, .2, -.02, 0, .0014), true)
  assert.equal(s.drops[0].leaf, 1)
  close(s.drops[0].radius, .0014)
  close(s.drops[0].u, .5)
  assert.throws(() => s.intercept(0, NaN, 0, 0, .1, 0), RangeError)
  assert.throws(() => s.intercept(0, .2, 0, 0, .1, 0, 0), RangeError)
  assert.throws(() => createLeafRunoff({ leaves: [], directRain: 1 }), TypeError)
})

test('a glancing rain segment resolves the curved surface inside a coarse collision cell', () => {
  const leaf = { surface(u, v, p) {
    p.x = .08 * (u - .5) + .004 * Math.sin(2 * Math.PI * v)
    p.y = .4 - .04 * v + .006 * Math.sin(4 * Math.PI * v + u)
    p.z = .16 * (v - .5) + .003 * Math.cos(Math.PI * u)
  } }
  const s = createLeafRunoff({ leaves: [leaf], directRain: false })
  const target = {}
  leaf.surface(.37, .43, target)
  const { x, y, z } = target
  assert.ok(s.intercept(x - .03, y + .09, z - .04, x + .03, y - .09, z + .04))
  const p = s.drops[0]
  close(p.x - .58 * p.radius * p.nx, x, 1e-6)
  close(p.y - .58 * p.radius * p.ny, y, 1e-6)
  close(p.z - .58 * p.radius * p.nz, z, 1e-6)
})

test('ground impacts follow wind, gravity and local terrain before the slot is recycled', () => {
  const groundAt = (x, z) => .066 + x * .2 - z * .5
  const hits = []
  const s = createLeafRunoff({ leaves: [blade()], capacity: 1, groundAt,
    onImpact(p, index) { hits.push([index, { ...p }]) } })
  const p = s.addDrop(0, .5, 1, .002)
  assert.equal(s.addDrop(0, .5, .8), null)
  assert.equal(s.stats.overflow, 1)
  step(s, 30, { ...wet, windX: 4, windZ: -2 })
  assert.equal(s.stats.landed, 1)
  assert.equal(s.count, 0)
  assert.equal(hits.length, 1)
  assert.equal(hits[0][0], -1)
  const q = hits[0][1]
  assert.ok(q.vy < -1 && q.x > 0 && q.z < .08 && q.leaf === -1)
  close(q.y, groundAt(q.x, q.z) + q.radius)
  assert.equal(s.addDrop(0, .5, .5), p)
  assert.notEqual(q.id, p.id)
})

test('flying drops expire after leaving a finite ground domain', () => {
  const s = createLeafRunoff({ leaves: [blade()], groundAt: () => null })
  s.addDrop(0, .5, 1, .002)
  step(s, 42, wet, .1)
  assert.equal(s.count, 0)
  assert.equal(s.stats.escaped, 1)
  assert.equal(s.stats.landed, 0)
})

test('a moving patch with 40 leaves respects its budget and accounts for every slot', () => {
  const leaves = Array.from({ length: 40 }, (_, i) =>
    blade({ x: (i % 5) * .1, z: .04 * Math.floor(i / 5), y: 1 - .09 * Math.floor(i / 5), tilt: .6 }))
  const s = createLeafRunoff({ leaves, capacity: 96 })
  const pool = new Set(s.drops)
  for (let f = 0; f < 160; f++) {
    for (let i = 0; i < leaves.length; i++) leaves[i].skew = .2 * Math.sin(.1 * f + i)
    const r = s.update(rain, 1 / 30)
    assert.ok(s.count <= 96)
    assert.equal(r.attached + r.flying, s.count)
    assert.equal(r.dripped, r.flying + r.caught + r.landed + r.escaped)
    assert.equal(r.spawned, s.count + r.merged + r.landed + r.evaporated + r.escaped)
    assert.equal(active(s).filter(p => p.flying).length, r.flying)
    assert.equal(new Set(active(s).map(p => p.id)).size, s.count)
    for (const p of active(s)) {
      assert.ok(pool.has(p) && p.radius > 0 && Number.isFinite(p.x + p.y + p.z + p.radius))
      close(Math.hypot(p.nx, p.ny, p.nz), 1)
    }
  }
  assert.ok(s.stats.overflow > 0)
  assert.ok(s.stats.caught > 0)
})

test('rejects invalid configuration, coordinates, weather and callbacks', () => {
  for (const options of [{}, { leaves: [{}] }, { leaves: [blade({ area: -1 })] },
    { leaves: [], seed: NaN }, { leaves: [], capacity: 0 }, { leaves: [], groundAt: 7 },
    { leaves: [], onImpact: 'invalid' }]) assert.throws(() => createLeafRunoff(options))
  const leaf = blade()
  const s = createLeafRunoff({ leaves: [leaf] })
  for (const args of [[-1, .2, .4], [0, -.2, .4], [0, .2, 1.1], [0, NaN, 1], [0, null, .3], [0, .2, .4, 0]]) {
    assert.throws(() => s.addDrop(...args), RangeError)
  }
  for (const dt of [-1, NaN, Infinity]) assert.throws(() => s.update(wet, dt), RangeError)
  for (const field of ['rain', 'leafWater', 'windX', 'windZ']) {
    assert.throws(() => s.update({ [field]: Infinity }, .1), TypeError)
    assert.throws(() => s.update({ [field]: true }, .1), TypeError)
  }
  leaf.visibility = NaN
  assert.throws(() => s.update(wet, .1), TypeError)
  leaf.visibility = 1
  leaf.surface = (u, v, p) => { p.x = p.y = 0 }
  assert.throws(() => s.addDrop(0, .5, .5), TypeError)
  leaf.surface = (u, v, p) => { p.x = p.y = 0; p.z = null }
  assert.throws(() => s.addDrop(0, .5, .5), TypeError)
  const invalid = createLeafRunoff({ leaves: [blade()], groundAt: () => NaN })
  invalid.addDrop(0, .5, 1, .003)
  assert.throws(() => invalid.update(wet, .1), TypeError)
})
