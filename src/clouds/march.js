import {volumeUniforms,cloudShape} from './density.js';
import {airLight,atmosphereLight,atmosphereCloudLight,cloudLight,solarRadius} from './light.js';
import {shadowLookup,airShafts} from './sunbeams.js';
import {rainVeil,soakedAir} from './curtain.js';

export const quadShader=/*glsl*/`
varying vec2 uvSky;
void main(){
  uvSky=uv;
  gl_Position=vec4(position.xy,0.,1.);
}`;

const flatGround=/*glsl*/`
float groundLimit(float h){
  return h<-.00001?max(0.,heightASL)/-h:1.e7;
}`;

// The clouds read the air once, at their extinction-weighted mean distance.
const cloudAir=/*glsl*/`if(trans<.997){
    float eyeKm=max(.0005,heightASL*.001);
    float cloudKm=.001*distanceSum/(1.-trans);
    vec3 front=airGlow(eyeKm,h,dot(solarDir,skyAxis),sunCos,0.,cloudKm,10);
    front=airUnderDeck(front,.85*smoothstep(.5,.96,cloud),smoothstep(.5,1.2,eyeKm));
    colour=colour*airPass(eyeKm,h,cloudKm)+front*(1.-trans);
  }
  `;

// A curved world can supply its own ground intersection and local axes.
// Density, sunlight and the marching integrator stay identical.
export function makeCloudTrace({
  volume=volumeUniforms,intersection=flatGround,shadow=shadowLookup,
  curtain=rainVeil,column=soakedAir,beams=airShafts,atmosphere=false
}={}){
  return /*glsl*/`
precision highp float;
varying vec2 uvSky;
uniform mat4 cameraBasis;
uniform float aspect,tanFov,jitter;
uniform vec2 pixelSize,offset;
uniform int steps,mode,lightSteps;
uniform float sampleBudget,bow;
uniform vec4 discharge;
${volume}
${cloudShape}
${atmosphere?atmosphereLight:airLight}
${atmosphere?atmosphereCloudLight:cloudLight}
${curtain}
${shadow}
${column}
${beams}
${intersection}
// Longer intervals near the horizon sample a prefiltered version of the
// volume. The close light taps are kept tight to recover the small lobes.
vec3 lightDischarge(vec3 p,float rho,float height){
  vec3 delta=p-flashPoint;
  vec3 q=delta*vec3(.003,.004,.003);
  float nearby=dot(q,q);
  if(nearby>11.)return vec3(.016,.022,.035)*charge;
  // Two channels of scattered light. The short blue-white return
  // originates at the channel, the slower lobe fans out in the cloud.
  float age=max(0.,discharge.w);
  // Hold the charge pockets in world space while the density field moves.
  // All strokes sample the same mask, with a different intensity in time.
  vec2 wisps=cloudGrain(delta*.0024+.53,.35);
  float depth=.17+.83*smoothstep(.16,.71,wisps.x+.42*wisps.y-.25);
  float arc=exp(-nearby*5.7);
  float spread=exp(-nearby*(1.97-.85*smoothstep(.0,.47,age)));
  vec3 branch=q-vec3(.75,.31,-.23);
  vec3 pocket=q+vec3(.63,-.23,-.09);
  float reach=exp(-dot(branch,branch)*3.49);
  float fork=exp(-dot(pocket,pocket)*4.95);
  float scattered=(.088+.91*rho)*depth;
  float energy=charge*(.023+1.16*spread+3.89*arc)+discharge.x*(.38+6.6*arc)*spread;
  float flicker=(2.3*fork+reach)*discharge.x;
  vec3 glow=vec3(.318,.346,1.)*discharge.z*(1.37*spread+reach*1.72+fork*.79);
  return (vec3(.474,.564,1.)*(energy+flicker)+glow)*scattered*(1.+.32*height);
}
float sunlight(vec3 p,float h,float solarRise,float density){
  float tau=1.27*density;
  float d=6.4;
  for(int i=0;i<6;i++){
    if(i>=lightSteps)break;
    float y=h+d*solarRise/layerDepth;
    if(y>=1.||y<0.)break;
    float mass=cloudDensity(p+sunDir*d,y,float(i)*.445,i<2&&lightSteps>3);
    tau+=mass*(d*.835+6.);
    if(tau>126.)break;
    d=1.81*d+6.;
  }
  return .060*tau;
}
vec4 trace(vec3 ray){
  float h=dot(skyAxis,ray),mu=dot(sunDir,ray),sunCos=dot(solarDir,ray);
  ${atmosphere?'':'if(mode==0&&h<-.075&&heightASL<baseHeight-90.)return vec4(horizonColor,12000.);'}
  vec2 bounds=cloudRange(heightASL,h,groundLimit(h));
  float halfPixel=pixelSize.y*tanFov*1.4;
  vec3 sky=skyLight(ray,h,sunCos,halfPixel);
  float trans=1.,distanceSum=0.;
  vec3 colour=vec3(0.);
  float span=bounds.y-bounds.x;
  float n=fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+jitter);
  if(span>0.){
    float slope=dot(skyAxis,sunDir);
    float front=smoothstep(.43,.93,cloud);
    float sunGain=(1.-.63*front)*(.92+.18*slope)*lightMix.x;
    float stepSize=span/float(steps);
    float distance=bounds.x+stepSize*(.054+.892*n);
    // At a grazing angle a step spans a long slanted segment. Keep
    // lateral detail when its footprint is still resolvable. The
    // resolved pixel spans twice a moving half-resolution sample grid.
    float lateral=halfPixel*(bounds.x+span*.245);
    // An additional integration sample at a cut must not change the
    // physical spectrum. The spatial LOD follows the nominal spacing.
    float spacing=span/sampleBudget;
    float filterLevel=clamp(log2(max(spacing/14.,lateral*.57))*.55,0.,2.77);
    float absorb=cloudExtinction();
    for(int i=0;i<128;i++){
      if(i>=steps||trans<.008)break;
      float y=cloudLevel(distance,h,heightASL);
      vec3 p=origin+ray*distance;
      float density=cloudDensity(p,y,filterLevel,true);
      if(density>.002){
        float mass=1.-exp(-density*stepSize*absorb);
        float solarRise=slope+distance*(mu-h*slope)/airRadius;
        float lightDepth=sunlight(p,y,solarRise,density);
        float ceiling=lightSteps<4?density:cloudDensity(p+skyAxis*33.,y+33./layerDepth,.83,false);
        vec3 radiance=lightCloud(lightDepth,density,y,mu,front,sunGain,ceiling);
        if(stormTiming.y>0.){
          float belly=(1.-smoothstep(.09,.62,y))*stormTiming.y;
          float heavy=belly*smoothstep(.13,2.1,lightDepth+.71*ceiling);
          radiance*=mix(vec3(1.),vec3(.39,.5,.68),heavy);
        }
        if(vortexDisc.w>0.){
          // The thick turning deck lets less light through its base.
          radiance*=mix(vec3(1.),vec3(.3,.36,.45),min(1.,vortexShade(p.xz))*(1.-smoothstep(.2,.8,y)));
        }
        if(charge>0.)radiance+=lightDischarge(p,density,y);
        float air=exp(-distance*(${atmosphere?'.000086*front+.00112*haze':'.000059+.000086*front+.00112*haze+.000056*(1.-smoothstep(.023,.16,h))'}));
        radiance=mix(horizonColor*vec3(.58,.68,.87),radiance,air);
        colour+=trans*mass*radiance;
        distanceSum+=trans*mass*distance;
        trans*=1.-mass;
      }
      distance+=stepSize;
    }
  }
  ${atmosphere?cloudAir:''}colour+=sky*trans;
  float disk=glint(sunCos,${solarRadius},max(.00053,halfPixel));
  vec3 core=mix(beamColour(),vec3(1.,.945,.755),.53);
  colour+=core*disk*sunPower()*21.*trans*smoothstep(.011,.09,trans);
  colour=showerLight(colour,ray,h,sunCos,bounds.x,trans);
  if(heightASL<baseHeight&&span>0.)colour+=sunWindow(origin,ray,bounds.x,mu);
  float aerial=(1.-smoothstep(-.046,.044,h))*(1.-smoothstep(baseHeight-90.,baseHeight,heightASL))${atmosphere?'*smoothstep(.5,.96,cloud)':''};
  // The storm is viewed through the same low, wet valley as the distant
  // terrain. Integrate two exponential layers up to open sky. At grazing
  // angles the curvature of the atmosphere limits the effective path.
  float height=max(0.,heightASL-12.);
  float wetColumn=(.070*rainfall+.109*snowfall)*exp(-height/118.);
  float fogColumn=.315*haze*exp(-height/9.);
  float lowAir=wetColumn*inversesqrt(max(h,0.)*max(h,0.)+.0032)
    +fogColumn*inversesqrt(max(h,0.)*max(h,0.)+.00026);
  aerial=1.-(1.-aerial)*exp(-lowAir);
  colour=mix(colour,horizonColor,max(aerial,haze*.71));
  if(rainFront>.001&&h<.40&&heightASL<baseHeight){
    vec2 cell=groundShower(ray*min(2050.,bounds.x));
    vec3 mist=rainDistanceColour(horizonColor,cell.x,cell.y);
    float belt=(1.-smoothstep(.012,.39,h))*smoothstep(-.075,.026,h);
    colour=mix(colour,mist,belt*(.32*rainfall+.52*cell.y));
  }
  if(charge>.001){
    // Let the wet air in front of the deck carry light from the actual
    // strike. The angle follows the world-space source during a pan.
    vec3 channel=flashPoint-origin;
    float align=clamp(dot(ray,normalize(channel)),0.,1.);
    float corona=pow(align,83.)+.32*pow(align,19.);
    colour+=vec3(.37,.47,1.)*corona*(.27*charge+.15*discharge.z)*(.71+.29*rainfall);
  }
  // Primary bow in angular space about the antisolar direction. Falling
  // droplets are in front of the sky but behind opaque scene geometry.
  if(bow>.001&&sunCos<-.69&&h>.0){
    float radius=acos(clamp(-sunCos,.0,1.));
    vec3 channel=(vec3(.736,.719,.701)-radius)*69.;
    vec3 spectrum=exp(-channel*channel);
    vec2 drops=cloudGrain((origin+ray*1050.+flow)*.00046,1.4);
    float column=.54+.53*smoothstep(.22,.62,drops.g);
    float visible=smoothstep(.0,.072,h)*bow*column;
    float inner=1.-smoothstep(.684,.734,radius);
    colour+=visible*(spectrum*vec3(.24,.182,.194)+vec3(.035,.035,.038)*inner);
  }
  if(mode==1)colour=vec3(1.-trans);
  if(mode==2)colour=vec3(weatherAt(origin+ray*800.+flow));
  float depth=distanceSum+trans*12000.;
  return vec4(max(colour,vec3(0.)),depth);
}
void main(){
  vec2 screen=(uvSky+pixelSize*offset)*2.-1.;
  vec3 ray=normalize(mat3(cameraBasis)*vec3(screen*vec2(aspect,1.)*tanFov,-1.));
  gl_FragColor=trace(ray);
}`;
}

export const traceClouds=makeCloudTrace();
