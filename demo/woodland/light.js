import {rainSkinGLSL} from '../../src/rain-skin.js';
import {field} from './sun.js';
import {floorGLSL} from './canopy.js';

const finish=/* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
const material=/* glsl */`
uniform sampler2D patina;
vec4 pores(vec2 uvMetres,float width){
  float lod=clamp(log2(max(.001,222.*width)),0.,7.);
  return textureLod(patina,uvMetres,lod);
}
float aaStripe(float distanceToLine,float halfWidth,float aa){
  float edge=max(.00001,aa*.68);
  return (1.-smoothstep(halfWidth-edge,halfWidth+edge,abs(distanceToLine)))*
    clamp(1.59*halfWidth/edge,.0,1.);
}
vec3 gradientNormal(vec3 n,vec2 uvHere,vec2 gradient){
  vec3 px=dFdx(site);
  vec3 py=dFdy(site);
  vec2 du=dFdx(uvHere);
  vec2 dv=dFdy(uvHere);
  vec3 t=px*dv.y-py*du.y;
  vec3 b=py*du.x-px*dv.x;
  vec3 x=t*inversesqrt(max(1.e-23,dot(t,t)));
  vec3 y=b*inversesqrt(max(1.e-23,dot(b,b)));
  return normalize(n+(x*gradient.x+y*gradient.y)*sign(du.x*dv.y-du.y*dv.x));
}
vec3 foliage(vec3 base,vec3 norm,vec3 view,float light,float occlusion){
  float nv=dot(norm,view);
  vec3 face=norm*(nv<0.?-1.:1.);
  float skyward=face.y*.5+.5;
  float delta=dot(face,keyDir);
  float through=clamp(-delta,0.,1.);
  float mu=clamp(-dot(view,keyDir),0.,1.);
  float hue=.5+.5*sin(tissue.z*2.35+site.x*.38+site.z*.81);
  if(season.y>.5){
    float turn=smoothstep(.02,.53,hue+.19*chart.y);
    vec3 fall=mix(vec3(.74,.37,.017),vec3(.417,.038,.007),hue);
    float dye=dot(base,vec3(.27,.58,.15));
    base=mix(base,fall*(.125+4.41*dye),turn);
  }
  if(season.z>.5)base=mix(base,vec3(.071,.061,.041),.34+.42*hue);
  if(season.x>.5)base*=vec3(1.46,1.43,1.08);
  float back=through*(.92+.64*mu*mu);
  vec3 wax=mix(vec3(.82,1.,.66),vec3(1.44,1.12,.51),mu);
  vec3 direct=beam*light*(vec3(max(.0,delta))+wax*back);
  float lifted=.43+.53*skyward+.26*abs(norm.y)+through*(.14+.26*climate.x);
  vec3 ambient=dome*lifted*occlusion;
  ambient+=season.y*season.w*occlusion*vec3(.44,.153,.022)*(.46+through+mu);
  float gloss=pow(clamp(dot(reflect(-view,face),keyDir),0.,1.),46.);
  float grazing=pow(1.-clamp(abs(nv),0.,1.),3.);
  return base*(ambient+direct)+beam*gloss*light*.046+dome*(.004+.028*grazing)*occlusion;
}
// Upward area catches flakes. A gust deposits on the lee side of
// a ridge, while the crown gates the supply over each small patch.
float powder(vec3 p,vec3 n,float grain){
  if(climate.z<.001||n.y<=.08)return 0.;
  vec2 drift=breeze.yz*inversesqrt(1.+.14*dot(breeze.yz,breeze.yz));
  float access=skylight(p-vec3(drift.x,0.,drift.y)*.48);
  float slope=smoothstep(.12,.83,n.y-.12*dot(n.xz,drift));
  float drifted=.29*smoothstep(.55,1.,climate.z);
  float deposit=climate.z*(.46+.76*access+drifted)*slope+.64*(grain-.47);
  return smoothstep(.27,.83,deposit)*smoothstep(.09,.31,n.y);
}
`;

// Vein length, pleat and tip spacing follow the actual leaf. The chart
// travels with the stem while the lighting follows its changing normal.
export const leaf=field+material+rainSkinGLSL+/* glsl */`
void main(){
  vec3 view=normalize(eyePoint-site);
  float a=chart.x*2.-1.;
  float t=chart.y;
  float x=abs(a);
  float f=fwidth(a);
  float width=length(fwidth(tissue.xy));
  vec4 pore=pores(tissue.xy*vec2(16.1,14.2)+vec2(.043*tissue.z),width*17.);
  vec4 cortex=pores(tissue.xy*vec2(3.1,2.4)+vec2(.721*tissue.z),width*3.1);
  float phase=t*16.-.75*x-.233*x*x+.084*sin(29.*t+tissue.z)+.17*sign(a);
  phase+=x*(.065*sin(t*53.+4.8*x+tissue.z)+.107*(cortex.r-.51)+.041*(pore.r-.49));
  float h=fract(phase+.5)-.5;
  // Finer cross veins emerge from each primary rib. Use the continuous
  // phase for derivatives so the seams don't flicker during a gust.
  float span=abs(tissue.x)*228.+.18*sin(phase*6.283)+1.62*cortex.r+.65*pore.r;
  float stem=fract(span+.5)-.5;
  float crossVein=aaStripe(stem,.046,fwidth(span))*(1.-smoothstep(.15,.55,abs(h)));
  float crease=(1.-t*.71);
  float mid=aaStripe(a,.022*crease,f);
  float rib=aaStripe(h,.021-.013*x,fwidth(phase))*smoothstep(.0,.062,x);
  float edge=aaStripe(1.-x,.008,f);
  float fade=1.-smoothstep(.004,.027,width);
  float mould=(.4-cortex.r)*.88+(.49-pore.r)*.91;
  float folded=sin(6.28318*h)*(.058+.095*cortex.r)+sign(h)*rib*.21;
  vec2 bend=vec2(-.18*mid*sign(a)+.075*sign(a)*cos(6.283*h),folded);
  bend.x+=.048*crossVein*sign(stem*a);
  bend+=(pore.ba-vec2(.5))*.358+(cortex.ba-vec2(.5))*.29;
  vec3 norm=gradientNormal(normalize(orientation),tissue.xy,bend*fade);
  float glimmer=surfaceSun(site,normalize(orientation));
  vec3 base=ink.rgb*(1.08+1.12*mould+.061*sin(6.28*h))*(1.-.24*climate.x);
  base*=mix(vec3(.58,.88,1.31),vec3(1.17,1.21,.68),smoothstep(.21,.72,cortex.r));
  float fleck=smoothstep(.71,.81,.59*cortex.r+.57*pore.r);
  base=mix(base,vec3(.196,.065,.012),fleck*(.23+.72*x));
  base*=1.-.28*smoothstep(.79,.86,pore.r+edge*.11);
  vec3 sap=mix(vec3(.18,.24,.046),vec3(.51,.428,.079),pore.r);
  base=mix(base,sap,.136*pore.g+.095*cortex.g+.33*edge+.16*crossVein);
  base=mix(base,sap,.76*mid+.45*rib);
  vec3 rgb=foliage(base,norm,view,glimmer,.66+.33*skylight(site));
  float age=smoothstep(.87,1.,t)*smoothstep(.54,.65,cortex.r);
  rgb*=vec3(1.+age,1.-.52*age,1.-.71*age);
  float left=climate.x*smoothstep(-.19,.46,norm.y);
  float rubbed=smoothstep(.33,.56,pore.r+.49*(cortex.r-.51));
  left*=.59+.41*rubbed;
  vec3 refl=reflect(-view,norm);
  float lightwell=pow(max(0.,dot(refl,normalize(vec3(-.31,.84,-.46)))),23.);
  vec2 opening=site.xz*.39+refl.xz*(.41/(.34+max(0.,refl.y)));
  vec4 gap=pores(opening,width*13.);
  float catchLight=smoothstep(.45,.72,gap.r+.161*gap.g);
  rgb+=dome*left*(.29+1.05*catchLight)*(lightwell*(.085+.39*pore.r)+.048*pow(max(0.,refl.y),3.));
  rgb=awRainSkin(rgb,site,tissue.xy+vec2(.158,.33)*tissue.z,norm,view,vec3(0.,1.,0.),
    keyDir,beam*glimmer,dome*1.55,left);
  // Catch snow on the blade's slope. Cuticle normals can sparkle but
  // their sub-millimetre ridges do not support separate banks of snow.
  vec3 slope=normalize(orientation);
  float grain=clamp(1.37*cortex.r+1.22*pore.r-.73-.13*pore.g,.0,1.);
  float snow=powder(site,slope,grain);
  vec3 ice=(dome*(.31+.23*norm.y)+beam*.27*glimmer)*(.59+.57*pore.r+.19*grain);
  ice+=dome*.23*smoothstep(.72,.79,pore.r+.136*pore.g);
  gl_FragColor=vec4(mix(rgb*(1.-.86*snow*(1.-snow)),ice,snow),1.);
`+finish;

export const bead=field+rainSkinGLSL+/* glsl */`
uniform sampler2D patina;
// Approximate the second interface with an osculating sphere. Use the
// actual canopy transmission in both lobes, with finer leaf silhouettes
// from the shared grain texture. No additional scene capture.
vec3 clearing(vec3 ray){
  vec2 q=ray.xz/(abs(ray.y)+.41);
  float opening=skylight(site+vec3(q.x,1.3,q.y)*2.1);
  vec4 twig=textureLod(patina,q*.39+site.xz*.31,1.3);
  float gap=smoothstep(.33,.56,.85*twig.r+.11*twig.g+.19*opening);
  float above=smoothstep(-.44,.32,ray.y);
  vec3 land=vec3(.071,.13,.033)*dome*(.57+.64*twig.r);
  vec3 sky=mix(skyMist,dome,.57)*(.23+.88*gap+.67*above);
  return mix(land,sky,above*(.27+.73*gap));
}
void main(){
  vec3 view=normalize(eyePoint-site);
  vec3 n=normalize(orientation);
  n*=dot(view,n)<0.?-1.:1.;
  float lit=surfaceSun(site,n);
  vec3 interior=ink.rgb*(dome*.74+beam*(.17*lit));
  if(season.y>.5)interior*=vec3(2.07,.63,.24);
  vec3 r=reflect(-view,n);
  float mu=clamp(dot(n,view),0.,1.);
  float bend=sqrt(.4375+.5625*mu*mu);
  vec3 ray=-.75*view+n*(.75*mu-bend);
  vec3 outlet=normalize(n+2.*bend*ray);
  vec3 through=1.333333*ray+(mu-1.333333*bend)*outlet;
  float free=max(ink.a,tissue.z);
  float fresnel=awFresnel(mu);
  vec3 clear=clearing(through);
  vec3 under=mix(interior*.58+clear*.26,clear,.71*free);
  vec3 rgb=mix(under,clearing(r)*2.53,fresnel);
  rgb+=beam*lit*(1.9*pow(max(0.,dot(r,keyDir)),147.));
  rgb+=dome*(.34*pow(max(0.,r.y),8.)+.22*pow(max(0.,-r.y),9.));
  float window=pow(max(0.,dot(r,normalize(vec3(-.52,.68,.45)))),34.);
  float edge=pow(max(0.,dot(r,normalize(vec3(.34,-.79,.52)))),22.);
  rgb+=dome*(2.5*window+.49*edge);
  float rim=1.-mu;
  float mist=ink.a*(.07+.16*rim);
  gl_FragColor=vec4(mix(rgb,dome,mist),1.);
`+finish;

export const shadeForest=field+floorGLSL+material+rainSkinGLSL+/* glsl */`
void main(){
  vec3 n=normalize(orientation);
  vec3 view=normalize(eyePoint-site);
  float kind=ink.a;
  vec2 metric=tissue.xy;
  float width=length(fwidth(metric));
  vec4 patternCoarse=pores(metric*.68+vec2(tissue.z),width*.68);
  vec2 small=metric*vec2(7.8,5.3);
  vec4 flake=pores(small,width*7.8);
  vec3 base=ink.rgb;
  vec3 face=n*(dot(view,n)<0.?-1.:1.);
  float sun=surfaceSun(site,n);
  float wet=kind>.5&&kind<1.5?climate.x:climate.w;
  vec3 rgb=vec3(0.);
  float range=length(eyePoint-site);
  float nearDetail=1.-smoothstep(3.,16.,range);
  float pool=0.;
  float waxiness=0.;
  if(kind<.5){
    // Grain stretches along the branch. Anisotropic ridges break and
    // reconnect at two scales instead of repeating around the trunk.
    vec2 wood=metric*vec2(3.14,.61)+vec2(.122*tissue.z,.39*tissue.z);
    wood.x+=.45*patternCoarse.r+.066*flake.r;
    vec4 fibres=pores(wood,width*2.);
    vec4 seam=pores(wood*vec2(1.71,1.56)+vec2(fibres.r*.19,.22),width*3.1);
    float ridge=smoothstep(.28,.65,.76*fibres.r+.38*seam.r-.19*seam.g);
    float crack=smoothstep(.45,.7,.84*seam.g+.31*flake.g+.24*fibres.g);
    float treeBase=1.-smoothstep(.21,2.52,site.y);
    float spot=patternCoarse.r*.76+.36*seam.r+.32*flake.r+.176*treeBase+.068*n.y;
    float lichen=smoothstep(.871,1.008,spot+.066*flake.g);
    vec3 crust=mix(vec3(.258,.264,.198),vec3(.082,.154,.027),treeBase*.74+.26*flake.r);
    float seamDepth=.6*crack+.26*(1.-smoothstep(.26,.55,fibres.r));
    base*=vec3((.46+.91*ridge+.69*flake.r+.27*patternCoarse.r)*(1.-seamDepth));
    base=mix(base,crust*(.32+1.53*seam.r-.44*flake.g),lichen);
    vec3 tangent=normalize(vec3(face.z,0.,.0001-face.x));
    float relief=(fibres.b-.5)*1.48+(seam.b-.5)*1.19;
    face=normalize(face+tangent*relief+(vec3(flake.b,seam.a,flake.a)-vec3(.5))*.98);
    waxiness=(.28+.57*ridge)*(1.-.64*lichen)*(1.-.68*crack);
  }
  if(kind>2.5){
    vec4 dust=pores(2.4*small,width*16.);
    float grains=.22+patternCoarse.r*.91+flake.r*.81;
    float soft=clamp(1.3*patternCoarse.r+.57*dust.r-.51*flake.g-.22,.19,1.1);
    base*=grains*(.43+.75*dust.r+.41*flake.g);
    vec3 grit=vec3(dust.b,flake.b,dust.a)-vec3(.5);
    face=normalize(face+grit*.76);
    if(kind<3.5){
      float track=abs(site.x+1.23+1.13*sin(.51*site.z+.3));
      float margin=1.-smoothstep(.18,.95,track+.31*(patternCoarse.r-.5));
      float pore=smoothstep(.29,.72,patternCoarse.r+.33*flake.r-.16*dust.r);
      float compression=margin*pore;
      float tread=smoothstep(.1,.33,track)*(1.-smoothstep(.21,.6,track));
      float water=wet+.61*compression+.21*tread;
      pool=margin*smoothstep(1.24,1.64,water+.33*(dust.r-.5)-.24*flake.g);
      float moss=smoothstep(.31,.77,soft)*(.88-.86*margin);
      base=mix(base,vec3(.068,.137,.026)*grains*soft,moss);
      base*=(1.03-.47*compression)*(.61+.84*flake.r-.24*dust.g);
      face=normalize(mix(face,vec3(.0,1.,.0)+grit*.068,pool));
    }
    waxiness=mix(.09+.26*soft,1.02,pool);
  }
  float skyUp=clamp(face.y*.5+.5,0.,1.);
  float direct=max(0.,dot(face,keyDir));
  float canopyLight=skylight(site);
  float ao=(.65+.35*smoothstep(.0,1.54,site.y))*(.72+.57*canopyLight);
  float contact=kind>2.5&&kind<3.5?mix(groundLight(site,width),1.,.04+.56*climate.z):1.;
  ao*=contact;
  if(kind>.5&&kind<1.5){
    float edge=abs(chart.x-.5)*2.;
    float scale=1.-smoothstep(.0008,.0032,width);
    float twig=1.-smoothstep(.014,.093,edge);
    float cell=fract(10.2*chart.y-2.8*edge+1.2*edge*edge);
    float vein=1.-smoothstep(.012,.103,abs(cell-.5));
    float growth=.5+.5*sin(tissue.z*3.92);
    base*=mix(vec3(.74,.87,1.29),vec3(1.46,1.18,.74),growth);
    base*=.54+.74*patternCoarse.r+.59*flake.r+.39*twig+.25*vein*scale-.06*edge;
    base=mix(base,vec3(.224,.241,.069),scale*(.41*twig+.17*vein));
    waxiness=.53+.63*nearDetail;
    rgb=foliage(base,face,view,sun,ao);
  }else{
    float sideLight=.5+.5*dot(face,normalize(vec3(-.71,.56,-.44)));
    rgb=base*(dome*(.27+.54*skyUp+.46*sideLight)*ao+beam*sun*(.04+direct));
  }
  vec3 r=reflect(-view,face);
  float coat=wet;
  if(kind>1.5&&kind<2.5){
    float facing=clamp(dot(face,view),0.,1.);
    float velvet=.49+.51*sqrt(facing);
    if(season.x>.5)rgb*=vec3(.71,2.1,1.57);
    if(season.z>.5)rgb*=vec3(.81,.66,.82);
    vec4 skin=pores(metric*vec2(23.,31.)+vec2(tissue.z),width*17.);
    float freckle=smoothstep(.61,.77,skin.r+.28*skin.g);
    float colour=(.39+.32*patternCoarse.r+.71*flake.r+.24*skin.r)*(1.-.57*freckle);
    float bloom=pow(max(0.,dot(r,normalize(vec3(-.69,.75,.12)))),17.);
    float dew=pow(max(0.,dot(r,normalize(vec3(.29,.83,-.4)))),54.);
    coat=.29+.5*wet;
    waxiness=.64;
    rgb*=velvet*colour;
    float blush=smoothstep(.24,.83,chart.y+.26*(flake.r-.5));
    rgb+=base*dome*vec3(1.,1.24,.97)*(.37+.64*max(0.,face.y)+.37*(1.-facing));
    rgb*=mix(vec3(1.09,1.26,.91),vec3(.68,.53,.74),blush);
    rgb+=dome*(.16+.61*wet)*(bloom+.71*dew)*(.37+1.24*skin.r);
  }
  float openSky=smoothstep(.19,.89,r.y);
  float glare=pow(max(0.,dot(r,normalize(vec3(-.28,.762,-.549)))),10.);
  float reflection=.023+.41*pow(1.-clamp(dot(face,view),0.,1.),4.);
  vec3 sheen=dome*(contact*(openSky+1.39*glare)*reflection)+beam*(.31*sun*pow(max(0.,dot(keyDir,r)),55.));
  float eyeHeight=clamp(r.y,0.,1.);
  vec2 opening=site.xz+r.xz*(2.68/(.21+eyeHeight));
  vec4 screenLeaf=pores(opening*.29,width*1.5);
  float leafLight=smoothstep(.35,.68,screenLeaf.r+.146*screenLeaf.g);
  sheen*=waxiness*(.57+2.32*leafLight);
  vec3 gleam=skyMist*contact*(.16+1.84*leafLight)*(.37+.93*glare);
  rgb=mix(rgb,rgb*vec3(.81,.87,.91)+sheen*(.4+.68*canopyLight),coat);
  rgb=mix(rgb,gleam,pool*(.09+.37*smoothstep(0.,.82,1.-dot(view,face))));
  float droplets=kind>.5&&kind<2.5?wet*(1.-smoothstep(1.2,2.4,range)):0.;
  rgb=awRainSkin(rgb,site,metric+vec2(tissue.z),face,view,vec3(0.,1.,0.),
    keyDir,beam*sun,dome*1.24,droplets);
  float snowAmount=powder(site,n,.56*patternCoarse.r+.44*flake.r);
  vec3 ice=(dome*(.22+.44*skyUp)*ao+sun*beam*direct*.51)*(.49+.76*flake.r);
  rgb=mix(rgb,ice,snowAmount);
  gl_FragColor=vec4(rgb,1.);
`+finish;
