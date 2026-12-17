import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide,
  Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Sphere,
  Uint16BufferAttribute, Vector3
} from 'three'

const MAX_SEGMENTS = 2 * (46 + 5 * 11)
const SIDES = 6
const VERTICES_PER_SEGMENT = SIDES * 2
const INDICES_PER_SEGMENT = SIDES * 6
const MAX_VERTICES = MAX_SEGMENTS * VERTICES_PER_SEGMENT
const MAX_INDICES = MAX_SEGMENTS * INDICES_PER_SEGMENT
const TAU = Math.PI * 2

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value))
}

function random(seed) {
  let x = Math.imul(seed | 0, 0x9e3779b1)
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

function makeGeometry() {
  const geometry = new BufferGeometry()
  const position = new Float32BufferAttribute(new Float32Array(MAX_VERTICES * 3), 3)
  const color = new Float32BufferAttribute(new Float32Array(MAX_VERTICES * 3), 3)
  const index = new Uint16BufferAttribute(new Uint16Array(MAX_INDICES), 1)
  geometry.setAttribute('position', position)
  geometry.setAttribute('color', color)
  geometry.setIndex(index)
  geometry.setDrawRange(0, 0)
  geometry.boundingSphere = new Sphere()
  return geometry
}

function makeMesh(material, name) {
  const mesh = new Mesh(makeGeometry(), material)
  mesh.name = name
  mesh.frustumCulled = true
  mesh.renderOrder = 20
  mesh.castShadow = false
  mesh.receiveShadow = false
  return mesh
}

/**
 * Create an optional cloud-to-ground lightning effect.
 *
 * Flash positions are world-space metres. The effect builds one seeded,
 * branching bolt when a new flash becomes active, then only animates material
 * opacity while `state.passage.bolt` is visible.
 */
export function createLightning({ scene, seed = 1, groundAt } = {}) {
  if (!scene?.isObject3D) throw new TypeError('Supply a Three.js scene or group')
  if (!Number.isInteger(seed)) throw new TypeError('The lightning seed must be an integer')
  if (groundAt !== undefined && typeof groundAt !== 'function') {
    throw new TypeError('Expected groundAt(x, z) to be a function')
  }

  const group = new Group()
  group.name = 'AllWeatherJS lightning'
  group.visible = false

  const coreMaterial = new MeshBasicMaterial({
    color: new Color(1, 1, 1), vertexColors: true, transparent: true,
    opacity: 0, blending: AdditiveBlending, depthTest: true, depthWrite: false,
    side: DoubleSide, toneMapped: false, fog: false, forceSinglePass: true
  })
  // A single mesh keeps halo and channel in the same submission, even
  // if two strikes land on consecutive frames after a long time step.
  const core = makeMesh(coreMaterial, 'Lightning channel')
  group.add(core)
  scene.add(group)

  const tangent = new Vector3()
  const reference = new Vector3()
  const axisU = new Vector3()
  const axisV = new Vector3()
  const boundsCenter = new Vector3()
  const worldMain = []
  const localMain = []
  let disposed = false
  let built = false
  let eventId = -1
  let coreSegments = 0

  function writeSegment(target, segmentIndex, from, to, startRadius, endRadius, tint, isGlow) {
    tangent.subVectors(to, from)
    const lengthSq = tangent.lengthSq()
    if (lengthSq < 1e-10 || segmentIndex >= MAX_SEGMENTS) return false
    tangent.multiplyScalar(1 / Math.sqrt(lengthSq))
    reference.set(0, Math.abs(tangent.y) < 0.92 ? 1 : 0, Math.abs(tangent.y) < 0.92 ? 0 : 1)
    axisU.crossVectors(tangent, reference).normalize()
    axisV.crossVectors(tangent, axisU).normalize()

    const geometry = target.geometry
    const positions = geometry.attributes.position.array
    const colors = geometry.attributes.color.array
    const indices = geometry.index.array
    const vertexBase = segmentIndex * VERTICES_PER_SEGMENT
    const indexBase = segmentIndex * INDICES_PER_SEGMENT

    for (let ring = 0; ring < 2; ring++) {
      const center = ring ? to : from
      const radius = ring ? endRadius : startRadius
      for (let side = 0; side < SIDES; side++) {
        const angle = TAU * side / SIDES
        const cosine = Math.cos(angle)
        const sine = Math.sin(angle)
        const offset = (vertexBase + ring * SIDES + side) * 3
        positions[offset] = center.x + radius * (axisU.x * cosine + axisV.x * sine)
        positions[offset + 1] = center.y + radius * (axisU.y * cosine + axisV.y * sine)
        positions[offset + 2] = center.z + radius * (axisU.z * cosine + axisV.z * sine)

        const brightness = (ring ? 0.93 : 1) * (isGlow ? 1 : 1.46)
        colors[offset] = tint[0] * brightness
        colors[offset + 1] = tint[1] * brightness
        colors[offset + 2] = tint[2] * brightness
      }
    }

    for (let side = 0; side < SIDES; side++) {
      const next = (side + 1) % SIDES
      const a = vertexBase + side
      const b = vertexBase + next
      const c = vertexBase + SIDES + side
      const d = vertexBase + SIDES + next
      const offset = indexBase + side * 6
      indices[offset] = a; indices[offset + 1] = b; indices[offset + 2] = c
      indices[offset + 3] = b; indices[offset + 4] = d; indices[offset + 5] = c
    }
    return true
  }

  function drawSegment(from, to, strength, branchLevel, taper = 1) {
    const fade = Math.max(0.06, strength * (1 - 0.045 * branchLevel))
    const coreRadius = 1.16 * taper * Math.max(0.26, 1 - branchLevel * 0.082)
    const glowRadius = coreRadius * 4.2
    const coreTint = [0.73 * fade, 0.9 * fade, 1.08 * fade]
    const glowTint = [0.031 * fade, 0.063 * fade, 0.16 * fade]

    if (writeSegment(core, coreSegments, from, to, coreRadius, coreRadius * 0.86, coreTint, false)) {
      coreSegments++
    }
    if (writeSegment(core, coreSegments, from, to, glowRadius, glowRadius * 0.86, glowTint, true)) {
      coreSegments++
    }
  }

  function updateBounds(target, count) {
    const geometry = target.geometry
    const positions = geometry.attributes.position.array
    const usedComponents = count * VERTICES_PER_SEGMENT * 3
    geometry.setDrawRange(0, count * INDICES_PER_SEGMENT)

    for (const [name, attribute] of [
      ['position', geometry.attributes.position],
      ['color', geometry.attributes.color],
      ['index', geometry.index]
    ]) {
      attribute.clearUpdateRanges()
      const size = name === 'index' ? count * INDICES_PER_SEGMENT : usedComponents
      if (size > 0) attribute.addUpdateRange(0, size)
      attribute.needsUpdate = true
    }
    if (!count) {
      geometry.boundingSphere.center.set(0, 0, 0)
      geometry.boundingSphere.radius = 0
      return
    }

    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < usedComponents; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2]
      minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z)
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z)
    }
    boundsCenter.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5)
    geometry.boundingSphere.center.copy(boundsCenter)
    geometry.boundingSphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + 2
  }

  function buildBolt(flash, strength, id) {
    const randomFor = part => random(seed + Math.imul(id + 1, 0x45d9f3b) + part)
    const mainSteps = 46
    const roughness = 13 + randomFor(1) * 11
    const lean = (randomFor(2) - .5) * 204
    const bend = 17 + randomFor(3) * 32
    let driftX = 0, driftZ = 0

    worldMain.length = 0
    localMain.length = 0
    for (let i = 0; i <= mainSteps; i++) {
      if (i > 0) {
        driftX = clamp(driftX * 0.78 + (randomFor(13 + i) - 0.5) * roughness, -34, 34)
        driftZ = clamp(driftZ * 0.76 + (randomFor(65 + i) - 0.5) * roughness, -34, 34)
      }
      const t = i / mainSteps
      const envelope = Math.sin(Math.PI * t) * 0.8 + 0.2
      worldMain.push(new Vector3(
        flash.x + lean*t + bend*Math.sin(t*7.7)*envelope + driftX,
        0,
        flash.z + driftZ * envelope
      ))
    }

    const impact = worldMain[mainSteps]
    const ground = groundAt?.(impact.x, impact.z)
    const groundY = Number.isFinite(ground) ? ground : 0
    const span = Math.max(0.5, flash.y - groundY)
    for (let i = 0; i <= mainSteps; i++) {
      const t = i / mainSteps
      const point = worldMain[i]
      point.y = flash.y - span * t
      localMain.push(scene.worldToLocal(point.clone()))
    }

    coreSegments = 0
    for (let i = 0; i < mainSteps; i++) {
      const t = (i + 0.5) / mainSteps
      drawSegment(localMain[i], localMain[i + 1], strength, 0, 0.74 + 0.26 * Math.sin(Math.PI * t))

      if (i === 5 || i === 12 || i === 19 || i === 28 || i === 33) {
        const side = i % 2 ? -1 : 1
        const forkLength = 6 + Math.floor(randomFor(125 + i) * 6)
        const source = worldMain[i]
        let previous = localMain[i]
        let branchX = 0, branchZ = 0
        for (let j = 0; j < forkLength; j++) {
          const progress = (j + 1) / forkLength
          branchX += side * (3 + randomFor(160 + i * 12 + j) * 14)
          branchZ += (randomFor(600 + i * 12 + j) - 0.5) * 29
          const point = new Vector3(
            source.x + branchX + 13*Math.sin(progress*8),
            source.y - (j + 1) * (5 + randomFor(1200 + i + j) * 4),
            source.z + branchZ
          )
          // Branch offsets are authored in world space like the main stroke.
          scene.worldToLocal(point)
          drawSegment(previous, point, strength, j + 1, 0.78)
          previous = point
        }
      }
    }

    updateBounds(core, coreSegments)
    built = true
    eventId = id
  }

  function update(camera, state) {
    if (disposed) return
    const bolt = clamp(state?.passage?.bolt ?? 0)
    const flash = state?.flash
    if (!(bolt > 0) || !flash || !Number.isInteger(flash.id) ||
        ![flash.x, flash.y, flash.z].every(Number.isFinite)) {
      group.visible = false
      return
    }

    if (!built || flash.id !== eventId) {
      const strength = Number.isFinite(flash.strength) ? clamp(flash.strength) : 1
      buildBolt(flash, strength, flash.id)
    }

    const time = Number.isFinite(state.time) ? state.time : 0
    const pulse = 0.97 + 0.03 * Math.sin(time * 8.4 + (seed | 0) * 0.031)
    coreMaterial.opacity = clamp(bolt * pulse)
    group.visible = true
  }

  function dispose() {
    if (disposed) return
    disposed = true
    group.visible = false
    group.removeFromParent()
    core.geometry.dispose()
    coreMaterial.dispose()
    group.clear()
    built = false
  }

  return {
    group,
    update,
    dispose,
    get visible() { return group.visible },
    get eventId() { return eventId }
  }
}
