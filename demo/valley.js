import * as T from 'three';
import {airProfile,aerialPerspective} from '../src/air.js';
import {shadowLookup,airShafts} from '../src/sky.js';
import {skyReflection} from '../src/clouds/reflection.js';
import {needles} from './needles.js';
import {ridge,relief,lake,firs,treeCover} from './terrain.js';
import {seasonLight} from './season-light.js';
import {frameTree} from './overlook.js';
import {stormBendGLSL,writeStormUniforms} from '../src/storm-front.js';
import {soakedAir} from '../src/clouds/curtain.js';
import {createMistBanks} from '../src/mist.js';

// Pressure reaches each crown after the light. The short, damped motion is
// evaluated from the strike age, so seeking and pausing have the same pose.
export const crownMotion=stormBendGLSL+/*glsl*/`
uniform vec4 impactWave;
vec2 crownBend(vec2 rootXZ){
  vec2 bend=stormBend(rootXZ);
  if(impactWave.w<=0.)return bend;
  vec2 delta=rootXZ-impactWave.xy;
  float radius=length(delta);
  float age=impactWave.z-radius/343.;
  if(age>0.&&age<1.6){
    float falloff=1./(1.+radius*(.018+.00036*radius));
    float flex=sin(15.*age)*exp(-4.6*age)*falloff;
    bend+=delta/max(1.,radius)*(.135*impactWave.w*flex);
  }
  return bend;
}`;

const vertexShader=/*glsl*/`
#ifdef FIR
attribute vec4 root;
attribute vec3 grain;
varying vec2 tile;
uniform vec2 wind;
uniform float time;
${crownMotion}
#endif
varying vec3 site,n;
varying float green;
void main(){
  site=position;
  green=1.;
  n=normal;
  #ifdef FIR
    float a=6.28*grain.x+position.y*grain.z*.085;
    vec2 side=mat2(cos(a),-sin(a),sin(a),cos(a))*position.xz;
    float sway=sin(dot(root.xz,vec2(.17,.14))+time*1.7);
    site.xz=side*(.76+grain.z*.58)+(wind*.0023*sway+crownBend(root.xz))*position.y*position.y;
    n=normalize(vec3(side.x,0.,side.y))*sign(uv.x-.5);
    site=site*root.w+root.xyz;
    green=.63+grain.y*.68;
    tile=vec2((uv.x+floor(grain.x*4.))*.25,uv.y);
  #endif
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;

const fragmentShader=/*glsl*/`
varying vec3 site,n;
varying float green;
uniform float time,night,wet,mist,snow,flurry,glow,power;
uniform float foliage;
uniform vec3 stroke,channelAxis;
uniform vec4 discharge;
uniform vec3 sun,beam,horizon;
uniform vec4 layers;
#ifdef WATER
  uniform mat3 toView;
  ${skyReflection}
#else
  uniform mat3 toView;
  ${skyReflection}
  uniform sampler2D stands;
  vec2 canopyAt(vec2 xz){
    return textureLod(stands,vec2(.5)+.67*xz/(310.+abs(xz)),0.).rg;
  }
#endif
#ifdef FIR
  varying vec2 tile;
  uniform sampler2D firAtlas;
#endif
${aerialPerspective}
${shadowLookup}
${airShafts}
#ifdef WATER
#else
  uniform float passing,skyFill,localRain;
  ${soakedAir}
#endif
float hash(vec2 p){
  vec3 r=fract(p.xyx*vec3(.1031,.0832,.0973));
  r+=dot(r,r.yxz+25.37);
  return fract((r.x+r.z)*r.y);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),
             mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
}
void main(){
  vec3 ray=site-cameraPosition;
  float d=length(ray);
  ray/=max(d,.001);
  vec3 N=normalize(n);
  #ifdef FIR
    vec4 tuft=texture2D(firAtlas,tile);
    float threshold=mix(.39,.21,smoothstep(115.,670.,d));
    if(tuft.a<threshold)discard;
    vec3 profile=tuft.rgb/max(.03,tuft.a);
    vec3 plane=normalize(vec3(-n.z,0.,n.x))*sign(dot(vec3(n.z,0.,-n.x),ray));
    float nx=2.*profile.g-1.;
    N=normalize(N*nx+plane*sqrt(max(.02,1.-nx*nx))+vec3(0.,2.*profile.b-.76,0.));
  #endif
  float thick=1.-cloudShadow(site);
  float forward=max(0.,dot(ray,sun));
  float facing=max(0.,dot(N,sun));
  float solar=power*thick;
  float sunlit=solar*(.16+1.94*facing);
  vec3 light=mix(vec3(.39,.55,.98),vec3(.102,.13,.29),night);
  vec3 ll=beam*vec3(1.,.98,.86);
  vec3 col;
  #ifdef WATER
    vec2 x=site.xz;
    float chop=noise(vec2(x.x*.98,x.y*3.1-time))-.5;
    float ripples=noise(vec2(x.x*.57-.34*time,x.y*2.7+time*.9))-.5;
    N=normalize(vec3(chop*.182,1.,.082*ripples));
    vec3 R=reflect(ray,N);
    float h=max(0.,dot(R,sun));
    vec3 reflected=weatherReflection(toView*R);
    float fresnel=.026+.974*pow(1.-clamp(-dot(ray,N),0.,1.),5.);
    float shore=smoothstep(.003,.128,R.y);
    vec3 body=horizon*vec3(.064,.102,.136)*(.72+.28*thick);
    vec3 surface=min(reflected,vec3(3.))*vec3(.65,.78,.966);
    col=mix(body,surface,fresnel*shore)*(.95+.22*chop+.18*ripples);
    col+=ll*solar*(pow(h,98.)*.47+pow(h,796.)*5.2+pow(h,3310.)*27.);
    // Intersect the reflected ray with the vertical extent of the strike.
    // Each wavelet sees a different part of the tilted channel.
    if(glow>.0001){
      vec3 delta=stroke-site;
      float reach=length(delta.xz)/max(.01,length(R.xz));
      float along=clamp((reach*R.y-delta.y)/discharge.w,0.,1.);
      vec3 toBolt=delta+channelAxis*along;
      float alignment=clamp(dot(R,toBolt/max(.001,length(toBolt))),0.,1.);
      float stripe=pow(alignment,2060.)+.139*pow(alignment,142.);
      float hot=discharge.x+.49*discharge.y+.091*discharge.z;
      col+=vec3(.54,.71,1.)*shore*(fresnel+.13)*stripe*hot*7.3;
    }
  #else
    float field=noise(site.xz*.08);
    float patches=noise(site.zx*.027+field*.43);
    float detail=noise(site.xz*.634);
    float soil=field*.31+patches*.43+detail*.26;
    vec3 albedo=mix(vec3(.009,.028,.017),vec3(.052,.073,.021),soil);
    #ifdef FIR
      float crown=profile.r*(.79+.41*detail);
      albedo=mix(vec3(.022,.054,.038),vec3(.176,.207,.061),smoothstep(.21,.98,soil));
      albedo*=green*(.205+.925*crown*crown);
      sunlit+=solar*(1.11*pow(forward,6.)+.78)*(1.-facing)*smoothstep(.48,.92,crown);
      light*=.245+.67*crown+.085*N.y;
    #else
      float relief=noise(site.xz*.272+patches);
      albedo*=.32+1.1*smoothstep(.24,.83,relief);
      light*=.56+.51*N.y;
      sunlit*=.6+.58*soil;
      if(foliage>=0.&&d<720.){
        float veil=1.-smoothstep(425.,720.,d);
        float contact=canopyAt(site.xz).r;
        float shade=contact;
        for(int i=1;i<=5;i++){
          float p=float(i);
          float stepM=(.96+.38*p)*p/(.39+max(0.,sun.y)*.59);
          float height=canopyAt(site.xz+sun.xz*stepM).g*20.;
          shade=max(shade,smoothstep(.4,4.,height-sun.y*stepM)*(1.-.058*p));
        }
        light*=1.-.6*contact*veil;
        sunlit*=1.-.91*shade*veil;
      }
    #endif
    if(foliage==2.){
      float stand=smoothstep(.33,.63,.36*noise(site.xz*.011)+.46*patches+.18*field);
      float red=smoothstep(.24,.77,.71*field+.29*detail);
      vec3 oak=mix(vec3(.62,.226,.03),vec3(.297,.048,.009),red);
      albedo=mix(albedo,oak*(.09+3.46*albedo.g),stand);
      sunlit+=solar*stand*pow(forward,4.)*.88;
    }else if(foliage==1.){
      albedo*=vec3(1.51,1.7,1.48);
      sunlit+=solar*pow(forward,3.)*.52;
    }else if(foliage==0.)albedo*=vec3(1.32,1.37,1.18);
    float cap=smoothstep(.08,.81,snow*(N.y+.45+.33*detail));
    if(foliage==3.){
      cap=smoothstep(.3,1.19,snow*(N.y+.19+.45*detail));
      light*=.47+.48*patches+.41*field;
      #ifdef FIR
        light*=.39+.68*crown;
      #endif
    }
    col=mix(albedo*(1.-wet*.41),vec3(.59,.66,.82),cap);
    col*=light+ll*sunlit*1.26;
    col*=mix(skyFill,1.,thick*power);
    if(passing>0.){
      vec2 veil=groundShower(site-cameraPosition);
      col*=1.-passing*veil.x*.34;
      col=mix(col,rainDistanceColour(horizon,veil.x,veil.y),passing*.65*veil.y);
    }
    if(glow>.0001){
      vec3 foot=stroke-site;
      float along=clamp(-dot(foot,channelAxis)/max(1.,dot(channelAxis,channelAxis)),.064,1.);
      vec3 path=foot+channelAxis*along;
      vec3 towards=normalize(path);
      float incidence=max(0.,dot(N,towards));
      float near=1./(1.+.000112*dot(path,path));
      float pool=1./(1.+.00321*dot(foot,foot));
      float skyBounce=(.26+.73*max(0.,N.y))*glow;
      float backlit=pow(max(0.,dot(towards,ray)),4.);
      float glint=pow(max(0.,dot(reflect(ray,N),towards)),29.);
      // The direct stroke lights the upper needles. A wet, broken specular
      // lobe and the shaded floor retain relief inside the contact pool.
      #ifdef FIR
        float exposed=(.38+.69*crown)*(.48+.52*smoothstep(.04,.87,tile.y));
        float rim=(.19+.81*backlit)*crown*(1.-incidence);
      #else
        float exposed=(.27+.54*soil)*(1.-.86*canopyAt(site.xz).r);
        float rim=0.;
      #endif
      float energy=(.1+incidence+.35*backlit)*(24.*discharge.x+4.4*discharge.z)*near;
      float flash=exposed*(energy+pool*discharge.y*(13.+55.*incidence));
      vec3 diffuse=(albedo+.004)*(skyBounce*1.21+flash);
      float sheen=wet*near*discharge.x*glint*(.27+2.7*exposed);
      float scatter=rim*(.25*near*discharge.x+.78*pool*discharge.y);
      col+=diffuse*vec3(.49,.69,1.)+vec3(.75,.86,1.)*(sheen+scatter);
    }
  #endif
  float tr=weatherTransmission(layers,d,cameraPosition.y,site.y);
  vec3 cool=mix(vec3(.061,.13,.255),vec3(.017,.028,.049),night);
  #ifdef WATER
  #else
    cool*=mix(1.,skyFill,.79);
  #endif
  col=weatherAir(col,horizon,cool,ll,tr,forward,power,mist);
  #ifdef WATER
  #else
    if(glow>.001){
      vec3 toFoot=stroke-cameraPosition;
      float t=clamp(dot(toFoot,ray),0.,d);
      vec3 rel=ray*t-toFoot;
      float localMist=exp(-dot(rel,rel)*.000039);
      float reach=smoothstep(.0,.87,t/max(1.,length(toFoot)));
      vec2 offset=rel.xz-channelAxis.xz*clamp(rel.y/discharge.w,0.,1.);
      float shaft=exp(-dot(offset,offset)*.00009)*smoothstep(-2.,110.,rel.y);
      col+=vec3(.318,.439,1.)*reach*(.178*discharge.y*localMist+.259*glow*shaft);
    }
    // Through a rain curtain the most distant ridge approaches the same
    // scattered sky radiance as the ray just above it.
    if(localRain>.001&&d>160.){
      vec2 veil=groundShower(site-cameraPosition);
      float cover=smoothstep(160.,1320.,d)*veil.y;
      // This ray is on screen. Fading to the offscreen fallback here
      // would tint the outer edge of the rain when turning the camera.
      vec3 projected=toSky*(toView*ray);
      vec2 uv=projected.xy/max(.0001,projected.z);
      vec3 rainLight=textureLod(skyTexture,clamp(uv,vec2(0.),vec2(1.)),0.).rgb;
      col=mix(col,rainLight,.86*cover);
    }else if(passing>.001&&d>1230.){
      float aerial=passing*smoothstep(1230.,2740.,d)*(.36+.62*(1.-tr));
      col=mix(col,weatherReflection(toView*ray),aerial);
    }
  #endif
  col+=sunWindow(cameraPosition,ray,d,forward)*(cloudPath>0.?1.:.338);
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const uniform=value=>({value});
export function createValley(scene,sky,gpuMaterial,renderer,gpuPass,plant){
  let film,banks;
  const firAtlas=needles();
  const far=firs(true),near=firs(),stands=treeCover(near,far);
  const u={...sky.reflection,toView:uniform(new T.Matrix3()),layers:uniform(new T.Vector4()),firAtlas:uniform(firAtlas),stands:uniform(stands),...sky.shadowUniforms,time:uniform(0),wind:uniform(new T.Vector2()),
    stroke:uniform(new T.Vector3()),stormAxis:uniform(new T.Vector4()),stormTiming:uniform(new T.Vector4()),passing:uniform(0),
    skyFill:uniform(1),localRain:uniform(0),
    discharge:uniform(new T.Vector4(0,0,0,1)),channelAxis:uniform(new T.Vector3()),impactWave:uniform(new T.Vector4()),
    wet:uniform(0),night:uniform(0),mist:uniform(0),flurry:uniform(0),snow:uniform(0),glow:uniform(0),
    sun:uniform(new T.Vector3()),power:uniform(0),foliage:uniform(-1),
    beam:uniform(new T.Color()),horizon:uniform(new T.Color())};
  const group=new T.Group();
  const tree=plant&&frameTree(group,u,plant);
  scene.add(group);
  function add(name,geometry,defines){
    const material=gpuMaterial?gpuMaterial(fragmentShader,u,defines):new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:u,defines,side:T.DoubleSide});
    const mesh=new T.Mesh(geometry,material);
    mesh.name=name;mesh.frustumCulled=false;group.add(mesh);
  }
  add('Watershed',relief(),{});
  add('Reservoir',new T.PlaneGeometry(2970,3290).rotateX(-Math.PI*.5).translate(0,lake,-630),{WATER:1});
  add('Far stand',far,{FIR:1});
  add('Near stand',near,{FIR:1});
  return {
    groundAt(x,z){return Math.max(ridge(x,z),lake)},
    place(theme,camera,yaw,level){tree?.frame(theme,camera,yaw,level)},
    update(s,camera,theme){
      tree?.update(s);
      u.foliage.value=theme?s.season:-1;
      u.toView.value.setFromMatrix4(camera.matrixWorldInverse);
      airProfile(s,0,u.layers.value);
      const layers=s.cloudscape&&!s.passage;
      u.layers.value.y*=layers?1.12:2.16;
      u.layers.value.w+=.0064*s.snow**3+(.0054-.0051*(s.passage?.weight??0))*s.rain**3;
      const hit=s.strike,source=hit?.source??s.flash;
      u.impactWave.value.set(source.x,source.z,hit?.age??0,hit&&hit.age>=0?source.strength:0);
      u.stroke.value.copy(source);
      if(hit)u.stroke.value.y=Math.max(lake,ridge(source.x,source.z));
      u.channelAxis.value.set(hit?.cloudX??source.x,source.y,hit?.cloudZ??source.z).sub(u.stroke.value);
      u.discharge.value.set(hit?.returnStroke??0,hit?.impact??0,hit?.afterglow??0,
        Math.max(40,source.y-u.stroke.value.y));
      u.time.value=s.time;u.wind.value.set(s.windX,s.windZ);
      writeStormUniforms(s.passage,u.stormAxis.value,u.stormTiming.value);
      u.passing.value=s.passage?.weight??0;
      u.skyFill.value=layers?s.ambient/.575:1;
      u.localRain.value=layers&&s.cloudscape.shower?s.front:0;
      const age=s.passage?.phase??0;
      const mist=(layers?.72*T.MathUtils.smoothstep(s.fog,.128,.38):
        theme==='after'?.4:theme==='blue'?.76:.33*T.MathUtils.smoothstep(age,19.5,23)*
        (1-T.MathUtils.smoothstep(age,26,30)))*(1-s.rain);
      if(mist>.001)banks??=createMistBanks({scene:group,seed:313,count:248,
        groundAt(x,z){const y=ridge(x,z);return y>lake+3?y:null}});
      banks?.update(camera,s,mist);
      u.night.value=s.night;u.wet.value=s.wetness;u.mist.value=s.fog;
      u.snow.value=Math.max(s.snowCover,s.snow*.59);
      u.flurry.value=s.snow;u.glow.value=s.charge;
      u.sun.value.copy(s.sun);u.power.value=s.sunlight;
      u.horizon.value.copy(s.horizon);u.beam.value.copy(s.tint);
      if(theme==='blue'&&s.moonlight>0){
        u.sun.value.copy(s.moon);
        u.power.value+=.3*s.moonlight;
        u.beam.value.setRGB(.34,.54,.99);
      }
    },
    get surface(){
      film??=seasonLight(renderer,gpuPass);
      return film.surface;
    },
    frame(camera,state,theme){
      if(!theme&&!film)return renderer.render(scene,camera);
      film??=seasonLight(renderer,gpuPass);
      film.render(scene,camera,state,theme);
    },
    dispose(){
      film?.dispose();banks?.dispose();tree?.dispose();
      group.removeFromParent();firAtlas.dispose();stands.dispose();
      for(const m of group.children){m.geometry.dispose();m.material.dispose()}
    }
  };
}
