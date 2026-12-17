import {shadowLookup} from '../src/sky.js';
import {CatmullRomCurve3, Euler, Mesh, Vector4} from 'three';
import {Batch,branch,dice,sphere,tau,up,vec} from './botany.js';
import {ridge} from './terrain.js';
import {moments} from './start.js';
import {makeGrain} from './grain.js';

// A near crown, rooted at the overlook. Stage the branch silhouettes in the
// opening shot, then leave them in world space while the eye pans past them.
export function crown(theme,aspect,fov,yaw,level){
  const shot=moments[theme],pitch=shot.pitch;
  const rotation=new Euler(pitch,yaw,0,'YXZ');
  const angle=Math.tan(fov*Math.PI/360);
  const at=(x,y,d)=>vec((2*x-1)*angle*aspect, (1-2*y)*angle, -1)
    .multiplyScalar(d).applyEuler(rotation).add(vec(0,52,0));
  const b=new Batch(40960),rand=dice(657),jitter=()=>rand()*2-1;
  const off=(a,d)=>vec(Math.cos(a)*d,0,Math.sin(a)*d);
  const bark=[.096,.04,.021];
  const spring=theme==='spring',summer=theme==='summer'||theme==='after'||theme==='blue';
  const thin=level==='low';

  function blade(start,dir,face,length,width,hinge,kind,colour,id){
    const along=dir.normalize(),across=vec().crossVectors(along,face).normalize();
    const top=vec().crossVectors(across,along).normalize();
    const n=vec(),p=vec();
    const petal=kind===2,rows=petal?4:6,cols=petal&&!thin?4:2;
    const wave=jitter();
    for(let i=0;i<=rows;i++){
      const t=i/rows,h=Math.sin(Math.PI*t);
      const shell=petal?.13+.86*Math.sin(t*2.35):.01+Math.pow(h,.69)*(1.12-.31*t);
      const sag=petal?.36*t*t:.11*h-.18*t*t;
      for(let j=0;j<=cols;j++){
        const s=j*2/cols-1;
        const x=s*shell*width;
        const round=petal?t**3*(.076*(1-s*s)-.12*s**4):0;
        const lift=width*shell*(petal?.34*s*s:-.27*Math.abs(s));
        p.copy(start).addScaledVector(along,(t+round)*length).addScaledVector(across,x)
          .addScaledVector(top,sag*length+lift+x*t*.31*wave);
        n.copy(top).addScaledVector(along,petal?-.7*t:.31*t-.28*Math.cos(t*Math.PI))
          .addScaledVector(across,(petal?-.69:.31)*s-t*.31*wave).normalize();
        const key=b.vertex(p,n,.5+s*.5,t,colour,kind,x,t*length,id,hinge+.055*length*t);
        if(i<rows&&j<cols)b.cell(key,cols+1);
      }
    }
  }

  function bloom(base,r,hinge){
    const face=vec(jitter()*.96,jitter()*.91,.42+.78*rand()).normalize().applyEuler(rotation);
    const across=vec().crossVectors(face,up).normalize(),other=vec().crossVectors(across,face);
    const id=rand(),phase=id*tau;
    const pink=rand();
    const colour=[.99,.23+.56*pink,.39+.47*pink];
    const c=base.clone().addScaledVector(face,r*.17);
    for(let i=0;i<5;i++){
      const a=phase+tau*i/5+.066*jitter();
      const direction=across.clone().multiplyScalar(Math.cos(a)).addScaledVector(other,Math.sin(a))
        .addScaledVector(face,(i%2?.15:-.07)+.11*jitter());
      blade(base,direction,face,r*(1+.11*jitter()),r*.51,hinge,2,colour,id);
    }
    sphere(b,c,vec(.24,.23,.22).multiplyScalar(r),[.96,.28,.021],3,id,6,.05,hinge);
    for(let i=0;i<(thin?3:7);i++){
      const a=phase+tau*i/7;
      const tip=c.clone().addScaledVector(across,r*.27*Math.cos(a)).addScaledVector(other,r*.27*Math.sin(a))
        .addScaledVector(face,r*(.33+.21*jitter()));
      branch(b,[c,tip],[.024*r,.018*r],[.65,.23,.043],id,3,0,0,hinge);
      sphere(b,tip,vec(.061,.08,.066).multiplyScalar(r),[1.,.52,.07],3,id,4,0,hinge);
    }
  }

  function spray(start,angle,scale,hinge,side,density){
    const az=tau*rand(),across=off(az,1);
    const step=vec(side*Math.cos(angle),Math.sin(angle),jitter()*.8).normalize()
      .applyEuler(rotation).multiplyScalar(scale);
    const end=start.clone().add(step);
    const middle=start.clone().addScaledVector(step,.53).addScaledVector(up,-scale*.127);
    const bend=.018*scale;
    branch(b,[start,middle,end],[.0042,.0027,.0011],bark,rand(),5,0,bend,hinge);
    for(let i=1;i<=density;i++){
      const f=i/density;
      const root=middle.clone().lerp(f<.5?start:end,Math.abs(2*f-1));
      const here=hinge+bend*f;
      const dir=off(az+i*2.4,.69+.26*rand()).addScaledVector(up,.78*jitter()-.24);
      const l=(spring?.079:.16)*(.59+.7*rand());
      const pigment=spring?[.071,.19,.018]:summer?[.046,.145,.022]:[.41,.03+.119*rand(),.015];
      blade(root,dir,across.clone().addScaledVector(up,1.67),l,.31*l,here,1,pigment,rand());
      if(!spring||i<density-1&&rand()>.09)continue;
      const stem=vec(.023*jitter(),.019*jitter(),.022*jitter());
      const pos=root.clone().add(stem);
      branch(b,[root,pos],[.0013,.0009],[.137,.086,.013],0,4,0,0,here);
      if(i===density||rand()>.34)bloom(pos,.017+.016*rand(),here);
      else sphere(b,pos,vec(.007,.012,.008),[.91,.094,.156],2,rand(),7,.04,here);
    }
  }

  function bough(curve,width,count,side){
    const path=new CatmullRomCurve3(curve.map(p=>at(...p))).getPoints(28);
    const hinge=.0066;
    const p0=path[0].clone();
    p0.y=ridge(p0.x,p0.z)-.09;
    const elbow=p0.clone().lerp(path[0],.85);
    elbow.x-=side*.18;
    branch(b,[p0,elbow,path[0]],[.16,.098,width],bark,1.61,10,.072);
    branch(b,path,path.map((_,i)=>width*(1-.98*i/28)**.8),bark,3.98,9,.074,hinge);
    for(let i=0;i<count;i++){
      const k=Math.round(4+24*(i+rand())/count);
      const a=.32+(i%2?1.06:-1.12)+jitter()*.68;
      const scale=(spring?.129:.18)*(.56+.76*rand());
      spray(path[k],a,scale,hinge*k/28,side,thin?3:5);
    }
  }
  // Reuse the valley's procedural needle atlas in several radial planes.
  // Its three data channels store canopy depth and two normal components.
  function spruce(u,v,d,index){
    const tip=at(u,v,d),foot=tip.clone();
    foot.y=ridge(foot.x,foot.z)-.28;
    const h=tip.y-foot.y;
    const width=h*(.216+.04*rand());
    for(let i=0;i<4;i++){
      const a=i*Math.PI/4+yaw+jitter()*.18;
      const n=off(a+Math.PI*.5,1);
      const base=b.count;
      for(let j=0;j<2;j++)for(let side=0;side<2;side++){
        const p=(j?tip:foot).clone().add(off(a,(side*2-1)*width));
        const u=(index+.008+.984*side)*.25;
        b.vertex(p,n,u,j,[.028,.074,.041],4,side,j,index,j*.016);
      }
      b.cell(base,2);
    }
  }

  if(spring){
    bough([[1.18,.73,1.26],[1.04,.34,1.24],[.9,.18,1.11],[.73,.14,1.04],[.61,.268,.92]],.049,27,-1);
    bough([[1.14,.36,1.43],[.914,.13,1.53],[.86,.016,1.4],[.63,-.04,1.31]],.034,19,-1);
    bough([[-.16,1.08,1.72],[-.045,.65,1.43],[.081,.57,1.33],[.137,.408,1.48]],.048,19,1);
  }else if(summer){
    bough([[1.16,.45,1.72],[.99,.186,1.46],[.93,.031,1.83],[.72,-.034,1.51]],.056,23,-1);
    bough([[-.32,1.13,1.41],[-.09,.84,1.56],[.018,.815,1.51],[.147,.752,1.41]],.051,15,1);
  }else if(theme==='winter'){
    spruce(.987,.033,11.4,1);
    spruce(.881,.32,16.3,0);
    spruce(-.017,.233,9.3,2);
    spruce(.082,.492,13.2,3);
  }else{
    bough([[1.19,.73,1.81],[1.06,.233,1.65],[.947,.123,1.58],[.845,-.017,1.5]],.052,19,-1);
  }
  return b.geometry();
}

const shader=/*glsl*/`
uniform vec3 sun,beam,stroke;
uniform vec3 eyePoint;
uniform float snow,night,glow,power,wet;
uniform sampler2D firAtlas,patina;
`+shadowLookup+/*glsl*/`
void main(){
  float kind=floor(ink.a+.5);
  vec3 view=normalize(eyePoint-site);
  vec3 n=normalize(orientation);
  vec4 tuft=vec4(0.);
  if(kind==4.){
    tuft=textureLod(firAtlas,chart.xy,0.);
    if(tuft.a<.42)discard;
    tuft/=tuft.a;
    vec3 side=vec3(n.z,0.,-n.x);
    vec3 front=n*sign(dot(view,n));
    float nx=2.*tuft.g-1.;
    n=normalize(side*nx+front*sqrt(max(.02,1.-nx*nx))+vec3(0.,2.*tuft.b-.54,0.));
  }
  vec2 grainScale=kind==0.?vec2(4.3,.77):vec2(5.4,4.7);
  vec2 cut=tissue.xy*grainScale+vec2(tissue.z);
  float level=clamp(log2(max(.01,256.*length(fwidth(cut)))),0.,6.);
  vec4 pattern=textureLod(patina,cut,level);
  vec4 pore=textureLod(patina,cut*4.74,level+2.2);
  if(kind!=4.)n=normalize(n+(vec3(pore.ba,pattern.a)-.5)*(kind==0.?.49:.136));
  vec3 face=n*(dot(view,n)<0.?-1.:1.);
  float light=dot(face,sun);
  float through=max(-light,0.);
  float direct=max(light,0.);
  float key=power*(1.-cloudShadow(site));
  float rim=pow(max(.0,-dot(view,sun)),4.);
  vec3 front=beam*(key*2.7);
  float upness=.54+.43*face.y;
  vec3 dome=mix(vec3(.4,.55,.82),vec3(.039,.075,.19),night)*upness;
  vec3 base=ink.rgb;
  if(kind<.5){
    float ridges=pattern.r+.42*pore.r-.39*pattern.g;
    base*=.42+.77*ridges+.41*pore.b;
    base+=vec3(.11,.076,.031)*smoothstep(.72,.86,ridges);
  }
  if(kind==1.){
    float a=abs(chart.x-.5)*2.;
    base*=.43+.58*pattern.r+.49*pore.r+.24*pattern.g;
    float scar=smoothstep(.81,.94,.51*pattern.r+.67*pore.r+.08*a);
    base=mix(base,vec3(.21,.036,.009),scar);
    float rib=abs(fract(chart.y*9.-1.61*a)-.5);
    float line=1.-smoothstep(.0,.08,min(a,rib));
    base*=.44+.42*chart.y+.51*tissue.z+.17*line;
    base+=vec3(.053,.046,.006)*(1.-smoothstep(.0,.036,a));
    front*=vec3(1.,.94,.81);
    direct+=through*(.77+.77*rim);
  }
  if(kind==2.){
    float centre=1.-smoothstep(.06,.68,chart.y);
    base=mix(base,vec3(.73,.034,.152),centre*.87);
    base*=.73+.25*chart.y+.08*sin(chart.x*32.+chart.y)+.24*pore.r;
    dome+=vec3(.34,.146,.135)*(1.-night);
    direct+=.93*through;
  }
  if(kind==3.)direct+=.75;
  if(kind==4.)base*=.16+.86*tuft.r;
  float sheen=pow(max(0.,dot(reflect(-view,face),sun)),47.);
  vec3 colour=(front*direct+dome)*base;
  colour+=front*sheen*(.029+.13*wet);
  float deposit=smoothstep(.31,1.05,snow*(.41+.42*n.y+.42*pattern.r+.21*pore.r));
  vec3 ice=vec3(.62,.72,.95)*(dome*(.57+.33*upness)+front*direct*.46);
  ice+=vec3(.048,.084,.11)*(1.-night);
  ice*=.37+.68*pattern.r+.5*pore.r;
  if(kind==4.){
    float cover=smoothstep(.43,.88,tuft.r*.51+tuft.b*.43+.34*pattern.r);
    deposit=cover*min(1.,snow*1.35);
    float sideLight=max(0.,dot(face,normalize(vec3(-.72,.51,-.47))));
    ice*=.36+.76*tuft.r+.58*sideLight;
    ice+=vec3(.89,.37,.22)*(.023+.24*sideLight)*(1.-night);
  }
  colour=mix(colour,ice,deposit);
  vec3 towards=normalize(stroke-site+vec3(0.,185.,0.));
  float veinLight=.48+.71*abs(dot(face,towards));
  float glint=pow(max(0.,dot(reflect(-view,face),towards)),18.);
  colour+=vec3(.48,.7,1.)*glow*(base*veinLight*.94+.056*upness+wet*glint*.74);
  gl_FragColor=vec4(colour,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function frameTree(group,u,makeMaterial){
  let mesh,signature,patina;
  const breeze=new Vector4();
  function frame(theme,camera,yaw,level){
    if(mesh)mesh.visible=!!theme;
    if(!theme)return;
    const aspect=Math.round(camera.aspect*20)/20;
    const key=[theme,aspect,level].join(':');
    if(signature===key)return;
    const geometry=crown(theme,aspect,camera.fov,yaw,level);
    if(mesh){mesh.geometry.dispose();mesh.geometry=geometry}
    else{
      patina=makeGrain();
      mesh=new Mesh(geometry,makeMaterial('crown',shader,{...u,breeze:{value:breeze},patina:{value:patina}}));
      mesh.name='Overlook · near branches';
      group.add(mesh);
    }
    signature=key;
  }
  return {frame,dispose(){patina?.dispose()},update(s){breeze.set(s.time,s.windX,s.windZ,s.rain)}};
}
