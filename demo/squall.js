import {
  DoubleSide,InstancedBufferGeometry,InstancedBufferAttribute,Mesh,PlaneGeometry,
  ShaderMaterial,Vector3,Vector4
} from 'three';
import {dice} from './botany.js';

// Extra airborne detail above the collision field's normal range. The
// geometry is seeded once. Frustum clipping, the scene depth test, wind
// transport and projected shutter footprints all happen on the GPU.
export const flight=/*glsl*/`
uniform vec4 spray,transport,optic,storm;
uniform vec3 eye,across,upward,back;
// In the core of a gust the snow rolls over a horizontal axis. A smooth
// zero slope at the cell border lets particles leave through either side.
vec3 eddy(vec3 p,float time,float r,float force){
  float span=.54*r;
  vec2 q=(p.xy+vec2(.56*time+.24*p.z,.21*p.z+.19*sin(time)))/span;
  vec2 rel=fract(q)-.5;
  float influence=max(0.,1.-4.*dot(rel,rel));
  float signY=1.-2.*step(.5,fract(.5*floor(q.y)));
  float a=signY*force*(3.46+.76*sin(time*1.35+.47*p.z))*influence*influence;
  vec2 next=rel*cos(a)+vec2(-rel.y,rel.x)*sin(a);
  return p+vec3((next-rel)*span,0.);
}
vec4 positionInAir(vec4 seed,vec2 uv){
  bool leaf=seed.w<0.;
  float n=abs(seed.w);
  float phase=n*253.71;
  float t=spray.x;
  float cold=spray.y;
  float gust=storm.x;
  float r=spray.z;
  float mass=fract(phase*.83);
  float drag=mix(.47+.25*n,.77+.22*n,cold);
  float speed=mix(6.6+3.46*mass,.54+1.32*mass,cold);
  bool mist=mass<.013&&!leaf;
  if(mist){speed=.37+n;drag=.42+.17*n;}
  if(leaf){speed=.42+mass*1.52;drag=.37+.38*n;}
  vec3 extent=vec3(2.,1.24,2.)*r;
  vec3 drift=vec3(transport.x*drag,-t*speed,transport.y*drag);
  vec3 local=(fract(seed.xyz+(drift-eye)/extent)-.5)*extent;
  vec3 centre=local+eye;
  vec3 velocity=vec3(transport.z*drag,-speed,transport.w*drag);
  float tide=dot(centre,vec3(.39,.19,.25))+.77*t;
  float curl=sin(tide)+.42*cos(2.12*tide-.51*t);
  float whirl=phase+(1.04+1.77*mass)*t;
  float spin=(leaf?1.:cold)*(.18+.43*mass)*(.23+.77*gust);
  vec3 roll=vec3(cos(whirl),sin(whirl),sin(whirl*.73+phase));
  vec3 lift=vec3(-.32*curl,.52*curl,sin(.75*tide));
  centre+=spin*(roll+lift)+vec3(0.,0.,.34*gust*curl);
  velocity+=spin*(vec3(-roll.y,roll.x,.73*cos(whirl*.73+phase))*(1.04+1.77*mass)+lift);
  if(cold>.5||leaf){
    float turn=gust*(.61+.39*n);
    vec3 tail=eddy(centre-.016*velocity,t-.016,r,turn);
    centre=eddy(centre,t,r,turn);
    velocity=(centre-tail)*62.5;
  }else{
    velocity.x+=gust*(curl*1.33+sin(tide*1.38)*1.5);
  }
  vec3 rel=centre-eye;
  float z=max(.01,-dot(rel,back));
  float reach=length(local.xz)/r;
  float height=abs(local.y)/(.62*r);
  float fade=(1.-smoothstep(.72,1.,reach))*(1.-smoothstep(.66,1.,height));
  fade*=smoothstep(storm.z,storm.z*2.35,z);
  if(fade<=.00001||(leaf&&storm.w<=0.))return vec4(eye+back,0.);
  float pixel=z/optic.z;
  float blur=min(optic.w*pixel,optic.y*abs(1.-z/optic.x));
  float alpha=0.;
  vec3 x=vec3(0.);
  vec3 y=vec3(0.);
  if(mist){
    float size=r*(.115+.178*n);
    x=across*size+upward*(.19*curl*size);
    y=upward*size*(.15+.37*n);
    alpha=fade*gust*(.049+.096*n);
  }else if(leaf){
    float angle=phase+1.88*t+1.34*curl;
    float size=(.055+.066*n)*(1.+.21*curl);
    x=(across*cos(angle)+upward*sin(angle))*size*(.35+.44*abs(sin(whirl)));
    y=(upward*cos(angle)-across*sin(angle))*size;
    alpha=-.96*fade*storm.w;
  }else if(cold>.5){
    float radius=(.012+.06*mass*mass)*spray.w;
    float size=sqrt(radius*radius+blur*blur);
    float h=.006*length(velocity);
    vec3 along=normalize(velocity-back*dot(velocity,back)+.0001*upward);
    x=normalize(cross(along,back))*size;
    y=along*(size+min(h,.93*size));
    alpha=fade*(.34+.63*n)*min(1.,radius/max(.001,size));
  }else{
    float size=max(1.95*pixel,sqrt(.000012+blur*blur))*(.82+.53*mass);
    vec3 along=velocity-back*dot(velocity,back);
    x=normalize(cross(along+.00001*upward,back))*size;
    y=along*storm.y*(.48+.85*mass);
    alpha=fade*(.145+.55*n)*(.61+.39*mass)*min(1.,.012/size);
    if(optic.x<1.)alpha*=.52;
  }
  float sheet=.76+.62*sin(tide+1.04*curl);
  float weight=mix(.73+.27*sheet,sheet,gust);
  vec3 position=centre+x*(uv.x-.5)+y*(uv.y-.5);
  return vec4(position,alpha*weight+(mist?2.:0.));
}
`;
export const sprayColour=/*glsl*/`
uniform vec4 radiance;
vec4 paintAir(vec2 coord,float alpha){
  vec2 p=coord*2.-1.;
  float a=abs(alpha);
  vec3 col=radiance.rgb;
  if(alpha>=1.99){
    a=max(0.,alpha-2.)*exp(-3.76*dot(p,p));
    col*=vec3(.69,.78,.88);
  }else if(alpha<0.){
    float size=1.-abs(p.y);
    float lobe=.73+.18*cos(p.y*11.+p.x);
    float leaf=1.-smoothstep(-.075,.075,abs(p.x)-lobe*sqrt(max(0.,size))+.15*p.y);
    float rib=1.-smoothstep(.02,.096,abs(p.x));
    col*=mix(vec3(.33,.041,.002),vec3(.98,.35,.017),.5+.34*p.y+.16*rib);
    a*=leaf;
  }else if(radiance.w>.5){
    float d=dot(p,p);
    a*=exp(-2.01*d)*(1.-smoothstep(.49,1.,d));
  }else{
    a*=exp(-4.3*p.x*p.x)*(1.-p.y*p.y);
  }
  return vec4(col,a);
}
`;
function glMaterial(u){
  return new ShaderMaterial({
    uniforms:u,
    vertexShader:`
      attribute vec4 grain;
      varying vec3 streak;
      ${flight}
      void main(){
        vec4 q=positionInAir(grain,uv);
        streak=vec3(uv,q.w);
        gl_Position=projectionMatrix*viewMatrix*vec4(q.xyz,1.);
      }`,
    fragmentShader:`
      varying vec3 streak;
      ${sprayColour}
      void main(){
        gl_FragColor=paintAir(streak.xy,streak.z);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
}

// A gust is local. The speed control sets the mean wind at ten metres.
// advect() runs once per simulation substep before impacts and leaf motion.
export function gust(s,theme){
  const t=s.time;
  const snow=s.snow**2,rain=s.rain**3;
  const autumn=theme==='autumn'?1:0;
  const strength=Math.min(1,snow+rain+autumn*.72+s.storm*.63);
  if(!strength||s.speed<=0)return;
  const pulse=.5+.31*Math.cos(t*1.77)+.19*Math.sin(t*3.71);
  const eddy=.34*Math.sin(1.34*t)+.21*Math.sin(t*2.71+.38);
  const fetch=Math.min(1,s.speed*.52);
  const push=fetch*(snow*8.6+rain*6.3+autumn*3.2+s.storm*3.1)*(.46+.71*pulse);
  s.windX=Math.max(-20,s.windX-push);
  s.windZ+=push*eddy;
  s.wind=Math.min(2.4,s.wind+push*.13);
}

const capacity={low:31500,medium:67000,high:119000};
const leaves=246;
export async function createSquall(renderer){
  const native=renderer.isWebGPURenderer;
  const material=native?(await import('./squall-gpu.js')).gpuSpray:glMaterial;
  const eye=new Vector3(),across=new Vector3(),upward=new Vector3(),back=new Vector3();
  const spray=new Vector4(),transport=new Vector4(),optic=new Vector4(),storm=new Vector4(),radiance=new Vector4();
  const u=Object.fromEntries(Object.entries({eye,across,upward,back,spray,transport,optic,storm,radiance})
    .map(([k,value])=>[k,{value}]));
  let mesh,owner,windX=0,windZ=0,last;
  function attach(root){
    // Three caches a WebGPU uniform group per render scene. Release the
    // old scene binding before reparenting, keeping the seeded geometry.
    if(mesh&&native&&root.parent!==owner.parent)mesh.material.dispose();
    owner=root;
    if(mesh)owner.add(mesh);
  }
  function prepare(){
    const quad=new PlaneGeometry(1,1);
    const g=new InstancedBufferGeometry();
    g.setAttribute('position',quad.attributes.position);
    g.setAttribute('uv',quad.attributes.uv);
    g.setIndex(quad.index);
    quad.dispose();
    const seeds=new Float32Array(4*(capacity.high+leaves)),rnd=dice(7103041);
    for(let i=0;i<seeds.length;i+=4){
      seeds[i]=rnd();seeds[i+1]=rnd();seeds[i+2]=rnd();
      seeds[i+3]=(i<4*leaves?-1:1)*rnd();
    }
    g.setAttribute('grain',new InstancedBufferAttribute(seeds,4));
    const mat=material(u,flight,sprayColour);
    mat.name='Windborne precipitation';
    mat.transparent=true;mat.depthWrite=false;mat.side=DoubleSide;mat.forceSinglePass=true;
    mesh=new Mesh(g,mat);
    mesh.name='Squalls';
    mesh.renderOrder=4;mesh.frustumCulled=false;mesh.raycast=()=>{};
    owner.add(mesh);
  }
  function advect(s,dt){
    if(last!==s){windX=windZ=0;last=s}
    windX+=s.windX*dt;windZ+=s.windZ*dt;
  }
  function update(camera,s,theme,quality,optics){
    const rain=s.rain,snow=s.snow;
    const level=Math.max(rain,snow),cold=snow>rain?1:0;
    const intensity=Math.min(1,Math.max(0,(level-.14)/.86));
    const flying=theme==='autumn'?Math.min(1,Math.max(0,s.wind-.61)*.71)*(1-snow):0;
    const count=Math.floor(intensity**2*capacity[quality]);
    if(!count&&!flying){if(mesh)mesh.visible=false;return}
    if(!mesh)prepare();
    mesh.visible=true;mesh.geometry.instanceCount=leaves+count;
    camera.updateMatrixWorld();
    eye.setFromMatrixPosition(camera.matrixWorld);
    across.setFromMatrixColumn(camera.matrixWorld,0);
    upward.setFromMatrixColumn(camera.matrixWorld,1);
    back.setFromMatrixColumn(camera.matrixWorld,2);
    const macro=optics&&optics.focus<1;
    const box=macro?4.8:optics?7.3:17.2;
    const height=optics?.height??renderer.domElement.height;
    const pixels=.5*height*Math.abs(camera.projectionMatrix.elements[5]);
    optic.set(optics?.focus??16,optics?.aperture??.004,pixels,2*(optics?.maxRadius??11));
    const size=macro?.36:optics?.58:1.;
    spray.set(s.time,cold,box,size);
    transport.set(windX,windZ,s.windX,s.windZ);
    storm.set(Math.min(1,level**2+flying),macro?.0043:optics?.0106:.018,macro?.44:optics?.78:1.75,flying);
    const brightness=(.18+.82*(1-s.night)+s.charge*.85)*(cold?1.13:.76);
    radiance.set(brightness*.88,brightness*.957,brightness,cold);
  }
  function dispose(){
    if(!mesh)return;
    mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();
    mesh=owner=last=undefined;
  }
  return {advect,attach,update,dispose,get count(){return mesh?.visible?mesh.geometry.instanceCount:0}};
}
