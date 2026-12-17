import {DoubleSide, NodeMaterial} from 'three/webgpu';
import {
  attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cos, dot, floor, normalize,
  normalGeometry, positionGeometry, sampler, sign, sin, texture, uniform, uv, varying, vec2, vec3, vec4, wgslFn
} from 'three/tsl';
import {assembleSkyShader} from '../src/gpu/assemble.js';
import {stormBendGLSL} from '../src/storm-front.js';

// The three materials share their complete lighting model with WebGL. Only
// the demo's two compile-time switches and its geometry inputs differ.
function specialize(fragment,flags){
  const keep=[true];
  const body=fragment.split('\n').filter(line=>{
    const [tag,name]=line.trim().split(/\s+/);
    if(tag==='#ifdef')keep.push(keep.at(-1)&&!!flags[name]);
    else if(tag==='#else')keep.push(!keep.pop()&&keep.at(-1));
    else if(tag==='#endif')keep.pop();
    else return keep.at(-1);
    return false;
  }).join('\n');
  return 'varying vec2 uvSky; uniform vec3 eyePosition;\n'+body
    .replace(/\bcameraPosition\b/g,'eyePosition')
    .replace(/\bvarying\b/g,'uniform');
}

export function valleyMaterial(fragment,refs,flags){
  const name=flags.FIR?'stand':flags.WATER?'reservoir':'watershed';
  const {wgsl,controls,images}=assembleSkyShader(specialize(fragment,flags),name);
  const links=new Map();
  function link(key,type){
    if(links.has(key))return links.get(key);
    const ref=refs[key];
    if(!ref)throw new TypeError('Missing valley uniform '+key);
    const node=uniform(ref.value,ref.value?.isColor?'color':type);
    node.onRenderUpdate(()=>ref.value);
    links.set(key,node);
    return node;
  }
  const pos=positionGeometry;
  let site=pos;
  const inputs={eyePosition:cameraPosition,green:1};
  if(flags.FIR){
    const root=attribute('root','vec4'),grain=attribute('grain','vec3');
    const a=grain.x.mul(6.28).add(pos.y.mul(grain.z).mul(.085));
    const side=vec2(cos(a).mul(pos.x).add(sin(a).mul(pos.z)),
      cos(a).mul(pos.z).sub(sin(a).mul(pos.x)));
    const sway=sin(dot(root.xz,vec2(.17,.14)).add(link('time','float').mul(1.7)));
    const bend=assembleSkyShader('varying vec2 uvSky;'+stormBendGLSL+
      'void main(){gl_FragColor=vec4(stormBend(uvSky),0.,0.);}','crownBend');
    const wave=wgslFn(bend.wgsl)(root.xz,...bend.controls.map(({name,type})=>link(name,type))).xy;
    const offset=side.mul(grain.z.mul(.58).add(.76))
      .add(link('wind','vec2').mul(.0023).mul(sway).add(wave).mul(pos.y).mul(pos.y));
    site=vec3(offset.x,pos.y,offset.y).mul(root.w).add(root.xyz);
    inputs.n=varying(normalize(vec3(side.x,0,side.y)).mul(sign(uv().x.sub(.5))));
    inputs.green=varying(grain.y.mul(.68).add(.63));
    inputs.tile=varying(vec2(uv().x.add(floor(grain.x.mul(4))).mul(.25),uv().y));
  }else inputs.n=varying(normalGeometry);
  inputs.site=varying(site);
  const params=[vec2(0),...controls.map(({name,type})=>inputs[name]??link(name,type))];
  for(const image of images){
    const ref=refs[image.name];
    const node=texture(ref.value);
    // The sky exchanges its current and previous targets after each march.
    if(image.name==='skyTexture')node.onRenderUpdate(()=>ref.value);
    params.push(node,sampler(node));
  }
  const material=new NodeMaterial();
  material.name=name;
  material.side=DoubleSide;
  material.vertexNode=cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(site,1));
  // The cutout sample precedes all divergent flow. It needs real derivatives
  // so distant needles filter to their coverage instead of sparkling.
  const source=wgsl.replace(/textureSampleLevel\(firAtlas, firAtlasSampler, tile, 0\.\)/g,
    'textureSample(firAtlas, firAtlasSampler, tile)');
  material.fragmentNode=wgslFn(source)(...params);
  return material;
}
