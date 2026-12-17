import {HalfFloatType,Matrix3,Matrix4,RenderTarget,Vector2,Vector3,Vector4} from 'three';
import {field} from './sun.js';

const segment=field+/* glsl */`
varying vec2 uvSky;
uniform sampler2D frameDepth;
uniform vec2 origin,clipDepth;
uniform vec4 pixel,grid,history;
uniform mat3 toRay;
float eyeDepth(vec2 p){
  vec2 q=vec2(p.x,origin.x+origin.y*p.y);
  float z=texture2D(frameDepth,q).x;
  return 1./max(.000025,mix(clipDepth.x,clipDepth.y,z));
}
float thickness(vec3 delta){
  float distanceMetres=length(delta);
  float density=climate.y;
  if(season.x<0.){
    vec3 parcel=eyePoint+delta*.63;
    float folds=sin(.91*parcel.x+.51*parcel.z+breeze.x*.42)
      +.43*sin(1.43*parcel.z-2.37*parcel.y-breeze.x*.23);
    float drift=smoothstep(-.81,1.3,folds-.28*parcel.y);
    density+=drift*.096*smoothstep(1.5,10.,distanceMetres);
  }
  return awMistDepth(distanceMetres,delta.y,density,.078)*(.24+.76*smoothstep(.64,9.,distanceMetres));
}
`;

// Store only the fraction of light along the segment, never accumulated
// surface colour. Previous samples must reproject onto the same depth.
const directVisibility=(taps,name='directVisibility')=>/* glsl */`
float ${name}(vec2 uv,float z,float depth,float jitter){
  float seen=0.;
  float total=.00001;
  if(depth>.002&&shaft.r>.003){
    vec3 delta=(toRay*vec3(uv*2.-1.,1.))*z;
    vec3 a=projectGrove(eyePoint);
    vec3 end=projectGrove(eyePoint+delta);
    for(int i=0;i<${taps};i++){
      float t=(float(i)+jitter)/${taps}.;
      vec3 s=mix(a,end,t);
      float weight=exp(-t*(depth+delta.y*.078));
      float lit=groveTap(s.xy,s.z-.000071);
      seen+=weight*mix(.19,lit,available(s));
      total+=weight;
    }
  }
  return seen/total;
}
`;

const visibility=taps=>segment+directVisibility(taps)+/* glsl */`
uniform mat4 previousClip;
uniform sampler2D previousLight;
void main(){
  vec2 cell=floor(uvSky/grid.xy);
  vec2 uv=(grid.z*cell+vec2(.5))*pixel.xy;
  float z=min(48.,eyeDepth(uv));
  vec3 delta=(toRay*vec3(uv*2.-1.,1.))*z;
  float depth=thickness(delta);
  // Use source-resolution pixel coordinates so half/full traces share phase.
  float jitter=.03+.94*fract(interlace(floor(uv/pixel.xy))+history.y);
  float current=directVisibility(uv,z,depth,jitter);
  vec4 last=previousClip*vec4(eyePoint+delta,1.);
  vec2 project=.5+.5*last.xy/max(.001,last.w);
  vec2 bound=abs(project-.5);
  float weight=0.;
  if(history.x>.0&&max(bound.x,bound.y)<.5&&last.w>.0){
    vec2 sampleUV=(floor((project/pixel.xy-vec2(.5))/grid.z+.5)+vec2(.5))*grid.xy;
    vec2 old=textureLod(previousLight,sampleUV,0.).rg;
    float dz=abs(last.w-old.g)/max(.18,last.w);
    weight=history.x*(1.-smoothstep(.007,.032,dz))*(1.-smoothstep(.06,.24,abs(current-old.r)));
    current=mix(current,clamp(old.r,current-.12,current+.12),weight);
  }
  gl_FragColor=vec4(current,z,weight,1.);
}
`;

const resolve=taps=>segment+directVisibility(Math.min(12,taps),'thinVisibility')+/* glsl */`
uniform sampler2D sunField,frameLight;
vec2 guided(vec2 uv,float z,float spatial){
  vec2 sampleValue=textureLod(sunField,uv,0.).rg;
  float d=abs(sampleValue.g-z)/max(.04,z);
  float weight=spatial/(1.+2700.*d*d);
  return vec2(sampleValue.r,1.)*weight;
}
vec2 reconstruct(vec2 uv,float z){
  vec2 cell=(uv/pixel.xy-vec2(.5))/grid.z;
  vec2 f=fract(cell);
  vec2 a=(floor(cell)+vec2(.5))*grid.xy;
  vec2 sum=guided(a,z,(1.-f.x)*(1.-f.y));
  sum+=guided(a+vec2(grid.x,0.),z,f.x*(1.-f.y));
  sum+=guided(a+vec2(0.,grid.y),z,(1.-f.x)*f.y);
  sum+=guided(a+grid.xy,z,f.x*f.y);
  return vec2(sum.x/max(.075,sum.y),sum.y);
}
void main(){
  vec2 p=uvSky;
  vec2 q=vec2(p.x,origin.x+origin.y*p.y);
  vec3 rgb=texture2D(frameLight,q).rgb;
  float z=min(48.,eyeDepth(p));
  vec3 delta=(toRay*vec3(p*2.-1.,1.))*z;
  float path=max(.00001,length(delta));
  float mu=dot(delta,keyDir)/path;
  float high=smoothstep(.03,.61,delta.y/path);
  float depth=thickness(delta);
  float opening=skylight(eyePoint+delta*min(.61,10./path));
  float seen=0.;
  if(shaft.r>.003){
    vec2 fieldValue=reconstruct(p,z);
    seen=fieldValue.x;
    // Trace unsupported pixels directly so thin foreground branches do not darken.
    if(grid.z>1.&&fieldValue.y<.075&&depth>.002){
      float jitter=.03+.94*fract(interlace(floor(p/pixel.xy))+history.y);
      seen=thinVisibility(p,z,depth,jitter);
    }
  }
  vec3 ambient=skyMist*(.36+.56*opening+.26*high);
  vec3 colour=awAirColour(rgb,ambient,shaft,mu,depth,seen);
  if(grid.w==1.)colour=vec3(seen);
  if(grid.w==2.)colour=vec3(opening);
  if(grid.w==3.)colour=vec3(textureLod(sunField,p,0.).b);
  if(grid.w==4.)colour=vec3(1.-exp(-depth));
  gl_FragColor=vec4(colour,1.);
}
`;

// All offscreen grids use bottom-left UVs on both APIs. The final air
// target uses the scene's native orientation to stay paired with its depth.
export function createLocalAir({renderer,pass,uniforms,gpu},sun,taps){
  const light=()=>new RenderTarget(1,1,{depthBuffer:false,type:HalfFloatType});
  const fields=[light(),light()];
  const lit=new RenderTarget(1,1,{depthBuffer:false,type:HalfFloatType});
  const eyePoint=new Vector3(),clipDepth=new Vector2(),grid=new Vector4(),history=new Vector4();
  const toRay=new Matrix3(),project=new Matrix3(),previousClip=new Matrix4(),clip=new Matrix4();
  const lastSun=new Vector3(),lastEye=new Vector3();
  const shared={...uniforms,...sun};
  for(const [key,value] of Object.entries({eyePoint,clipDepth,grid,history,toRay,previousClip})){
    shared[key]={value};
  }
  const stages=fields.map((target,i)=>{
    const refs={...shared,previousLight:{value:fields[1-i].texture},sunField:{value:target.texture}};
    return {measure:pass('visibility',visibility(taps),refs),resolve:pass('air',resolve(taps),refs)};
  });
  const stats={width:0,height:0,passes:0,reused:0,history:false};
  let index=0,stamp,sequence=0;
  function invalidate(){stamp=undefined;sequence=0}
  function render(camera,w,h,settings){
    const step=settings.fullAir?1:2;
    const nx=Math.ceil(w/step),ny=Math.ceil(h/step);
    const resized=nx!==stats.width||ny!==stats.height||lit.width!==w||lit.height!==h;
    if(resized){
      lit.setSize(w,h);
      for(const field of fields){field.setSize(nx,ny);renderer.initRenderTarget(field)}
      stats.width=nx;stats.height=ny;
      invalidate();
    }
    const p=camera.projectionMatrix.elements;
    const reversed=renderer.reversedDepthBuffer||renderer.capabilities?.reversedDepthBuffer;
    clipDepth.set(1/(reversed?camera.far:camera.near),1/(reversed?camera.near:camera.far));
    eyePoint.setFromMatrixPosition(camera.matrixWorld);
    toRay.setFromMatrix4(camera.matrixWorld).multiply(project.set(1/p[0],0,p[8]/p[0],0,1/p[5],p[9]/p[5],0,0,-1));
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const time=sun.breeze.value.x,key=sun.keyDir.value;
    const elapsed=time-stamp;
    grid.set(1/nx,1/ny,step,settings.debugAir||0);
    if(sun.shaft.value.x>.003){
      if(elapsed===0&&lastSun.equals(key)&&previousClip.equals(clip))stats.reused++;
      else{
        const valid=elapsed>0&&elapsed<.12&&lastEye.distanceToSquared(eyePoint)<.25&&lastSun.dot(key)>.99995;
        sequence=valid?sequence+1:0;
        history.set(valid?Math.exp(-elapsed*13):0,(sequence*.61803398875)%1,0,0);
        index=1-index;
        renderer.setRenderTarget(fields[index]);
        renderer.render(stages[index].measure.scene,stages[index].measure.camera);
        previousClip.copy(clip);lastSun.copy(key);lastEye.copy(eyePoint);stamp=time;
        stats.history=valid;stats.passes++;
      }
    }else{invalidate();stats.history=false}
    renderer.setRenderTarget(lit);
    renderer.render(stages[index].resolve.scene,stages[index].resolve.camera);
  }
  return {render,lit,invalidate,stats,dispose(){lit.dispose();for(const target of fields)target.dispose()}};
}
