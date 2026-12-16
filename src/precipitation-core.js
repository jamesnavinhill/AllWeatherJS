// Metres, seconds, +Y up. The simulation has no dependency on a scene graph.
// The air volume wraps only at its faded edges. Impacts stay in world space.
export const precipitationBudgets = Object.freeze({
  low: Object.freeze({ rain: 640, snow: 440, impacts: 80, radius: 13, groundRadius: 6 }),
  medium: Object.freeze({ rain: 1480, snow: 1100, impacts: 160, radius: 17, groundRadius: 8 }),
  high: Object.freeze({ rain: 2700, snow: 2100, impacts: 280, radius: 21, groundRadius: 10 })
})

const clamp = (x, max = 1) => Math.min(max, Math.max(0, x))
const wrap = (x, width) => x - Math.floor(x / width) * width
const tau = 2 * Math.PI
const flat = () => 0
const seasons = ['summer', 'spring', 'autumn', 'winter']

function random(key) {
  key = Math.imul(key ^ (key >>> 16), 0x7feb352d)
  key = Math.imul(key ^ (key >>> 15), 0x846ca68b)
  return ((key ^ (key >>> 16)) >>> 0) / 4294967296
}

function makeLayer(count, seed, snow) {
  const slots = Array.from({ length: count }, (_, i) => {
    const key = seed ^ Math.imul(i + 1, 0x9e3779b1)
    const mass = random(key)
    return {
      key, cycle: 0, hidden: false,
      x: 0, y: 0, z: 0, vx: 0, vz: 0, alpha: 0, angle: 0,
      phase: tau * random(key + 1),
      size: snow ? .018 + .044 * mass : .004 + .007 * mass,
      speed: snow ? .68 + .97 * mass : 10.8 + 8.2 * mass,
      drag: snow ? .77 + .22 * random(key + 2) : .49 + .26 * (1 - mass)
    }
  })
  return { slots, count: 0, snow }
}

function impactSlot() {
  return {
    x: 0, y: 0, z: 0, age: 0, life: 0, size: 0, snow: false,
    dx: 0, dz: 0, slopeX: 0, slopeZ: 0, wetness: 0, angle: 0, margin: 0
  }
}

function number(value, fallback = 0) {
  if (value === undefined) return fallback
  if (!Number.isFinite(value)) throw new TypeError('Expected finite precipitation controls')
  return value
}

/** Reusable, seeded particle state. Update reads coordinates from a world-space eye. */
export function createPrecipitationField({
  quality = 'medium', seed = 1, groundAt = flat, roofAt
} = {}) {
  if (!Object.hasOwn(precipitationBudgets, quality)) throw new RangeError('Unknown precipitation quality')
  if (!Number.isInteger(seed)) throw new TypeError('The precipitation seed must be an integer')
  if (typeof groundAt !== 'function' || (roofAt != null && typeof roofAt !== 'function')) {
    throw new TypeError('Supply height sampling functions')
  }
  const budget = precipitationBudgets[quality]
  const rain = makeLayer(budget.rain, seed, false)
  const snow = makeLayer(budget.snow, seed ^ 0x51ad895d, true)
  const impacts = Array.from({ length: budget.impacts }, impactSlot)
  const stats = {
    quality, budget, rain: 0, snow: 0, impacts: 0,
    intercepted: 0, groundSamples: 0, roofSamples: 0
  }
  const radius = budget.radius, width = radius * 2
  const reach2 = budget.groundRadius ** 2
  const height = 16, below = 6
  let time, lastX, lastY, lastZ, windX, windZ, wind, wetness, winter

  function ground(x, z) {
    if (groundAt === flat) return 0
    stats.groundSamples++
    const y = groundAt(x, z)
    if (!Number.isFinite(y)) throw new TypeError('groundAt must return a finite height')
    return y
  }

  function roof(x, z) {
    if (!roofAt) return -Infinity
    stats.roofSamples++
    const y = roofAt(x, z)
    if (y === null) return -Infinity
    if (!Number.isFinite(y)) throw new TypeError('roofAt must return a finite height or null')
    return y
  }

  // Keep the entire footprint clear of eaves, including expanding rings.
  function sheltered(x, y, z, r) {
    return roofAt && (roof(x, z) > y || roof(x - r, z - r) > y ||
      roof(x + r, z - r) > y || roof(x - r, z + r) > y || roof(x + r, z + r) > y)
  }

  // Backtrack a crossing to its time within the frame. A second height
  // sample places the contact on a sloped surface in windy conditions.
  function land(p, isSnow, y, elapsed) {
    if (stats.impacts >= impacts.length) return
    const key = p.key ^ p.cycle
    const life = isSnow ? (winter ? .35 : .23) : .29 + .19 * random(key + 7)
    const age = Math.max(0, (y - p.y) / p.speed)
    if (age >= life || age > elapsed + .04) return
    const x = p.x - p.vx * age, z = p.z - p.vz * age
    if ((x - lastX) ** 2 + (z - lastZ) ** 2 > reach2) return
    const floor = ground(x, z)
    const size = .65 + .55 * random(key + 9)
    const step = Math.max(.105, size * (isSnow ? .086 : .1035 + .13 * wetness))
    if (Math.abs(floor - y) > .16 || sheltered(x, floor, z, step)) return
    const l = ground(x - step, z), r = ground(x + step, z)
    const a = ground(x, z - step), b = ground(x, z + step)
    // A decal spanning a kerb, step or cliff would hang in mid-air.
    if (Math.max(Math.abs(r - l), Math.abs(b - a)) > 1.7 * step ||
      Math.max(Math.abs(l + r - 2 * floor), Math.abs(a + b - 2 * floor)) > .038) return
    const hit = impacts[stats.impacts++]
    hit.x = x
    hit.y = floor
    hit.z = z
    hit.slopeX = (r - l) / (2 * step)
    hit.slopeZ = (b - a) / (2 * step)
    hit.age = age
    hit.life = life
    hit.snow = isSnow
    hit.angle = random(key + 8) * tau
    hit.size = size
    hit.margin = step
    hit.dx = hit.dz = 0
    hit.wetness = wetness
  }

  function ageContacts(dt) {
    let active = 0
    for (let i = 0; i < stats.impacts; i++) {
      const hit = impacts[i]
      hit.age += dt
      if (hit.age >= hit.life || (hit.x - lastX) ** 2 + (hit.z - lastZ) ** 2 > reach2) continue
      const drift = (hit.snow ? .095 : hit.age < .146 ? .035 : 0) * dt
      hit.dx += windX * drift
      hit.dz += windZ * drift
      const reach = hit.margin + Math.max(Math.abs(hit.dx), Math.abs(hit.dz))
      if (sheltered(hit.x, hit.y, hit.z, reach) ||
        Math.abs(ground(hit.x, hit.z) - hit.y) > .03) continue
      impacts[i] = impacts[active]
      impacts[active++] = hit
    }
    stats.impacts = active
  }

  function advance(layer, amount, dt, reset) {
    const { slots, snow: isSnow } = layer
    const target = amount * slots.length
    const old = reset ? 0 : layer.count
    // Exponential weather transitions can approach zero indefinitely.
    // Retire the last particle below half a slot. The partially faded
    // boundary slot must never create a full-strength surface reaction.
    layer.count = target < .5 ? 0 : Math.ceil(target)
    const bottom = lastY - below
    let visible = 0
    for (let i = 0; i < layer.count; i++) {
      const p = slots[i]
      const fresh = i >= old
      p.alpha = 0
      const phase = p.phase + time * (isSnow ? 1.71 : 1.04)
      const drag = p.drag * (1 + wind * .045 * Math.sin(phase))
      p.vx = windX * drag
      p.vz = windZ * drag
      if (isSnow) {
        p.vx += .17 * Math.cos(phase)
        p.vz += .13 * Math.sin(phase * 1.31)
        p.angle = phase * .71
      }
      if (fresh) {
        p.y = bottom + wrap(height * random(p.key + 3) - time * p.speed, height)
        p.cycle = Math.floor(time * p.speed / height)
        p.hidden = false
      } else {
        p.x += p.vx * dt
        p.z += p.vz * dt
        p.y -= p.speed * dt
      }
      let wrapped = fresh || p.y < bottom || p.y >= bottom + height
      if (wrapped) {
        if (!fresh) {
          p.y = bottom + wrap(p.y - bottom, height)
          p.cycle++
          p.hidden = false
        }
        const key = p.key ^ Math.imul(p.cycle, 0x85ebca6b)
        p.x = lastX + width * (random(key + 4) - .5)
        p.z = lastZ + width * (random(key + 5) - .5)
      }
      let dx = p.x - lastX, dz = p.z - lastZ
      if (Math.abs(dx) > radius || Math.abs(dz) > radius) {
        dx = wrap(dx + radius, width) - radius
        dz = wrap(dz + radius, width) - radius
        p.x = lastX + dx
        p.z = lastZ + dz
        p.hidden = false
        wrapped = true
      }
      // An intercepted drop cannot reappear under a neighbouring eave
      // simply because the wind carried it past the outline of the roof.
      if (p.hidden) continue
      const edge = p.y - (isSnow ? .5 * p.size : 0)
      // Subdivide long horizontal steps so a gust cannot carry drops
      // through an overhang before the next intersecting height sample.
      if (roofAt && !wrapped) {
        const samples = Math.min(8, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vz)) * dt / .25))
        for (let j = 1; j < samples; j++) {
          const back = dt * j / samples
          if (edge + p.speed * back <= roof(p.x - p.vx * back, p.z - p.vz * back)) {
            p.hidden = true
            stats.intercepted++
            break
          }
        }
        if (p.hidden) continue
      }
      const top = roof(p.x, p.z)
      const y = ground(p.x, p.z)
      if (p.y <= y || edge <= top) {
        p.hidden = true
        if (top > y) stats.intercepted++
        else if (i + 1 <= target) land(p, isSnow, y, fresh ? .5 : dt)
        continue
      }
      const dy = p.y - lastY, horizontal2 = dx * dx + dz * dz
      const fade = clamp((radius * radius - horizontal2) / (.47 * radius * radius)) *
        clamp((p.y - bottom) / 1.25) * clamp((bottom + height - p.y) / 2) *
        clamp((horizontal2 + dy * dy - .065) / .95)
      if (!fade) continue
      p.alpha = fade * Math.min(1, target - i)
      visible++
    }
    return visible
  }

  function update(eye, weather = {}, dt) {
    const x = number(eye.x, NaN), y = number(eye.y, NaN), z = number(eye.z, NaN)
    if (!Number.isFinite(x + y + z)) throw new TypeError('Expected a finite eye position')
    const now = number(weather.time, (time ?? 0) + number(dt))
    const elapsed = number(dt, time === undefined ? 0 : now - time)
    const reset = time === undefined || elapsed < 0 || elapsed > .25 || now < time ||
      Math.abs(now - time - elapsed) > .5 ||
      (x - lastX) ** 2 + (z - lastZ) ** 2 > radius ** 2 || Math.abs(y - lastY) > height / 2
    windX = number(weather.windX)
    windZ = number(weather.windZ)
    wind = clamp(number(weather.wind), 2)
    const rainfall = clamp(number(weather.rain))
    const snowfall = clamp(number(weather.snow))
    wetness = clamp(number(weather.wetness, rainfall))
    const season = typeof weather.season === 'string' ? seasons.indexOf(weather.season)
      : number(weather.season)
    if (!Number.isInteger(season) || !seasons[season]) throw new RangeError('Unknown season')
    winter = season === 3
    time = now
    lastX = x
    lastY = y
    lastZ = z
    stats.groundSamples = stats.roofSamples = stats.intercepted = 0
    if (reset) stats.impacts = 0
    else ageContacts(elapsed)
    stats.rain = advance(rain, rainfall, elapsed, reset)
    stats.snow = advance(snow, snowfall, elapsed, reset)
    return stats
  }

  return { rain, snow, impacts, update, stats }
}
