import {
  Color, DepthTexture, DoubleSide, FloatType, HalfFloatType, LinearFilter, Mesh,
  NearestFilter, NoBlending, OrthographicCamera, PlaneGeometry, RenderTarget,
  Scene, ShaderMaterial, Vector2, Vector4
} from 'three'

// A thin lens with an entrance pupil in metres. The projection already
// accounts for zoom and film fit. Radius is in physical drawing-buffer pixels.
export function lensParameters(camera, height, { focus, aperture, maxRadius }, reversed, out = new Vector4()) {
  const { near, far } = camera
  if (!camera.isPerspectiveCamera || camera.isArrayCamera || !(near > 0 && far > near)) {
    throw new TypeError('The macro lens requires a single perspective camera')
  }
  if (![focus, aperture, maxRadius, height].every(Number.isFinite) ||
      focus <= 0 || aperture < 0 || maxRadius < 0 || height < 0) {
    throw new RangeError('Expected positive focus and non-negative aperture, radius and height')
  }
  const pixels = .5 * height * Math.abs(camera.projectionMatrix.elements[5])
  return out.set(focus / (reversed ? far : near), focus / (reversed ? near : far),
    .5 * aperture * pixels / focus, maxRadius)
}

const capture = /* glsl */ `
  uniform sampler2D frameLight, frameDepth;
  uniform vec4 optics, pixel;
  uniform vec2 origin;
  varying vec2 uvSky;

  // Interpolate inverse depth. This avoids subtracting two distances
  // near a 40 km far plane and stays well-conditioned at the focal plane.
  vec4 sampleFrame(vec2 p) {
    vec2 q = vec2(p.x, origin.x + origin.y * p.y);
    float z = texture2D(frameDepth, q).x;
    float radius = optics.z * (1. - mix(optics.x, optics.y, z));
    return vec4(texture2D(frameLight, q).rgb, clamp(radius, -optics.w, optics.w));
  }
`

const split = capture + /* glsl */ `
  uniform vec2 pupil;
  vec4 layerAt(vec2 p) {
    vec4 point = sampleFrame(p);
    float r = max(0., point.a * pupil.x);
    // Keep squared inverse radius independent of visibility. Fading a
    // sample here would make a *smaller* blur decode as a larger disc.
    float weight = step(.4, r) / max(.16, r * r);
    return vec4(point.rgb, 1.) * weight;
  }

  void main() {
    // Separate sides of the focal plane before any bilinear sampling.
    // Thin, sharp cutouts must contribute neither bright nor dark fringes.
    vec2 p = (floor(uvSky / pixel.zw) * 2. + 1.) * pixel.xy;
    vec2 h = .5 * pixel.xy;
    vec4 a = layerAt(p - h);
    vec4 b = layerAt(p + vec2(h.x, -h.y));
    vec4 c = layerAt(p + vec2(-h.x, h.y));
    vec4 d = layerAt(p + h);
    gl_FragColor = .25 * (a + b + c + d);
  }
`

// Full-frame foreground searches are especially expensive: the near plane
// alone can saturate the radius budget even with no foreground in the shot.
// Four bilinear reads below cover all nine neighbouring 40 px tiles.
const footprint = /* glsl */ `
  uniform sampler2D layer;
  uniform vec4 pixel;
  uniform vec2 tile;
  varying vec2 uvSky;

  void main() {
    vec2 grid = floor(uvSky / tile) * 20.;
    float occupied = 0.;
    for (int y = 0; y < 10; y++) {
      for (int x = 0; x < 10; x++) {
        vec2 p = grid + vec2(float(x), float(y)) * 2. + vec2(1.);
        occupied = max(occupied, texture2D(layer, p * pixel.zw).a);
      }
    }
    gl_FragColor = vec4(step(.0000001, occupied));
  }
`

const gather = /* glsl */ `
  uniform sampler2D layer, mask;
  uniform vec4 pixel;
  uniform vec2 pupil, tile;
  varying vec2 uvSky;

  bool emptyTile(vec2 grid) {
    // Include the feather and bilinear support in the 40 px bound.
    if (pupil.x > 0. || pupil.y > 36.) return false;
    vec2 p = floor(grid / 20.) * tile;
    float signal = texture2D(mask, p).x + texture2D(mask, p + tile).x;
    signal += texture2D(mask, p + vec2(tile.x, 0.)).x;
    signal += texture2D(mask, p + vec2(0., tile.y)).x;
    return signal < .125;
  }

  void main() {
    // Integrate contiguous squares of source radiance. At larger openings
    // one bilinear fetch integrates four half-resolution cells exactly.
    // Anchoring the cells to the source keeps isolated lights round.
    vec2 grid = floor(uvSky / pixel.zw);
    if (emptyTile(grid)) {
      gl_FragColor = vec4(0.);
      return;
    }
    float stepPx = 2. + step(12., pupil.y) * 2.;
    vec2 shift = (stepPx - 2.) * (.5 - fract(grid * .5) * 2.);
    float feather = .61 * stepPx;
    float extent = pupil.y + feather;
    int reach = int(ceil(extent / stepPx));
    vec4 light = vec4(0.);
    for (int y = -reach; y <= reach; y++) {
      for (int x = -reach; x <= reach; x++) {
        vec2 delta = vec2(float(x), float(y)) * stepPx + shift;
        float distancePx = length(delta);
        if (distancePx <= extent) {
          vec4 tap = textureLod(layer, uvSky + delta * (.5 * pixel.zw), 0.);
          float radius = min(pupil.y, 1. / sqrt(max(tap.a, .000001)));
          float blend = smoothstep(.55, 2.25, radius);
          float cell = max(1., tap.a * .25 * stepPx * stepPx);
          light += tap * (blend / cell) * smoothstep(-feather, feather, radius - distancePx);
        }
      }
    }
    light *= stepPx * stepPx / 3.14159265;
    gl_FragColor = light / max(light.a, 1.);
  }
`

const compose = separate => capture + /* glsl */ `
  uniform sampler2D foreground, background;
  ${separate ? 'uniform sampler2D particleLight; uniform vec2 overlay;' : ''}

  vec4 behind(vec2 p, float depth) {
    vec4 point = sampleFrame(p);
    return vec4(point.rgb, 1.) * step(depth, point.a);
  }

  void main() {
    vec4 sharp = sampleFrame(uvSky);
    vec2 p = uvSky * pixel.zw / (2. * pixel.xy);
    vec2 h = pixel.zw * .44;
    vec4 a = texture2D(background, p - h);
    vec4 b = texture2D(background, p + vec2(h.x, -h.y));
    vec4 c = texture2D(background, p + vec2(-h.x, h.y));
    vec4 d = texture2D(background, p + h);
    vec4 back = .25 * (a + b + c + d);
    vec4 front = texture2D(foreground, p);
    // Recover the obscured background under small, strongly defocused
    // objects even when the background is itself on the focal plane.
    if (sharp.a < -2. && back.a < .19 && front.a < .99) {
      vec2 reach = pixel.xy * max(2., -sharp.a * .8);
      float cutoff = .4 * sharp.a;
      vec4 fill = behind(uvSky - reach, cutoff);
      fill += behind(uvSky + vec2(reach.x, -reach.y), cutoff);
      fill += behind(uvSky + vec2(-reach.x, reach.y), cutoff);
      fill += behind(uvSky + reach, cutoff);
      back += fill * (.19 - back.a);
    }
    float blur = max(smoothstep(.45, 2.15, sharp.a), smoothstep(2., 3., -sharp.a)) *
      smoothstep(.001, .19, back.a);
    vec3 surface = mix(sharp.rgb, back.rgb / max(back.a, .0001), blur);
    float cover = min(1., front.a * 1.025);
    vec3 light = mix(surface, front.rgb / max(front.a, .0001), cover);
    ${separate ? `
    if (overlay.x > 0.) {
      vec2 uv = vec2(uvSky.x, origin.x + origin.y * uvSky.y);
      vec4 drops = texture2D(particleLight, uv);
      light = light * (1. - drops.a) + drops.rgb;
    }` : ''}
    gl_FragColor = vec4(light, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function glMaterial(uniforms, fragmentShader) {
  return new ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 uvSky; void main(){uvSky=uv; gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader
  })
}

/**
 * Optional full-frame pass for the perspective close-up. Feed it the stock
 * linear-light weather scene after updating the sky and precipitation.
 * The woodland supplies a separate particle scene. Its sprites carry their
 * own optical footprint and use the original opaque depth for occlusion.
 */
export async function createLens(renderer, makeAir) {
  if (renderer.isWebGPURenderer) await renderer.init()
  const gpu = !!renderer.backend?.isWebGPUBackend
  if (!gpu && !renderer.isWebGLRenderer) throw new TypeError('Expected native WebGPU or WebGL2')
  if (!gpu && renderer.extensions && !renderer.extensions.has('EXT_color_buffer_float')) {
    throw new Error('The macro lens requires renderable half-float textures')
  }
  const factory = gpu ? (await import('./lens-gpu.js')).gpuMaterial : glMaterial
  const depth = new DepthTexture(1, 1, FloatType)
  depth.minFilter = depth.magFilter = NearestFilter
  const hdr = { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter }
  const frame = new RenderTarget(1, 1, { ...hdr, depthTexture: depth })
  const half = () => new RenderTarget(1, 1, { ...hdr, depthBuffer: false })
  const layer = half(), foreground = half(), background = half()
  const mask = new RenderTarget(1, 1, { depthBuffer: false })
  const tile = new Vector2()
  const size = new Vector2(), optics = new Vector4(), pixel = new Vector4(), pupil = new Vector2()
  const uniforms = Object.fromEntries(Object.entries({
    frameLight: frame.texture, frameDepth: depth, layer: layer.texture,
    foreground: foreground.texture, background: background.texture, mask: mask.texture, tile,
    origin: gpu ? new Vector2(1, -1) : new Vector2(0, 1), optics, pixel, pupil
  }).map(([name, value]) => [name, { value }]))
  const geometry = new PlaneGeometry(2, 2)
  const eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const passes = []
  function pass(name, source, refs = uniforms) {
    const stage = new Scene()
    const material = factory(refs, source, name)
    material.name = 'Macro lens ' + name
    material.depthTest = material.depthWrite = false
    material.toneMapped = name === 'output'
    material.side = DoubleSide
    material.blending = NoBlending
    const quad = new Mesh(geometry, material)
    quad.frustumCulled = false
    stage.add(quad)
    passes.push(material)
    return stage
  }
  const air = makeAir?.({ renderer, uniforms, gpu, pass: (name, source, refs) =>
    ({ scene: pass(name, source, refs), camera: eye }) })
  const light = air ? { ...uniforms, frameLight: { value: air.lit.texture } } : uniforms
  const prepare = pass('split', split, light)
  const mark = pass('footprint', footprint)
  const aperture = pass('gather', gather)
  const overlay = new Vector2(), colour = new Color()
  const output = pass('output', compose(!!air), air ? {
    ...light, particleLight: { value: frame.texture }, overlay: { value: overlay }
  } : light)
  let disposed = false

  function render(scene, camera, settings) {
    if (disposed) throw new Error('The macro lens was disposed')
    const destination = renderer.getRenderTarget()
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel()
    if (destination) size.set(Math.max(1, destination.width >> mip), Math.max(1, destination.height >> mip))
    else renderer.getDrawingBufferSize(size)
    const w = size.x, h = size.y
    lensParameters(camera, h, settings, renderer.reversedDepthBuffer || renderer.capabilities?.reversedDepthBuffer, optics)
    const near = Math.min(optics.w, optics.z * Math.max(0, settings.focus / camera.near - 1))
    const far = Math.min(optics.w, optics.z * Math.max(0, 1 - settings.focus / camera.far))
    const particles = air && settings.particles
    if (!w || !h || Math.max(near, far) <= .45) {
      if (particles) scene.add(particles)
      try { return renderer.render(scene, camera) }
      finally { if (particles) particles.removeFromParent() }
    }
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2)
    frame.setSize(w, h)
    for (const target of [layer, foreground, background]) target.setSize(hw, hh)
    mask.setSize(Math.ceil(hw / 20), Math.ceil(hh / 20))
    tile.set(1 / mask.width, 1 / mask.height)
    pixel.set(1 / w, 1 / h, 1 / hw, 1 / hh)
    const auto = renderer.autoClear, xr = renderer.xr.enabled, mrt = renderer.getMRT?.()
    try {
      renderer.xr.enabled = false
      if (mrt) renderer.setMRT(null)
      renderer.autoClear = true
      renderer.setRenderTarget(frame)
      renderer.render(scene, camera)
      air?.render(camera, w, h, settings)
      // The air pass has consumed the opaque colour. Reuse its allocation
      // for premultiplied spray, preserving the original depth attachment.
      overlay.x = particles ? 1 : 0
      if (particles) {
        const alpha = renderer.getClearAlpha()
        renderer.getClearColor(colour)
        try {
          renderer.setRenderTarget(frame)
          renderer.autoClear = false
          renderer.setClearColor(0, 0)
          renderer.clear(true, false, false)
          renderer.render(particles, camera)
        } finally {
          renderer.setClearColor(colour, alpha)
          renderer.autoClear = true
        }
      }
      for (const sign of [-1, 1]) {
        pupil.set(sign, sign < 0 ? near : far)
        renderer.setRenderTarget(layer)
        renderer.render(prepare, eye)
        if (sign < 0) {
          renderer.setRenderTarget(mask)
          renderer.render(mark, eye)
        }
        renderer.setRenderTarget(sign < 0 ? foreground : background)
        renderer.render(aperture, eye)
      }
      renderer.setRenderTarget(destination, face, mip)
      renderer.autoClear = auto
      renderer.render(output, eye)
    } finally {
      renderer.autoClear = auto
      renderer.xr.enabled = xr
      if (mrt) renderer.setMRT(mrt)
      if (renderer.getRenderTarget() !== destination) renderer.setRenderTarget(destination, face, mip)
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    for (const material of passes) material.dispose()
    geometry.dispose()
    air?.dispose()
    for (const target of [frame, layer, foreground, background, mask]) target.dispose()
  }
  return { render, dispose, air, surface: { scene: output, image: light.frameLight.value } }
}
