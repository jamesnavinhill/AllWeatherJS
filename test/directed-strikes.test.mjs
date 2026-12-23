import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Scene } from 'three'
import { createStrikeTimeline } from '../src/weather.js'
import { createDirectedStrikes } from '../src/directed-strikes.js'

const strikes = [
  { time: 1, seed: 4, ground: true, start: { x: -40, y: 340, z: -300 }, end: { x: 5, y: 2, z: -90 } },
  { time: 2, seed: 9, strength: .6, start: { x: 200, y: 330, z: -300 }, via: [{ x: 3, y: 3, z: 2 }], end: { x: 9, y: 1, z: 30 } }
]
const copy = value => JSON.parse(JSON.stringify(value))

test('evaluates any moment directly, in any order and at a zero step', () => {
  const a = createStrikeTimeline({ strikes }), b = createStrikeTimeline({ strikes })
  for (let i = 0; i < 90; i++) a.setTime(i / 30)
  a.setTime(2.05)
  const first = copy(a.setTime(2.05))
  assert.deepEqual(copy(b.setTime(2.05)), first)
  a.setTime(0)
  assert.deepEqual(copy(a.setTime(2.05)), first)
  assert.deepEqual(a.channels, b.channels)
  assert.notDeepEqual(createStrikeTimeline({ strikes: [{ ...strikes[0], seed: 5 }] }).channels[0], a.channels[0])
})

test('one ignition frame, a short discharge and a monotonic afterglow', () => {
  const timeline = createStrikeTimeline({ strikes })
  const at = frame => timeline.sample(1 + frame / 30, 0, {})
  assert.equal(at(-2).active, false)
  assert.ok(at(-1).active && at(-1).intensity > 0 && at(-1).intensity < .05)
  assert.equal(at(0).intensity, 1)
  let frames = 0, previous = Infinity
  for (let f = 0; f < 30; f++) {
    const { active, returnStroke } = at(f)
    assert.ok(returnStroke <= previous, 'no flicker')
    previous = returnStroke
    if (active) frames++
  }
  // 4 to 5 frames of discharge and 8 to 14 of afterglow at 30 fps.
  assert.ok(frames >= 12 && frames <= 18, `${frames} frames`)
  assert.equal(at(frames).intensity, 0)
  assert.ok(timeline.sample(2, 1, {}).intensity <= .6)
})

test('the trunk joins start, waypoints and end and forks stay attached above ground', () => {
  const { channels, closest } = createStrikeTimeline({ strikes })
  for (const [i, { paths }] of channels.entries()) {
    const [trunk, ...rest] = paths
    assert.deepEqual(trunk.points[0], strikes[i].start)
    assert.deepEqual(trunk.points.at(-1), strikes[i].end)
    assert.ok(trunk.thick.at(-1) < trunk.thick[0])
    assert.equal(rest.filter(p => p.level === 1).length, 5)
    const known = new Set(trunk.points)
    for (const path of rest) {
      if (path.level < 3) assert.ok(known.has(path.points[0]), 'detached fork')
      path.points.forEach(p => known.add(p))
      assert.ok(path.thick.at(-1) < path.thick[0])
      for (const p of path.points) assert.ok([p.x, p.y, p.z].every(Number.isFinite) && p.y >= strikes[i].end.y)
    }
  }
  assert.ok(closest(1, strikes[1].via[0]).distance < 1e-9)
})

test('a waypoint trunk always advances and tightens towards the waypoint', () => {
  for (let seed = 0; seed < 20; seed++) {
    const via = { x: 3, y: 3, z: 2 }, start = strikes[1].start
    const { channels } = createStrikeTimeline({ strikes: [{ ...strikes[1], seed }] })
    const { points } = channels[0].paths[0], last = points.findIndex(p => p.x === via.x && p.y === via.y && p.z === via.z)
    assert.ok(last > 20)
    const d = ['x', 'y', 'z'].map(k => via[k] - start[k]), length = Math.hypot(...d)
    let previous = -1
    for (const p of points.slice(0, last + 1)) {
      const v = [p.x - start.x, p.y - start.y, p.z - start.z]
      const s = v.reduce((sum, c, i) => sum + c * d[i] / length, 0)
      assert.ok(s > previous, 'the trunk doubles back')
      previous = s
      const off = Math.hypot(...v.map((c, i) => c - s * d[i] / length))
      assert.ok(off <= .121 + .11 * (length - s), `${off} m from the line`)
    }
  }
})

test('placed branches stay in their height range and leave the rest unchanged', () => {
  const branches = [{ height: [20, 60], bearing: 90, spread: 40 }, { height: [40, 90], strength: .5 }]
  const [plain] = createStrikeTimeline({ strikes }).channels
  const [{ paths }] = createStrikeTimeline({ strikes: [{ ...strikes[0], branches }] }).channels
  assert.deepEqual(paths.slice(0, plain.paths.length), plain.paths)
  const added = paths.slice(plain.paths.length)
  assert.equal(added.length, 6)
  for (const [i, path] of added.entries()) {
    const [low, high] = branches[Math.floor(i / 3)].height
    assert.ok(path.points.every(p => p.y >= low && p.y <= high))
  }
  const limb = added[0].points
  assert.ok(paths[0].points.includes(limb[0]))
  assert.equal(limb.at(-1).y, 20)
  assert.ok(Math.abs(limb.at(-1).x - limb[0].x - 40) < 1e-9)
  for (const height of [[60, 20], [-5, 40], [20, 900]]) {
    assert.throws(() => createStrikeTimeline({ strikes: [{ ...strikes[0], branches: [{ height }] }] }), RangeError)
  }
})

test('reports lights and overrides only a copy of the weather state', () => {
  const timeline = createStrikeTimeline({ strikes, lightPoints: 4 })
  const [light, other] = timeline.setTime(1)
  assert.equal(light.points.length, 4)
  assert.ok(Math.abs(light.points.reduce((sum, p) => sum + p.intensity, 0) - light.intensity) < 1e-12)
  assert.ok(light.contact.intensity > .9)
  assert.equal(other.contact, null)
  assert.equal(other.intensity, 0)
  const state = { charge: 0, strike: null, flash: { id: 0 }, rain: 1 }
  const lit = timeline.applyTo(state)
  assert.equal(lit.rain, 1)
  assert.equal(lit.strike.source.y, 340)
  assert.equal(lit.strike.cloudX, -40)
  assert.ok(lit.charge > .5)
  assert.deepEqual(state, { charge: 0, strike: null, flash: { id: 0 }, rain: 1 })
  timeline.setTime(5)
  assert.deepEqual(timeline.applyTo(state, lit), state)
})

test('draws finite geometry beside and inside the channel, independent of history', () => {
  const scene = new Scene(), camera = new PerspectiveCamera(55, 16 / 9, .1, 5000)
  const run = createDirectedStrikes({ scene, strikes }), jump = createDirectedStrikes({ scene, strikes })
  for (const height of [0, -1, NaN, Infinity]) {
    assert.throws(() => run.update(camera, { height }), RangeError)
  }
  const read = effect => effect.group.children.map(({ visible, geometry }) => visible &&
    [...geometry.attributes.position.array.slice(0, geometry.drawRange.count / 6 * 12)])
  for (const t of [0, 1, 1.2, 2]) { run.setTime(t); run.update(camera) }
  for (const [x, y, z] of [[0, 2, 8], [3, 3, 2], [3, 3.01, 2]]) {
    camera.position.set(x, y, z)
    run.setTime(2.04); run.update(camera)
    for (const list of read(run)) if (list) assert.ok(list.every(Number.isFinite))
  }
  jump.setTime(2.04); jump.update(camera)
  assert.deepEqual(read(run), read(jump))
  assert.deepEqual(run.group.children.map(o => o.visible), [false, false, true, true])
  run.setTime(4); run.update(camera)
  assert.ok(run.group.children.every(o => !o.visible))
  run.dispose(); run.dispose(); jump.dispose()
  assert.equal(scene.children.length, 0)
})

test('rejects unusable schedules', () => {
  const make = patch => () => createStrikeTimeline({ strikes: [{ ...strikes[0], ...patch }] })
  assert.throws(make({ time: NaN }), TypeError)
  assert.throws(make({ end: null }), TypeError)
  assert.throws(make({ via: [{ x: 1 }] }), TypeError)
  assert.throws(make({ seed: .5 }), TypeError)
  assert.throws(make({ strength: 2 }), RangeError)
  assert.throws(make({ end: strikes[0].start }), RangeError)
  assert.throws(() => createDirectedStrikes({ strikes }), TypeError)
  const empty = createStrikeTimeline({ strikes: [] })
  assert.throws(() => empty.setTime(NaN), TypeError)
  assert.throws(() => empty.setTime(Infinity), TypeError)
  assert.equal(empty.time, -Infinity, 'a rejected time leaves the clock alone')
  empty.setTime(2.5)
  assert.equal(empty.time, 2.5)
  assert.throws(() => empty.setTime('2'), TypeError)
})
