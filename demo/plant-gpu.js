import {DoubleSide} from 'three';
import {NodeMaterial} from 'three/webgpu';
import {attribute,normalGeometry,positionGeometry,uv,varying,uniform,
  cameraViewMatrix,cameraProjectionMatrix,cameraPosition,viewportCoordinate,
  texture,sampler,wgslFn,vec2,vec3,vec4,dot,sin} from 'three/tsl';
import {assembleSkyShader} from '../src/gpu/assemble.js';
import {inputs} from './plant.js';

// Site positions are in metres from the clearing origin, common to all
// draws including the solar camera. No scene transformations are baked
// into the normal field when changing from daylight to a lamp or moon.
export function makeMaterialGPU(name,fragment,u,drop=false){
  const source='varying vec2 uvSky;\n'+inputs.replace(/varying/g,'uniform')+fragment;
  const {wgsl,controls,images}=assembleSkyShader(source,name);
  const links=new Map();
  function link(key,type){
    if(links.has(key))return links.get(key);
    const ref=u[key];
    if(!ref)throw Error('Missing woodland input '+key);
    const node=uniform(ref.value,ref.value?.isColor?'color':type);
    node.onRenderUpdate(()=>ref.value);
    links.set(key,node);return node;
  }
  const pos=positionGeometry,n=normalGeometry;
  const bio=attribute('bio','vec4'),dye=attribute('dye','vec4');
  let at,norm=n;
  if(drop){
    const c=attribute('centre','vec4'),axis=attribute('axis','vec4'),v=axis.xyz;
    const t=dot(pos,v);
    const width=bio.z.mul(t).mul(t.mul(.16).add(.24)).negate().add(1);
    const slope=bio.z.mul(t.mul(.32).add(.24));
    const lift=t.mul(width).add(t.mul(t).negate().add(1).mul(slope)).div(axis.w);
    at=c.xyz.add(pos.mul(width).add(v.mul(t).mul(axis.w.sub(width))).mul(c.w));
    norm=n.add(v.mul(lift.sub(t)));
  }else{
    const b=link('breeze','vec4');
    const phase=dot(pos,vec3(.69,.45,.87)).add(b.x.mul(1.72));
    const swing=sin(phase).mul(.66).add(sin(phase.mul(2.34).add(pos.z)).mul(.34));
    const drift=b.yz.mul(bio.w);
    at=pos.add(vec3(swing.mul(drift.x),drift.x.mul(.31).mul(sin(phase.mul(1.26))),swing.mul(drift.y)));
  }
  const refs={site:varying(at),orientation:varying(norm),tissue:varying(bio),
    chart:varying(uv()),ink:varying(dye),eyePoint:cameraPosition,pixelUV:viewportCoordinate.xy};
  const params=[vec2(0),...controls.map(({name,type})=>refs[name]??link(name,type))];
  for(const image of images){
    const node=texture(u[image.name].value);
    params.push(node,sampler(node));
  }
  const mat=new NodeMaterial();
  mat.side=DoubleSide;
  mat.name=name;
  mat.vertexNode=cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(at,1));
  mat.fragmentNode=wgslFn(wgsl)(...params);
  return mat;
}
