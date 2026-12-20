import { test } from 'node:test'
import assert from 'node:assert/strict'
import { airRadiance, airExposure, airTables, bakeAtmosphere } from '../src/weather/atmosphere.js'
import { skyRadiance } from '../src/weather/solar-air.js'
import { prepareAtmosphere, checkAtmosphere } from '../src/prepare.js'
import { traceClouds, makeCloudTrace } from '../src/clouds/march.js'
import { airPerspective } from '../src/clouds/atmosphere.js'
import { assembleSkyShader } from '../src/gpu/assemble.js'

const tables = bakeAtmosphere()
const between = (v, s, az) => v * s + Math.sqrt((1 - v * v) * (1 - s * s)) * az

test('the first order agrees with the independent ground integrator', () => {
  for (const sun of [.75, .3, .05, -.03]) for (const [view, az] of [[1, 0], [.3, -1], [.08, -1]]) {
    const a = airRadiance(tables, 0, view, sun, between(view, sun, az), { higher: false })
    const b = skyRadiance(view, sun, az)
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(a[k] - b[k]) < .02 * b[k] + 2e-6, `${sun} ${view} ${a} ${b}`)
  }
})

test('higher orders add bounded light and fill the shadow of the Earth', () => {
  for (const sun of [.9, .3, 0, -.07]) {
    const c = between(.2, sun, -1)
    const one = airRadiance(tables, 0, .2, sun, c, { higher: false }), all = airRadiance(tables, 0, .2, sun, c)
    for (let k = 0; k < 3; k++) assert.ok(all[k] > one[k] && all[k] < .5)
  }
  assert.ok([...tables.beam, ...tables.bounce].every(v => Number.isFinite(v) && v >= 0 && v <= 1))
})

test('the sky darkens with height and the exposure rises smoothly at dusk', () => {
  const zenith = h => airRadiance(tables, h, 1, .6, .6)[2]
  assert.ok(zenith(0) > zenith(5) && zenith(5) > zenith(20))
  let last = airExposure(tables, 1)
  for (let s = .99; s > -.3; s -= .01) {
    const next = airExposure(tables, s)
    assert.ok(next >= last * .999 && next < last * 1.6, `jump at ${s}`)
    last = next
  }
})

test('tables are checked and shared', async () => {
  const made = await prepareAtmosphere({ worker: false })
  assert.equal(made.beam.length, 4 * airTables.beam[0] * airTables.beam[1])
  checkAtmosphere(made)
  assert.throws(() => checkAtmosphere({ beam: [], bounce: [] }), TypeError)
})

test('the atmosphere is absent from the default shader and translates to WGSL', () => {
  assert.doesNotMatch(traceClouds, /airBeam|airGlow|behind=smoothstep/)
  const source = makeCloudTrace({ atmosphere: true })
  assert.match(source, /airGlow/)
  assert.doesNotMatch(source, /daylightAir/)
  assert.match(airPerspective, /vec4 awAir\(vec2 \w+,float \w+\)/)
  assert.match(airPerspective, /surface\*air\.a\+air\.rgb/)
  const { wgsl, images } = assembleSkyShader(source, 'traceAir')
  assert.match(wgsl, /fn airGlow/)
  assert.ok(images.some(i => i.name === 'airBounce'))
})

test('the layered sky keeps both atmosphere modes within their original sampler budgets', () => {
  for (const atmosphere of [false, true]) {
    const pass = atmosphere ? 'traceAir' : 'trace'
    const base = assembleSkyShader(makeCloudTrace({ atmosphere }), pass)
    const layers = assembleSkyShader(makeCloudTrace({ atmosphere, layered: true }), pass + 'Layers')
    assert.deepEqual(layers.images, base.images)
    assert.doesNotMatch(base.wgsl, /fn localShower/)
    assert.match(layers.wgsl, /fn localShower/)
    assert.match(layers.wgsl, /fn upperSky/)
    assert.equal(layers.wgsl.includes('fn airGlow'), atmosphere)
  }
})
