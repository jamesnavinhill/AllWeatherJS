// The glass kit's rounded shoulder, IOR 1.46, contact well and release
// wave, adapted for an HDR backdrop and surfaces exposed to weather.
// Positions and radii throughout this pass are in CSS pixels.
export const glassShader=/*glsl*/`
varying vec2 uvSky;
uniform vec4 pane,bevel;
uniform sampler2D backdrop;
uniform vec4 screenSize,lamp,climate,press;
uniform vec3 shine;
uniform vec2 wave;
float seedGlass(vec2 p){
  vec3 r=fract(p.xyx*vec3(.1031,.1030,.0973));
  r+=dot(r,r.yzx+33.33);
  return fract((r.x+r.y)*r.z);
}
float grainGlass(vec2 p){
  vec2 i=floor(p);
  vec2 f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(seedGlass(i),seedGlass(i+vec2(1.,0.)),f.x),
             mix(seedGlass(i+vec2(0.,1.)),seedGlass(i+1.),f.x),f.y);
}
vec3 glassSample(vec2 p){
  vec2 s=p/screenSize.xy;
  return texture2D(backdrop,vec2(s.x,mix(1.-s.y,s.y,screenSize.w))).rgb;
}
// Fine ice plates grow in from exposed edges. Crystals stay fixed to the
// glass when panning, and their boundaries recede first during a thaw.
vec2 hoarfrost(vec2 p,float depth,vec2 n,float ice){
  vec2 uv=p+bevel.z;
  float field=.55*grainGlass(.046*uv)+.32*grainGlass(.135*uv)+.13*grainGlass(.71*uv);
  vec2 lattice=(uv+field*2.)*.145;
  vec2 st=vec2(lattice.x+lattice.y*.57735,lattice.y*1.1547);
  float planes=abs(fract(st.x)-.5)+abs(fract(st.y)-.5)+abs(fract(st.x-st.y)-.5);
  float grain=seedGlass(floor(uv*1.36));
  float veins=1.-smoothstep(.0,.13,abs(planes-.5));
  float bank=(.6-.26*n.y+.24*abs(n.x))*(1.9+13.*field+2.*grain);
  float line=ice*bank-2.-depth;
  float frost=smoothstep(-1.65,.86,line);
  float bright=frost*(.09+.45*field+.19*grain+.51*veins);
  return vec2(frost,bright);
}
// Sparse beads collect at the lip and slide under gravity and light wind.
// A moving cell carries both the refracting normal and the highlight.
vec3 onGlass(vec2 p,float wet){
  float col=floor(p.x/13.);
  float slide=seedGlass(vec2(col,13.7));
  float time=climate.z;
  vec2 grid=vec2(p.x,p.y-time*(.6+slide*slide*7.6))/vec2(13.,15.);
  vec2 id=floor(grid);
  float size=seedGlass(id+8.13);
  vec2 jitter=vec2(seedGlass(id),seedGlass(id+6.6))-.5;
  vec2 v=(fract(grid)-.5-jitter*.52)*vec2(13.,15.);
  v.x-=climate.w*v.y*.035;
  v.y*=.77+.22*slide;
  float r=(.76+1.86*size*size)*smoothstep(.0,.44,wet-.68*(1.-size));
  float dist=length(v);
  float amount=1.-smoothstep(r-.26,r+.45,dist);
  return vec3(v/max(.25,r),1.)*(amount*smoothstep(.15,.55,r));
}
// The play wheel and the two rows share one continuous polished outline.
float glassBody(vec2 p){
  float r=pane.w-.8;
  vec2 c=p+vec2(pane.z-r,0.);
  float wheel=length(c)-r;
  float corner=r*.39;
  vec2 q=abs(p-vec2(r*.5,0.))-vec2(pane.z-.5*r,r*.835)+corner;
  float rack=min(max(q.x,q.y),0.)+length(max(q,vec2(0.)))-corner;
  float h=max(.0,1.-abs(rack-wheel)/(r*.6));
  return min(rack,wheel)-h*h*r*.15;
}
void main(){
  vec2 P=vec2(uvSky.x,1.-uvSky.y)*screenSize.xy;
  vec2 p=P-pane.xy;
  vec2 q=abs(p)-pane.zw+bevel.x;
  vec2 n=sign(p)*normalize(max(q,vec2(0.))+vec2(.0001));
  if(max(q.x,q.y)<0.){
    if(q.x>q.y)n=vec2(sign(p.x),0.);
    else n=vec2(0.,sign(p.y));
  }
  float d=min(max(q.x,q.y),0.)+length(max(q,vec2(0.)))-bevel.x;
  if(bevel.w==1.){
    d=glassBody(p);
    vec2 h=vec2(.21,0.);
    n=normalize(vec2(glassBody(p+h)-glassBody(p-h),glassBody(p+h.yx)-glassBody(p-h.yx))+vec2(.001));
  }
  float shell=step(.5,bevel.w);
  float edge=clamp(.5-d*screenSize.z,0.,1.);
  float depth=max(-d,0.);
  float x=clamp(depth/(4.8+shell*4.2),0.,1.);
  float s=1.-x;
  float face=x*x*(3.-2.*x);
  float tilt=.93*s*s*(1.6-.6*s);
  vec2 dl=P-press.xy;
  float rr=length(dl)+.001;
  vec2 dir=dl/rr;
  float dent=press.z*exp(-rr*rr/648.);
  float u=(rr-wave.x)/10.;
  float crest=exp(-u*u);
  float dip=exp(-(u+1.1)*(u+1.1)/2.56);
  vec2 contact=-dir*(dent*rr*.018+(-2.*u*crest+.43*(u+1.1)*dip)*wave.y*.39);
  vec2 ice=vec2(0.);
  vec3 bead=vec3(0.);
  if(climate.x>.005&&depth<16.)ice=hoarfrost(p,depth,n,climate.x);
  if(climate.y>.005&&depth<14.)bead=onGlass(p+bevel.z,climate.y)*(1.-smoothstep(6.,14.,depth));
  vec2 slope=n*tilt+contact+bead.xy*.89;
  slope*=min(1.,.959/max(length(slope),.0001));
  vec3 N=vec3(slope,sqrt(1.-dot(slope,slope)));
  vec3 ray=refract(vec3(0.,0.,-1.),N,.685);
  vec2 off=(17.+bevel.w*7.-5.*dent)*ray.xy/max(-ray.z,.15);
  vec2 split=off*.047+dir*crest*wave.y;
  vec2 Q=P+off;
  vec3 tr=vec3(glassSample(Q+split).r,glassSample(Q).g,glassSample(Q-split).b);
  vec2 blur=vec2(3.2,1.8);
  vec2 blur2=vec2(-1.8,3.2);
  vec3 soft=(glassSample(Q-blur)+glassSample(Q+blur)+glassSample(Q-blur2)+glassSample(Q+blur2))*.25;
  float m=face*(1.-bead.z*.6);
  tr=mix(tr,soft,.81*m);
  float grazing=pow(1.-N.z,2.2);
  vec3 outside=glassSample(P+n*(min(bevel.x,30.)+16.)*(.7+.9*grazing));
  vec2 incident=lamp.xy-P/screenSize.xy;
  vec2 L=normalize(vec2(-.33,-.77)+incident*.83);
  float k=dot(n,L);
  float line=exp(-depth/1.05);
  float stripe=incident.x+.064*incident.y;
  float sun=lamp.z*(.33+.94*exp(-stripe*stripe*69.));
  float flash=lamp.w;
  vec3 radiance=mix(vec3(.74,.87,1.),shine,.27+.71*lamp.z);
  vec3 tint=mix(vec3(.012,.029,.054),vec3(.129,.057,.006),bevel.y);
  if(shell>.5)tint=vec3(.013,.029,.055)*(.9+.12*n.y);
  if(bevel.w==3.)tint=vec3(.011,.096,.23);
  vec3 colour=(tr/(1.+2.6*tr))*mix(.89,.24,m)+tint*(.98-.38*p.y/pane.w)*face;
  colour+=vec3(.029,.046,.078)*face*(1.-smoothstep(-.4,.15,p.y/pane.w))*(1.-bevel.y);
  colour+=min(vec3(2.),outside)*(.056*s+.79*grazing+.12*bead.z);
  colour+=radiance*line*(.117+.54*max(k,0.)+.19*max(-k,0.))*(.58+sun+flash*1.4);
  colour+=radiance*(s*s*s*.125*(.5+.5*k)+sun*(.02+.14*s));
  colour*=1.-.24*s*s*max(-k,0.);
  vec3 lightDir=normalize(vec3(L,.88));
  vec3 halfRay=normalize(lightDir+vec3(0.,0.,1.));
  float star=pow(max(0.,dot(N,halfRay)),56.);
  colour+=radiance*(.4+sun+flash)*star*(.32+.54*bead.z);
  colour+=vec3(.53,.69,1.)*flash*(.12+line);
  colour+=radiance*(crest*wave.y*(.046+.22*s)+bead.z*.034);
  if(bevel.w==1.){
    float groove=exp(-pow(abs(depth-3.)*1.13,2.));
    float lip=exp(-pow(abs(depth-4.1)*1.48,2.));
    colour=colour*(1.-.49*groove)+radiance*lip*(.032-.019*k);
  }
  colour=mix(colour,vec3(.52,.77,1.)*(.058+ice.y*(.57+.26*sun)),ice.x*(.47+.43*shell));
  gl_FragColor=vec4(colour*(1.-dent*.16),edge);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
