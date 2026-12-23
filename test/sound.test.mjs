import test from 'node:test'
import assert from 'node:assert/strict'
import { createWeatherSound } from '../src/sound.js'
import { weatherMixer } from '../src/sound-dsp.js'

const rate = 24000
const clear = { rain: 0, wind: 0, storm: 0, snow: 0, shelter: 0, drips: null, gutter: null, season: 0 }
const squall = { wind: .82, storm: .73, rain: .84, shelter: .63, season: 2 }
const strike = { arrival: .41, distance: 187, strength: .93, pan: -.85 }

function render(state, { seconds = 3, seed = 12, block = 128, hz = rate, flashes = [] } = {}) {
  const mix = weatherMixer(hz, seed, { ...clear, ...state })
  for (const event of flashes) mix.strike(event)
  const l = new Float32Array(seconds * hz), r = l.slice()
  for (let i = 0; i < l.length; i += block) {
    mix.render(l.subarray(i, i + block), r.subarray(i, i + block))
  }
  return [l, r]
}

function analyse(samples) {
  let power = 0, peak = 0, edge = 0, mean = 0
  for (let i = 0; i < samples.length; ++i) {
    const x = samples[i]
    peak = Math.max(peak, Math.abs(x))
    power += x * x
    mean += x
    if (i) edge += (x - samples[i - 1]) ** 2
  }
  assert.ok(Number.isFinite(power) && peak <= .961)
  return { rms: Math.sqrt(power / samples.length), peak, mean: mean / samples.length, brightness: edge / power }
}

test('seeded stereo stays repeatable across render block boundaries without recycling a loop', () => {
  const flashes = [strike], first = render(squall, { flashes })
  const [l, r] = first
  assert.deepEqual(first, render(squall, { flashes, block: 257 }))
  assert.notDeepEqual(l, render(squall, { seed: 33, flashes })[0])
  assert.notDeepEqual(l.subarray(rate, 2 * rate), l.subarray(2 * rate))
  assert.notDeepEqual(l, r)
  assert.equal(analyse(render(clear)[0]).peak, 0)
})

test('omitted gust controls retain the original samples and a soft front moves across stereo', () => {
  assert.deepEqual(render(squall), render({ ...squall, gust: 0, windPan: 0 }))

  function movingFront(block) {
    const mix = weatherMixer(rate, 91, { ...clear, gust: 1, windPan: -1 })
    const l = new Float32Array(5 * rate), r = l.slice()
    let frame = 0
    while (frame < l.length) {
      if (frame === 2 * rate) mix.update({ ...clear, gust: 1, windPan: 1 })
      const count = Math.min(block, l.length - frame, frame < 2 * rate ? 2 * rate - frame : block)
      mix.render(l.subarray(frame, frame + count), r.subarray(frame, frame + count), frame)
      frame += count
    }
    return [l, r]
  }

  const first = movingFront(128), [left, right] = first
  assert.deepEqual(first, movingFront(257))
  const earlyLeft = analyse(left.subarray(rate / 2, rate))
  const earlyRight = analyse(right.subarray(rate / 2, rate))
  const lateLeft = analyse(left.subarray(4 * rate, 5 * rate))
  const lateRight = analyse(right.subarray(4 * rate, 5 * rate))
  assert.ok(earlyLeft.rms > .002 && earlyLeft.rms > 2.3 * earlyRight.rms)
  assert.ok(lateRight.rms > .002 && lateRight.rms > 2.3 * lateLeft.rms)
  assert.ok(Math.max(earlyLeft.peak, earlyRight.peak, lateLeft.peak, lateRight.peak) < .25)
})

test('the canopy, leaf fall, winter branches and storm have distinct spectra', () => {
  const tones = [0, 1, 2, 3].map(season => analyse(render({ season, wind: .7 })[0]))
  const [summer, spring, autumn, winter] = tones
  assert.ok(summer.brightness > spring.brightness && spring.brightness > winter.brightness)
  assert.ok(autumn.brightness > winter.brightness * 2)
  assert.ok(analyse(render({ wind: .7, storm: 1 })[0]).rms > 1.4 * summer.rms)
  const snow = analyse(render({ snow: 1, season: 3 })[0])
  assert.ok(snow.rms > 0 && snow.rms < .1 * winter.rms)
})

test('roof cover softens spray, with separate sparse drops and running water', () => {
  const open = analyse(render({ rain: .91 })[0])
  const roof = analyse(render({ rain: .91, shelter: 1 })[0])
  const drip = analyse(render({ drips: 1 })[0])
  const pipe = analyse(render({ gutter: 1 })[0])
  assert.ok(roof.brightness < open.brightness * .7)
  assert.ok(drip.peak > 7 * drip.rms && drip.rms > 0 && pipe.rms > drip.rms)
  const mix = weatherMixer(rate, 15, { ...clear, rain: 1, shelter: 1 })
  const l = new Float32Array(2 * rate), r = l.slice()
  mix.render(l, r)
  mix.update({ ...clear, shelter: 1 })
  mix.render(l, r)
  const after = analyse(l.subarray(rate))
  assert.ok(after.rms > .002)
  for (let i = 0; i < 10; i++) mix.render(l, r)
  assert.ok(analyse(l).rms < after.rms * .01)
})

test('thunder starts on its acoustic sample, pans toward the flash and loses treble with distance', () => {
  const [l, r] = render(clear, { flashes: [strike] })
  const first = Math.round(strike.arrival * rate)
  assert.equal(l.findIndex(v => v !== 0), first + 1)
  const near = analyse(l.subarray(first, first + rate))
  assert.ok(near.rms > 1.5 * analyse(r.subarray(first, first + rate)).rms)
  const [far] = render(clear, { flashes: [{ ...strike, distance: 3700 }] })
  const distant = analyse(far.subarray(first, first + rate))
  assert.equal(far.findIndex(v => v !== 0), first + 1)
  assert.ok(distant.rms < near.rms * .55 && distant.brightness < near.brightness)
  const roll = analyse(l.subarray(first + 2 * rate, first + 3 * rate))
  assert.ok(roll.rms > .025)
  const [tail] = render(clear, { flashes: [strike], seconds: 9 })
  assert.equal(analyse(tail.subarray(first + 8 * rate)).peak, 0)
})

test('a close crack stays in front of rain, storm wind and a live gust', () => {
  const state = { rain: 1, wind: 1, storm: 1, gust: .8, windPan: -.7 }
  const flash = { arrival: .35, distance: 250, pan: -.7, strength: 1 }
  const [wet, wetRight] = render(state, { seconds: 4, seed: 777, flashes: [flash] })
  const [bed] = render(state, { seconds: 4, seed: 777 })
  const first = Math.round(flash.arrival * rate)
  const front = analyse(wet.subarray(first, first + rate / 3))
  const background = analyse(bed.subarray(first, first + rate / 3))
  assert.ok(front.rms > background.rms * 1.65)
  assert.ok(front.rms > analyse(wetRight.subarray(first, first + rate / 3)).rms * 1.35)
  let limited = 0
  for (let i = first; i < first + rate / 3; ++i) if (Math.abs(wet[i]) > .72) ++limited
  assert.ok(limited / (rate / 3) < .04)
})

test('simultaneous flashes stay bounded at common output rates', () => {
  const flashes = Array.from({ length: 8 }, (_, i) => ({ ...strike, arrival: i * .031, strength: 1 }))
  for (const hz of [8000, 44100, 48000, 96000]) {
    for (const channel of render(squall, { hz, seconds: 1, flashes })) {
      const { peak, mean } = analyse(channel)
      assert.ok(peak > .25 && Math.abs(mean) < .05)
    }
  }
})

test('host permission, pending loads, ramped gain and teardown belong to the controller', async t => {
  let loads = 0, wired = 0, ready
  const messages = [], ramps = []
  const context = {
    currentTime: 3, state: 'suspended', destination: {},
    resume() { assert.fail('Only the host can resume audio') },
    audioWorklet: { addModule() { loads++; return new Promise(resolve => { ready = resolve }) } },
    createGain() {
      return { connect() { wired++ }, disconnect() { wired-- }, gain: {
        cancelAndHoldAtTime() {}, linearRampToValueAtTime(v, at) { ramps.push([v, at]) }
      } }
    }
  }
  const saved = globalThis.AudioWorkletNode
  t.after(() => {
    if (saved) globalThis.AudioWorkletNode = saved
    else delete globalThis.AudioWorkletNode
  })
  globalThis.AudioWorkletNode = class {
    port = {
      postMessage(data) {
        messages.push(structuredClone(data))
        if (data.flush) queueMicrotask(() => this.onmessage?.())
      },
      close() {}
    }
    connect() { wired++ }
    disconnect() { wired-- }
  }
  const audio = createWeatherSound(context)
  audio.update({ rain: .4 })
  assert.equal(audio.thunder(), null)
  await assert.rejects(audio.play(), /Resume/)
  assert.equal(loads, 0)
  context.state = 'running'
  const request = audio.play()
  audio.stop()
  ready()
  assert.equal(await request, false)
  assert.equal(wired, 0)
  await Promise.all([audio.play(), audio.play()])
  assert.equal(loads, 1)
  assert.equal(wired, 2)
  audio.update({ rain: .4 })
  assert.equal(messages.length, 0)
  audio.update({ season: 'winter', rain: 2 })
  assert.equal(messages.at(-1).weather.season, 3)
  assert.equal(messages.at(-1).weather.rain, 1)
  audio.update({ windPan: -1.7, gust: .72 })
  assert.equal(messages.at(-1).weather.windPan, -1)
  assert.equal(messages.at(-1).weather.gust, .72)
  audio.update({ windPan: .8 })
  assert.equal(messages.at(-1).weather.windPan, .8)
  assert.throws(() => audio.update({ rain: .33, wind: NaN }), /finite/)
  audio.update({ rain: .33 })
  assert.equal(messages.at(-1).weather.rain, .33)
  assert.equal(audio.thunder({ distance: 686, pan: -1 }), 5)
  assert.equal(messages.at(-1).strike.arrival, 5)
  const flash = { x: 8, y: 3, z: 350, strength: .8, time: 8500 }
  const ear = { x: 8, y: 3, z: 7 }
  assert.equal(audio.lightning(flash, ear, { x: 0, z: -2 }), 4)
  assert.equal(messages.at(-1).strike.pan, -1)
  assert.equal(audio.lightning(flash, ear), 4)
  assert.equal(messages.at(-1).strike.pan, 0)
  assert.equal(await audio.flush(), true)
  audio.mute()
  audio.setVolume(.21)
  audio.mute(false)
  assert.deepEqual(ramps, [[0, 3.022], [0, 3.022], [.21, 3.022]])
  const pending = audio.flush()
  audio.dispose()
  audio.dispose()
  assert.equal(await pending, false)
  assert.equal(wired, 0)
  assert.equal(audio.playing, false)
  await assert.rejects(audio.play(), /disposed/)
})

test('malformed thunder messages are ignored without poisoning the mix', () => {
  const mix = weatherMixer(rate, 17, { ...clear })
  for (const event of [null, {}, { strength: 1 }, { arrival: NaN, distance: 120, pan: 0, strength: .8 },
    { arrival: Infinity, distance: 120, pan: 0, strength: .8 }, { arrival: .5, strength: NaN },
    { arrival: .5, distance: 120, pan: 0, strength: 0 }, { arrival: .5, distance: 120, pan: 0, strength: -2 }]) {
    mix.strike(event)
  }
  const l = new Float32Array(512), r = l.slice()
  for (let i = 0; i < l.length; i += 128) mix.render(l.subarray(i, i + 128), r.subarray(i, i + 128))
  assert.ok(l.every(Number.isFinite) && r.every(Number.isFinite))
  assert.ok(l.every((v) => v === 0) && r.every((v) => v === 0))

  // Rejected events must not occupy any of the eight discharge slots.
  for (let i = 0; i < 8; i++) mix.strike({ arrival: NaN, distance: 120, pan: 0, strength: .8 })
  for (let i = 0; i < 8; i++) mix.strike({ arrival: .05, distance: NaN, pan: NaN, strength: .9 })
  const out = new Float32Array(rate), right = out.slice()
  for (let i = 0; i < out.length; i += 128) mix.render(out.subarray(i, i + 128), right.subarray(i, i + 128))
  assert.ok(out.every(Number.isFinite) && right.every(Number.isFinite))
  assert.ok(Math.max(...out) > .02 && Math.max(...out) <= 1, 'a valid strike still sounds')
})
