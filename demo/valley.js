import * as T from 'three';
import {airProfile,aerialPerspective} from '../src/air.js';
import {shadowLookup,airShafts} from '../src/sky.js';
import {skyReflection} from '../src/clouds/reflection.js';
import {needles} from './needles.js';
import {ridge,relief,lake,firs} from './terrain.js';

const vertexShader=/*glsl*/`
#ifdef FIR
attribute vec4 root;
attribute vec3 grain;
varying vec2 tile;
uniform vec2 wind;
uniform float time;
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
    site.xz=side*(.76+grain.z*.58)+wind*.0023*sway*position.y*position.y;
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
uniform vec3 sun,beam,horizon;
uniform vec4 layers;
#ifdef WATER
  uniform mat3 toView;
  ${skyReflection}
#endif
#ifdef FIR
  varying vec2 tile;
  uniform sampler2D firAtlas;
#endif
${aerialPerspective}
${shadowLookup}
${airShafts}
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
    #endif
    float cap=smoothstep(.08,.81,snow*(N.y+.45+.33*detail));
    col=mix(albedo*(1.-wet*.41),vec3(.59,.66,.82),cap);
    col*=light+ll*sunlit*1.26;
    col+=vec3(.12,.19,.28)*glow;
  #endif
  float tr=weatherTransmission(layers,d,cameraPosition.y,site.y);
  vec3 cool=mix(vec3(.061,.13,.255),vec3(.017,.028,.049),night);
  col=weatherAir(col,horizon,cool,ll,tr,forward,power,mist);
  col+=sunWindow(cameraPosition,ray,d,forward)*.338;
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const uniform=value=>({value});
export function createValley(scene,sky,gpuMaterial){
  const firAtlas=needles();
  const u={...sky.reflection,toView:uniform(new T.Matrix3()),layers:uniform(new T.Vector4()),firAtlas:uniform(firAtlas),...sky.shadowUniforms,time:uniform(0),wind:uniform(new T.Vector2()),
    wet:uniform(0),night:uniform(0),mist:uniform(0),flurry:uniform(0),snow:uniform(0),glow:uniform(0),
    sun:uniform(new T.Vector3()),power:uniform(0),
    beam:uniform(new T.Color()),horizon:uniform(new T.Color())};
  const group=new T.Group();
  scene.add(group);
  function add(name,geometry,defines){
    const material=gpuMaterial?gpuMaterial(fragmentShader,u,defines):new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:u,defines,side:T.DoubleSide});
    const mesh=new T.Mesh(geometry,material);
    mesh.name=name;mesh.frustumCulled=false;group.add(mesh);
  }
  add('Watershed',relief(),{});
  add('Reservoir',new T.PlaneGeometry(2970,3290).rotateX(-Math.PI*.5).translate(0,lake,-630),{WATER:1});
  add('Far stand',firs(true),{FIR:1});
  add('Near stand',firs(),{FIR:1});
  return {
    groundAt(x,z){return Math.max(ridge(x,z),lake)},
    update(s,camera){
      u.toView.value.setFromMatrix4(camera.matrixWorldInverse);
      airProfile(s,0,u.layers.value);
      u.layers.value.y*=2.16;
      u.time.value=s.time;u.wind.value.set(s.windX,s.windZ);
      u.night.value=s.night;u.wet.value=s.wetness;u.mist.value=s.fog;
      u.snow.value=Math.max(s.snowCover,s.snow*.59);
      u.flurry.value=s.snow;u.glow.value=s.charge;
      u.sun.value.copy(s.sun);u.power.value=s.sunlight;
      u.horizon.value.copy(s.horizon);u.beam.value.copy(s.tint);
    },
    dispose(){
      group.removeFromParent();firAtlas.dispose();
      for(const m of group.children){m.geometry.dispose();m.material.dispose()}
    }
  };
}
