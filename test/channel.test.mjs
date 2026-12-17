import test from 'node:test'
import assert from 'node:assert/strict'
import { buildChannel, maxChannelSegments } from '../src/weather/channel.js'

const event = { id: 36, x: -145.25, y: 524, z: 82.75 }
const close = (a, b, epsilon = 1e-10) => assert.ok(Math.abs(a - b) <= epsilon, `${a} differs from ${b}`)

function pointSegmentDistance(point, start, end) {
  const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z
  const denominator = dx * dx + dy * dy + dz * dz
  const u = denominator ? Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy + (point.z - start.z) * dz) / denominator)) : 0
  return Math.hypot(point.x - start.x - dx * u, point.y - start.y - dy * u, point.z - start.z - dz * u)
}

test('builds a continuous leader with exact world-space start and ground impact', () => {
  const groundY = 14.5
  const segments = buildChannel(event, 77, groundY)
  const main = segments.filter(segment => segment.level === 0)
  assert.ok(main.length >= 168 && main.length <= 221)
  assert.deepEqual(main[0].a, { x: event.x, y: event.y, z: event.z })
  assert.deepEqual(main.at(-1).b, { x: event.x, y: groundY, z: event.z })
  close(main[0].t0, 0)
  close(main.at(-1).t1, 1)
  assert.ok(main.every(segment => segment.power === 1))

  for (let i = 0; i < main.length; i++) {
    assert.ok(main[i].t1 > main[i].t0)
    if (i) {
      assert.deepEqual(main[i - 1].b, main[i].a)
      close(main[i - 1].t1, main[i].t0)
    }
  }
})

test('uses a broad multi-scale main-channel sweep and many asymmetric branch orders', () => {
  const segments = buildChannel(event, 77, 14.5)
  const main = segments.filter(segment => segment.level === 0)
  let maxRadius = 0
  for (const segment of main) {
    for (const point of [segment.a, segment.b]) {
      maxRadius = Math.max(maxRadius, Math.hypot(point.x - event.x, point.z - event.z))
    }
  }
  const spanRatio = maxRadius / (event.y - 14.5)
  assert.ok(spanRatio >= .12 && spanRatio <= .19, `main channel span ${spanRatio}`)

  const counts = [0, 1, 2, 3].map(level => segments.filter(segment => segment.level === level).length)
  assert.ok(counts[1] > 120, `expected substantial primary branching, got ${counts[1]}`)
  assert.ok(counts[2] > 40, `expected secondary branching, got ${counts[2]}`)
  assert.ok(counts[3] > 0, 'expected at least one tertiary branch')
  assert.ok(segments.length <= maxChannelSegments)
  assert.ok(segments.some(segment => segment.level === 1 && segment.power > .9))
  assert.ok(segments.some(segment => segment.level === 3 && segment.power < .5))

  const mainLength = counts[0]
  for (let i = mainLength; i < segments.length; i++) {
    const segment = segments[i]
    const previous = segments[i - 1]
    const continuesPath = previous.level === segment.level && previous.t1 === segment.t0 &&
      previous.b.x === segment.a.x && previous.b.y === segment.a.y && previous.b.z === segment.a.z
    if (continuesPath) continue
    const parentSegments = segments.filter(parent => parent.level === segment.level - 1)
    assert.ok(parentSegments.some(parent => pointSegmentDistance(segment.a, parent.a, parent.b) < 1e-8),
      `level ${segment.level} branch is detached from its parent`)
  }

  for (const segment of segments) {
    assert.ok(segment.level >= 0 && segment.level <= 3)
    assert.ok(segment.power > 0 && segment.power <= 1)
    assert.ok(segment.t0 >= 0 && segment.t1 <= 1 && segment.t0 < segment.t1)
    for (const point of [segment.a, segment.b]) {
      assert.deepEqual(Object.keys(point).sort(), ['x', 'y', 'z'])
      assert.ok([point.x, point.y, point.z].every(Number.isFinite))
    }
  }
})

test('replays exactly from seed and event id, and changes for a different flash', () => {
  const first = buildChannel(event, 11, -3)
  assert.deepEqual(buildChannel(event, 11, -3), first)
  assert.notDeepEqual(buildChannel({ ...event, id: event.id + 1 }, 11, -3), first)
  assert.notDeepEqual(buildChannel(event, 12, -3), first)
})

test('a displaced cloud root still terminates at the acoustic event on the slope', () => {
  const { x, y, z } = event
  const main = buildChannel({ ...event, cloudX: x + 157, cloudZ: z - 83 }, 95, 11)
    .filter(segment => segment.level === 0)
  assert.deepEqual(main[0].a, { x: x + 157, y, z: z - 83 })
  assert.deepEqual(main.at(-1).b, { x, y: 11, z })
  assert.throws(() => buildChannel({ ...event, cloudX: NaN }, 95, 11), TypeError)
})

test('rejects invalid coordinates, seeds and an impossible ground plane', () => {
  assert.throws(() => buildChannel(null, 1, 0), TypeError)
  assert.throws(() => buildChannel(event, 1.5, 0), TypeError)
  assert.throws(() => buildChannel({ ...event, x: NaN }, 1, 0), TypeError)
  assert.throws(() => buildChannel(event, 1, Infinity), TypeError)
  assert.throws(() => buildChannel(event, 1, event.y), RangeError)
})
