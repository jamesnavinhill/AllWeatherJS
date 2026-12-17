import { DoubleSide, NodeMaterial } from 'three/webgpu'
import { attribute, varying, positionLocal, sampler, texture, uniform, uv, vec4, wgslFn } from 'three/tsl'
import { assembleSkyShader } from '../src/gpu/assemble.js'

// Keep the optical model identical on both backends. WebGPU loads depth
// directly by integer pixel coordinate, without a filtering sampler.
export function gpuMaterial(refs, source, name) {
  const { wgsl, controls, images } = assembleSkyShader(source, 'macro_' + name)
  const body = wgsl.replaceAll('frameDepth: texture_2d<f32>', 'frameDepth: texture_depth_2d')
    .replace('textureSampleLevel(frameDepth, frameDepthSampler, q, 0.).x',
      'textureLoad(frameDepth, clamp(vec2i(q * vec2f(textureDimensions(frameDepth))), ' +
      'vec2i(0), vec2i(textureDimensions(frameDepth)) - 1), 0)')
    .replaceAll(', frameDepthSampler: sampler', '').replaceAll(', frameDepthSampler', '')
  const args = [uv()]
  for (const { name, type } of controls) {
    const field = refs[name]
    args.push(field.attribute ? varying(attribute(field.attribute, type)) : uniform(field.value, type))
  }
  for (const { name } of images) {
    const node = texture(refs[name].value)
    args.push(node)
    if (name !== 'frameDepth') args.push(sampler(node))
  }
  const material = new NodeMaterial()
  material.side = DoubleSide
  material.vertexNode = ['output', 'air', 'season', 'glass'].includes(name)
    ? vec4(positionLocal.xy, 0, 1)
    : vec4(positionLocal.x, positionLocal.y.negate(), 0, 1)
  material.fragmentNode = wgslFn(body)(...args)
  return material
}
