// Standalone AudioWorklet module. The same renderer runs offline without a DOM.
const tau = 2 * Math.PI
const controlFrames = 64
const partial = (hz, rate) => 1 - Math.exp(-tau * hz / rate)
const fade = (x, y, t) => x + (y - x) * t

function random(seed) {
  let x = seed | 0 || 0x7bd4914f
  return () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return (x >>> 0) / 4294967296
  }
}

// Interpolate between fresh targets instead of modulating with a periodic LFO.
function drift(rng, seconds, rate) {
  let u = 1, start = 0, end = rng(), speed
  return () => {
    if (u >= 1) {
      start = end
      end = rng()
      speed = controlFrames / (rate * seconds * (.45 + rng()))
      u -= 1
    }
    u += speed
    return fade(start, end, u * u * (3 - 2 * u))
  }
}

// Soft, filtered broadband air. Independent state keeps legacy weather beds
// sample-identical when no directional gust controls are supplied.
function windWash(rate, seed) {
  const rng = random(seed), slow = partial(360, rate), body = partial(1320, rate)
  let low = 0, mid = 0
  return () => {
    const x = 2 * rng() - 1
    low += slow * (x - low)
    mid += body * (x - mid)
    return 1.65 * low + .74 * (mid - low)
  }
}

// Broad, overlapping bands for the diffuse field. In the lee of a roof the
// high spray dies away, leaving a hollow midrange and runoff in the spout.
function texture(rate, rng, mix, detune) {
  const a = partial(6850, rate), b = partial(2380, rate), c = partial(680, rate)
  const d = partial(187, rate), e = partial(39, rate), r = Math.exp(-tau * 45 / rate)
  let spray = 0, rustle = 0, roof = 0, wind = 0, dc = 0
  let y = 0, z = 0, tone = 0, exciter = 0
  return {
    tune(hz) {
      const omega = tau * hz * detune / rate
      tone = 2 * r * Math.cos(omega)
      exciter = (1 - r) * Math.sin(omega)
    },
    next() {
      const x = 2 * rng() - 1
      spray += a * (x - spray)
      rustle += b * (spray - rustle)
      roof += c * (rustle - roof)
      wind += d * (roof - wind)
      dc += e * (wind - dc)
      const ring = tone * y - r * r * z + exciter * x
      z = y
      y = ring
      return (spray - rustle) * mix.spray + (rustle - roof) * mix.rustle +
        (roof - wind) * mix.roof + (wind - dc) * mix.wind + ring * mix.tone
    }
  }
}

// A damp impact excites a short, noisy transient and a rising air-bubble
// resonance. Dry foliage just crackles. The pool is fixed, even in a gale.
function impacts(rate, rng) {
  const pool = Array.from({ length: 20 }, () => ({}))
  const bend = partial(19, rate)
  let active = 0
  function tap(type, amount) {
    if (active === pool.length) return
    const v = pool[active++], size = rng(), depth = rng()
    let hz, decay, sweep, grit, level, pan = 2 * rng() - 1
    switch (type) {
      case 'eaves':
        hz = 533 + 1530 * size
        decay = .006 + .009 * depth
        sweep = .13 + .22 * size
        grit = .92
        level = .168
        break
      case 'pipe':
        hz = 278 + 911 * size
        decay = .005 + .007 * depth
        sweep = .064 + .092 * size
        grit = 1.09
        level = .078
        pan = .49 + .19 * pan
        break
      case 'roof':
        hz = 210 + 640 * size
        decay = .004 + .009 * depth
        sweep = .032
        grit = 1.24
        level = .073
        break
      case 'leaf':
        hz = 1500
        decay = .006 + .009 * depth
        sweep = 0
        grit = 1
        level = .046
        break
      default:
        hz = 710 + 2340 * size
        decay = .0018 + .004 * depth
        sweep = .16
        grit = 1.24
        level = .084
    }
    const angle = tau * Math.min(hz / rate, .29)
    const r = Math.exp(-1 / (decay * rate))
    const gain = level * amount * (.28 + .72 * depth * depth)
    v.frames = Math.ceil(6 * decay * rate)
    v.y = type === 'leaf' ? 0 : Math.sin(angle) * (type === 'eaves' ? .61 : 1)
    v.z = 0
    v.step = 2 * r * Math.cos(angle)
    v.target = 2 * r * Math.cos(angle * (1 + sweep))
    v.damping = r * r
    v.grit = grit
    v.loss = type === 'leaf' ? r : Math.exp(-1 / (rate * .0024))
    v.splash = type === 'eaves'
    if (v.splash) {
      // The short body of a wet impact and one weaker satellite splash.
      const pitch = tau * (204 + 468 * depth) / rate
      const sustain = Math.exp(-1 / (rate * .008))
      v.lag = Math.round((.007 + .017 * size) * rate)
      v.bump = Math.sin(pitch) * .52
      v.last = 0
      v.coefficient = 2 * sustain * Math.cos(pitch)
      v.loss2 = sustain * sustain
    }
    v.left = gain * Math.sqrt(1 - pan)
    v.right = gain * Math.sqrt(1 + pan)
  }
  function add(left, right, i) {
    for (let j = active - 1; j >= 0; --j) {
      const v = pool[j]
      let x = v.y + v.grit * (2 * rng() - 1)
      if (v.splash) {
        if (--v.lag === 0) v.grit += .25
        x += v.bump
        const bump = v.coefficient * v.bump - v.loss2 * v.last
        v.last = v.bump
        v.bump = bump
      }
      v.grit *= v.loss
      const y = v.step * v.y - v.damping * v.z
      v.z = v.y
      v.y = y
      v.step += bend * (v.target - v.step)
      left[i] += x * v.left
      right[i] += x * v.right
      if (--v.frames <= 0) {
        pool[j] = pool[--active]
        pool[active] = v
      }
    }
  }
  return { tap, add, get active() { return active } }
}

// One flash is a chain of arrivals from the channel and its reflections.
// Distance softens the front and attenuates the high-frequency crack first.
function discharge({ arrival, distance, pan, strength }, rate, seed) {
  const rng = random(seed), start = Math.round(arrival * rate)
  const air = 1 / (1 + distance / 430)
  const gain = strength / (1 + distance / 1800)
  const attack = .003 + .099 * (1 - air)
  const l = Math.sqrt(1 - .88 * pan), r = Math.sqrt(1 + .88 * pan)
  const boom = new Float32Array(1026), crack = new Float32Array(1026)
  const low = partial(87, rate), dc = partial(24, rate)
  const body = partial(315, rate), top = partial(1680, rate)
  function pulse(offset, amplitude, decay, blur) {
    const first = Math.ceil(offset * 128), t = first / 128 - offset
    const rise = Math.exp(-1 / (128 * (attack + blur)))
    const tail = Math.exp(-1 / (128 * decay)), front = Math.exp(-1 / (128 * .13 * decay))
    let up = Math.exp(-t / (attack + blur)), low = Math.exp(-t / decay)
    let high = Math.exp(-4.5 * offset - t / (.13 * decay))
    for (let i = first; i < 1025; ++i) {
      const envelope = amplitude * (1 - up) * Math.min(1, (1024 - i) / 96)
      boom[i] += envelope * low
      crack[i] += envelope * high
      up *= rise
      high *= front
      low *= tail
    }
  }
  pulse(0, .96, .54, 0)
  pulse(.028 + rng() * .1, .41, .47, .014)
  pulse(.091, .63, 1.84, .19)
  for (let i = 0; i < 15; ++i) {
    const t = .11 + 2.45 * rng() ** 1.5
    pulse(t, (.068 + .27 * rng()) / (1 + t * .41), .36 + rng(), .027 + .13 * rng())
  }
  const decay = Math.exp(-tau * 28 / rate)
  const pitch = tau * (91 + 27 * rng()) / rate
  let a = 0, b = 0, c = 0, d = 0, y = 0, z = 0, west = 0, east = 0, inside
  const shelterRate = 1 - Math.exp(-1 / (rate * .16))
  let tone = 0, excite = 0
  function add(left, right, frame, shelter) {
    const first = Math.max(0, start - frame)
    const end = Math.min(left.length, start + 8 * rate - frame)
    const power = gain * Math.sqrt(rate / 48000)
    inside ??= shelter
    for (let i = first; i < end; i++) {
      inside = fade(inside, shelter, shelterRate)
      const level = power * (1 - .39 * inside)
      const u = (frame + i - start) * 128 / rate, k = Math.floor(u)
      const rumble = fade(boom[k], boom[k + 1], u - k)
      const shock = fade(crack[k], crack[k + 1], u - k) * air * air * (1 - .76 * inside)
      const x = 2 * rng() - 1
      a += top * (x - a)
      b += body * (a - b)
      c += low * (b - c)
      d += dc * (c - d)
      if (!tone || (frame + i - start) % controlFrames === 0) {
        const omega = pitch * (.8 + .63 / (1 + u * .022))
        tone = 2 * decay * Math.cos(omega)
        excite = (1 - decay) * Math.sin(omega)
      }
      const cavity = tone * y - decay * decay * z + excite * x
      z = y
      y = cavity
      west += body * (2 * rng() - 1 - west)
      east += body * (2 * rng() - 1 - east)
      const direct = (4 * (c - d) + (b - c) * (.41 + air) + 1.89 * cavity) * rumble +
        shock * (1.11 * (a - b) + .21 * x)
      const echo = rumble * Math.min(.63, u * .014)
      left[i] += level * (direct * l + west * echo)
      right[i] += level * (direct * r + east * echo)
    }
  }
  return { add, start, end: start + 8 * rate }
}

function limit(x) {
  const over = Math.abs(x) - .72
  return over <= 0 ? x : Math.sign(x) * (.72 + .24 * over / (.24 + over))
}

/** Internal PCM engine, also used to verify the worklet in a headless host. */
export function weatherMixer(rate, seed, initial) {
  const rng = random(seed ^ 0x338f4711), bolts = random(seed ^ 0x1ea866b1)
  const eddy = drift(rng, 2.71, rate), flicker = drift(rng, .27, rate)
  const mix = {}, left = texture(rate, random(seed ^ 0x4248f72f), mix, .966)
  const right = texture(rate, random(seed ^ 0xa2c021aa), mix, 1.037)
  const drops = impacts(rate, random(seed ^ 0x432fec31))
  const wash = windWash(rate, seed ^ 0x6a09e667)
  const thunder = []
  const scale = Math.sqrt(rate / 48000), interval = controlFrames / rate
  const smooth = 1 - Math.exp(-interval / .16)
  const runOn = 1 - Math.exp(-interval / .52), runOff = 1 - Math.exp(-interval / 2.4)
  let target = initial, head = 0, remain = 0
  let wet = 0, wind = 0, storm = 0, snow = 0, shelter = 0, drips = 0, gutter = 0
  let canopy = 0, dry = 0, bare = 0, spatter = 0, splash = 0, pipe = 0, leaf = 0
  let front = 0, windPan = 0, gust = 0
  let shower = rng(), drip = rng(), trickle = rng(), brush = rng(), strength = 0
  const wait = () => -Math.log(Math.max(.000001, rng()))
  function control() {
    wet = fade(wet, target.rain, smooth)
    wind = fade(wind, target.wind, smooth)
    snow = fade(snow, target.snow, smooth)
    storm = fade(storm, target.storm, smooth)
    shelter = fade(shelter, target.shelter, smooth)
    const caught = wet * shelter
    const eaves = target.drips ?? caught
    const downpipe = target.gutter ?? .74 * caught * wet
    drips = fade(drips, eaves, target.drips === null && eaves < drips ? runOff : runOn)
    gutter = fade(gutter, downpipe, target.gutter === null && downpipe < gutter ? runOff : runOn)
    canopy = fade(canopy, target.season === 0 ? 1 : target.season === 1 ? .63 : .17, smooth)
    dry = fade(dry, target.season === 2 ? 1 : 0, smooth)
    bare = fade(bare, target.season === 3 ? 1 : 0, smooth)
    gust = eddy()
    const leaves = flicker()
    const targetGust = target.gust ?? 0
    front = fade(front, targetGust, 1 - Math.exp(-interval / (targetGust > front ? .34 : .78)))
    windPan = fade(windPan, target.windPan ?? 0, 1 - Math.exp(-interval / .58))
    const breeze = (.48 + .74 * gust + .24 * leaves) * (wind + storm * .56) * (1 - .65 * shelter)
    const veil = wet * (.86 + .21 * leaves) * (1 - .81 * shelter)
    const soft = 1 - .65 * snow
    mix.spray = scale * (.139 * veil + .015 * gutter +
      breeze * (.022 * canopy + .037 * dry * leaves) * soft + .0014 * snow)
    mix.rustle = scale * (.221 * veil + .089 * gutter + .046 * caught +
      breeze * (.036 + .109 * canopy + .147 * dry * leaves) * soft + .004 * snow * (1 + leaves))
    mix.roof = scale * (.29 * veil + .273 * caught + .218 * gutter + .26 * breeze)
    mix.wind = scale * (.11 * wet + .232 * caught + breeze * (.73 + .33 * storm))
    mix.tone = scale * breeze * (.071 + .32 * bare + .27 * storm)
    left.tune(247 + 145 * gust + storm * 184)
    right.tune(231 + 141 * gust + storm * 184)
    strength = Math.sqrt(wet)
    spatter = (9 * strength + 99 * wet * wet) / rate
    splash = drips * (2.34 + 2.82 * leaves) / rate
    pipe = gutter * (17 + 10 * gust) / rate
    leaf = breeze * (dry * (5 + 23 * leaves) + canopy * 2) * (1 - wet) / rate
    remain = controlFrames
  }

  function ambience(l, r) {
    for (let i = 0; i < l.length; ++i) {
      if (!remain) control()
      --remain
      const a = left.next(), b = right.next()
      l[i] = .98 * a + .18 * b
      r[i] = .98 * b + .18 * a
      if ((shower -= spatter) <= 0) {
        drops.tap(rng() < shelter ? 'roof' : 'rain', .39 + .61 * strength)
        shower += wait()
      }
      if ((drip -= splash) <= 0) { drops.tap('eaves', .45 + .55 * drips); drip += wait() }
      if ((trickle -= pipe) <= 0) { drops.tap('pipe', .32 + .68 * gutter); trickle += wait() }
      if ((brush -= leaf) <= 0) { drops.tap('leaf', .62 + .38 * dry); brush += wait() }
      if (drops.active) drops.add(l, r, i)
      // Smooth equal-power panning lets a gust cross the listener. The
      // filtered noise has no tuned partials or attack transient to clang.
      if (front > .0001) {
        const wind = wash() * front * (.22 + .12 * gust)
        const angle = (windPan + 1) * Math.PI * .25
        l[i] += wind * Math.cos(angle)
        r[i] += wind * Math.sin(angle)
      }
    }
  }
  function render(l, r, frame = head) {
    head = frame + l.length
    const silent = !(target.rain || target.wind || target.snow || target.storm || target.drips || target.gutter || target.gust) &&
      !drops.active && front < 1e-6 && wet + wind + storm + snow + drips + gutter < 1e-6
    if (silent) {
      l.fill(0)
      r.fill(0)
      if (!thunder.length) return
    } else ambience(l, r)
    for (let i = thunder.length - 1; i >= 0; --i) {
      const event = thunder[i]
      if (event.start < head) event.add(l, r, frame, target.shelter)
      if (event.end <= head) thunder.splice(i, 1)
    }
    for (let i = 0; i < l.length; ++i) {
      l[i] = limit(l[i])
      r[i] = limit(r[i])
    }
  }
  return {
    render,
    update(state) { target = state },
    strike(flash) {
      if (flash.strength > 0 && thunder.length < 8) {
        thunder.push(discharge(flash, rate, (bolts() * 4294967296) | 0))
      }
    }
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  registerProcessor('allweather-sound-v1', class extends AudioWorkletProcessor {
    constructor({ processorOptions: { seed, state } }) {
      super()
      this.mix = weatherMixer(sampleRate, seed, state)
      this.port.onmessage = ({ data }) => {
        if (data.end) this.mix = null
        else if (data.flush) this.port.postMessage(true)
        else if (data.weather) this.mix?.update(data.weather)
        else if (data.strike) this.mix?.strike(data.strike)
      }
    }
    process(_, outputs) {
      if (!this.mix) return false
      this.mix.render(outputs[0][0], outputs[0][1], currentFrame)
      return true
    }
  })
}
