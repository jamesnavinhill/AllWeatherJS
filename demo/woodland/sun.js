import {
  Color,Vector3,Vector4,OrthographicCamera,RenderTarget,
  LinearFilter,NearestFilter,NoColorSpace,NoToneMapping
} from 'three';
import {localAirGLSL} from '../../src/local-air.js';
import {canopyGLSL} from './canopy.js';

const axes=/* glsl */`
uniform vec3 sunOrigin,sunAcross,sunRise,sunDepth;
vec3 projectGrove(vec3 p){
  vec3 q=p-sunOrigin;
  return vec3(dot(q,sunAcross),dot(q,sunRise),dot(q,sunDepth))+vec3(.5);
}
`;
const depth=axes+/* glsl */`
void main(){
  float z=clamp(projectGrove(site).z,.0,1.)*255.;
  gl_FragColor=vec4(floor(z)/255.,fract(z),1.,1.);
}
`;
export const field=axes+canopyGLSL+/* glsl */`
uniform vec3 eyePoint;
uniform sampler2D groveMap;
uniform vec3 keyDir,beam,dome,skyMist,shaft;
uniform vec4 climate,breeze,season;
uniform float texel;

float groveTap(vec2 t,float z){
  vec2 value=textureLod(groveMap,t,0.).rg;
  return step(z,dot(value,vec2(1.,.00392156863)));
}
float available(vec3 s){
  return 1.-smoothstep(.428,.495,max(abs(s.x-.5),abs(s.y-.5)));
}
float surfaceSun(vec3 p,vec3 n){
  vec3 s=projectGrove(p);
  float cosine=abs(dot(keyDir,n));
  float slope=sqrt(max(0.,1.-cosine*cosine))/max(.19,cosine);
  float z=s.z-.000071-texel*(.27+.79*slope);
  // Filter the visibility tests, never interpolated packed depths.
  // Sub-texel motion matters most on the few centimetres of a macro leaf.
  vec2 grid=s.xy/texel-vec2(.5);
  vec2 at=(floor(grid)+vec2(.5))*texel;
  vec2 w=fract(grid);
  float a=mix(groveTap(at,z),groveTap(at+vec2(texel,0.),z),w.x);
  float b=mix(groveTap(at+vec2(0.,texel),z),groveTap(at+vec2(texel),z),w.x);
  return mix(.12,mix(a,b,w.y),available(s));
}
float interlace(vec2 coord){
  return fract(52.982*fract(dot(floor(coord),vec2(.06711056,.00583715))));
}
`+localAirGLSL;

const ref=value=>({value});
const v=()=>ref(new Vector3());
const center=new Vector3(0,5,-4);
const size=34,span=64;
export function makeSun(renderer,world,makeMaterial,quality){
  const u={sunAcross:v(),sunRise:v(),sunDepth:v(),sunOrigin:ref(center),
    keyDir:v(),shaft:v(),beam:v(),dome:v(),skyMist:v(),climate:ref(new Vector4()),
    breeze:ref(new Vector4()),season:ref(new Vector4()),texel:ref(0),groveMap:ref(null)};
  const shadow=new OrthographicCamera(-size/2,size/2,size/2,-size/2,.01,span);
  const target=new RenderTarget(1,1,{minFilter:LinearFilter,magFilter:NearestFilter,
    colorSpace:NoColorSpace,depthBuffer:true});
  target.texture.name='Canopy · solar distance';
  u.groveMap.value=target.texture;
  const caster=makeMaterial('occlusion',depth,u);
  function detail(value){
    const edge=value==='high'?2048:value==='medium'?1280:768;
    target.setSize(edge,edge);u.texel.value=1/edge;
    previous=undefined;
  }
  let previous,windX,windZ,leafWater;
  detail(quality);
  const oldColour=new Color(),last=new Vector3();
  function update(s,theme){
    const ray=u.keyDir.value;
    ray.copy(s.night>.7?s.moon:s.sun).normalize();
    if(ray.y<.03){ray.y=.03;ray.normalize()}
    const flash=s.charge;
    const opening=1-Math.min(1,Math.max(0,(s.clouds-.49)/.29));
    const direct=(2.65+.54*opening)*s.sunlight+.33*s.moonlight;
    u.beam.value.set(s.tint.r,s.tint.g,s.tint.b).multiplyScalar(direct);
    if(s.night>.7)u.beam.value.set(.136,.205,.384).multiplyScalar(s.moonlight);
    // At peak discharge the channel becomes the dominant key. Reuse the
    // existing canopy map so wet leaves and their shadows turn together.
    const hit=s.strike,peak=hit?.returnStroke??0;
    if(peak>.025){
      const p=hit.source;
      flashDirection.set((hit.cloudX??p.x)-center.x,p.y-center.y,(hit.cloudZ??p.z)-center.z).normalize();
      ray.lerp(flashDirection,Math.min(1,peak*2)).normalize();
      u.beam.value.multiplyScalar(1-peak).addScaledVector(lightning,peak*3.48);
    }
    const dry=1-s.wetness;
    u.dome.value.set(.79+.12*dry,.96,1.08).multiplyScalar(s.ambient*(1.43+.82*s.rain+.58*s.storm));
    u.dome.value.addScaledVector(lightning,flash);
    u.shaft.value.copy(u.beam.value).multiplyScalar(1.31*opening*opening);
    const sunlight=opening*s.daylight;
    u.skyMist.value.set(s.horizon.r*(.81+.22*sunlight),s.horizon.g*.99,s.horizon.b*(.94-.3*sunlight));
    u.skyMist.value.addScaledVector(u.dome.value,.087+.078*s.storm);
    u.skyMist.value.addScaledVector(lightning,.64*flash);
    const sunbreak=s.sunset*opening*(1-s.night);
    const palette=u.season.value;
    palette.set(theme==='spring'?1:0,theme==='autumn'?1:0,theme==='winter'?1:0,sunbreak);
    if(theme==='autumn'){
      const {dome,skyMist,beam,shaft}=u;
      dome.value.x*=1+.44*sunbreak;
      dome.value.y*=1-.15*sunbreak;
      dome.value.z*=1-.18*sunbreak;
      beam.value.x*=1+.54*sunbreak;
      beam.value.z*=1-.48*sunbreak;
      shaft.value.copy(beam.value).multiplyScalar(opening*opening*1.65);
      skyMist.value.lerp(golden,sunbreak*.9);
    }else if(theme==='winter'){
      u.dome.value.multiply(frost);
      u.skyMist.value.multiply(ice);
      u.skyMist.value.lerp(rose,.25*sunbreak);
    }else if(theme==='spring'){
      u.skyMist.value.lerp(blossom,.32*s.sunlight);
      u.dome.value.x*=1.13;
    }else if(theme==='summer'){
      u.beam.value.multiplyScalar(1.12);
      u.dome.value.multiply(summer);
    }else if(theme==='after'||theme==='blue'){
      palette.x=-1;
      if(theme==='blue'){
        u.skyMist.value.addScaledVector(moonMist,s.moonlight);
        u.dome.value.addScaledVector(moonMist,.68*s.moonlight);
        u.shaft.value.copy(u.beam.value).multiplyScalar(1.62*opening);
      }
    }
    const fog=.041+.145*s.fog+.104*s.rain+.033*s.snow+.101*s.snow**3+.057*s.rain**4+.016*palette.y*sunbreak;
    u.climate.value.set(s.leafWater,fog,Math.max(s.snow*.58,s.snowCover),s.wetness);
    u.breeze.value.set(s.time,s.windX,s.windZ,s.rain);
    if(previous===s.time&&last.distanceToSquared(ray)<1.e-12&&
      windX===s.windX&&windZ===s.windZ&&leafWater===s.leafWater)return;
    previous=s.time;last.copy(ray);windX=s.windX;windZ=s.windZ;leafWater=s.leafWater;
    shadow.position.copy(center).addScaledVector(ray,span*.5);
    shadow.lookAt(center);shadow.updateMatrixWorld();
    u.sunAcross.value.setFromMatrixColumn(shadow.matrixWorld,0).divideScalar(size);
    u.sunRise.value.setFromMatrixColumn(shadow.matrixWorld,1)
      .multiplyScalar((renderer.isWebGPURenderer?-1:1)/size);
    u.sunDepth.value.copy(ray).multiplyScalar(-1/span);
    const dst=renderer.getRenderTarget(),alpha=renderer.getClearAlpha(),tone=renderer.toneMapping;
    const material=world.overrideMaterial,clear=renderer.autoClear;
    renderer.getClearColor(oldColour);
    try{
      world.overrideMaterial=caster;
      renderer.autoClear=true;
      renderer.toneMapping=NoToneMapping;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0xffffff,1);
      renderer.render(world,shadow);
    }finally{
      renderer.setRenderTarget(dst);
      renderer.setClearColor(oldColour,alpha);
      world.overrideMaterial=material;
      renderer.toneMapping=tone;
      renderer.autoClear=clear;
    }
  }
  return {u,update,detail,invalidate(){previous=undefined},dispose(){target.dispose();caster.dispose()}};
}
const lightning=new Vector3(.69,.85,1.18);
const flashDirection=new Vector3();
const moonMist=new Vector3(.036,.09,.19);
const golden=new Vector3(1.,.43,.107),frost=new Vector3(.54,.72,1.37);
const ice=new Vector3(.55,.74,1.41),rose=new Vector3(.94,.38,.54);
const blossom=new Vector3(.83,.71,.67),summer=new Vector3(1.13,1.06,1.02);
