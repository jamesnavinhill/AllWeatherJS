import {Batch,vec,branch,tau,up,dice,sphere} from '../botany.js';
import {groundLight} from './canopy.js';

function heightAt(x,z){
  const u=x+1.23+1.13*Math.sin(.51*z+.3);
  const trail=Math.min(1,Math.max(0,Math.abs(u)-.18));
  return .027*Math.sin(x*5+.42*z)+.127*Math.sin(.52*x+1.17*z)
    +.104*Math.sin(z*.61-.236*x)+.176*trail+.044*trail*Math.sin(1.63*x+.26*z)
    +.064*Math.max(0,Math.hypot(x,z*.84)-5.)
    +Math.min(8,Math.max(0,Math.hypot(x,z*.84)-8.)**1.12*
      (.21+.09*Math.sin(x*.43+z*.14)+.057*Math.sin(.82*x-.56*z)));
}

// The non-uniform ground mesh is also the collision surface. A bin fits
// inside one cell even at the centre, so a hit needs at most one correction.
const n=127,stride=n+1;
const axis=Float32Array.from({length:stride},(_,i)=>{
  const u=i/n*2-1;
  return 6*u+28*u**3;
});
const heights=Float32Array.from({length:stride*stride},(_,i)=>
  heightAt(axis[i%stride],axis[Math.floor(i/stride)]));
const bins=new Uint8Array(68*16);
for(let i=0,j=0;i<bins.length;i++){
  const x=i/16-34;
  while(axis[j+1]<=x)j++;
  bins[i]=j;
}
function cell(x){
  const k=bins[Math.floor((x+34)*16)];
  return x>=axis[k+1]?k+1:k;
}
export function floorAt(x,z){
  if(x<=-34||x>=34||z<=-34||z>=34)return heightAt(x,z);
  const i=cell(x),j=cell(z);
  const u=(x-axis[i])/(axis[i+1]-axis[i]),v=(z-axis[j])/(axis[j+1]-axis[j]);
  const a=i+stride*j,b=a+stride+1;
  return u+v<=1?heights[a]*(1-u-v)+heights[a+1]*u+heights[a+stride]*v
    :heights[b]*(u+v-1)+heights[b-1]*(1-u)+heights[b-stride]*(1-v);
}

const xyz=vec(),N=vec(),side=vec(),along=vec(),P=vec(),M=vec();
function blade(b,base,d,width,c,id,sway,curl=.064,hinge=0){
  along.copy(d).normalize();
  side.set(Math.cos(id),.37*Math.sin(4.23*id),Math.sin(id)).projectOnPlane(along).normalize();
  N.crossVectors(side,along).normalize();
  if(N.y<0)N.negate();
  const length=d.length();
  // Near the eye, the blade has a folded keel, a bent tip and a
  // slightly rolled rim. Never displace a free petiole off its stem.
  const near=base.x*base.x+base.z*base.z;
  if((near<3.12&&base.y<2.34&&length>.055)||(near<13.7&&base.y<2.54&&length>.138)){
    const steps=near<2&&length>.05&&width>.009?10:4;
    const wave=Math.sin(id*13.39);
    const offset=side.clone().multiplyScalar(width*.199*wave);
    const v=N.clone();
    for(let i=0;i<=steps;i++){
      const t=i/steps,u=Math.sin(t*Math.PI);
      const w=width*(.006+u**.72*(1.15-.32*t+.1*Math.cos(4.5*t+id))*(i%2?.963:1.034));
      const path=4*curl*t*(1-t)-.097*t*t;
      const apex=P.copy(base).addScaledVector(d,t)
        .addScaledVector(N,length*path).addScaledVector(offset,u);
      const slope=4*curl*(1-2*t)-.194*t;
      for(let j=-1;j<=1;j++){
        const edge=Math.abs(j);
        xyz.copy(apex).addScaledVector(side,j*w)
          .addScaledVector(N,w*(.17*edge+.41*j*(t-.37)*wave+.08*edge*Math.sin(16*t+j)));
        v.copy(N).addScaledVector(along,-slope).addScaledVector(side,-j*.31-.41*(t-.37)*wave).normalize();
        const a=b.vertex(xyz,v,j*.5+.5,t,c,1,j*w,t*length,id,hinge+sway*t*t);
        if(i<steps&&j<1)b.cell(a,3);
      }
    }
    return;
  }
  // Two offset shoulders and a tapered tip preserve a curved silhouette
  // at crown distances. Root and stem share a displacement coefficient.
  const i=b.vertex(base,M.copy(N).addScaledVector(along,-.27),.5,0,c,1,0,0,id,hinge);
  const turn=Math.sin(3.21*id);
  for(let j=0;j<2;j++){
    const t=j?.678+.056*turn:.287+.041*turn;
    const w=width*(j?.83-.07*turn:.91+.085*turn);
    const h=curl*length*4*t*(1-t);
    P.copy(base).addScaledVector(d,t).addScaledVector(N,h).addScaledVector(side,turn*.19*w);
    for(let k=-1;k<=1;k+=2){
      xyz.copy(P).addScaledVector(side,w*k).addScaledVector(N,w*(.12+k*turn*(t-.46)));
      M.copy(N).addScaledVector(side,-k*.36).addScaledVector(along,(t-.44)*.81);
      b.vertex(xyz,M,k*.5+.5,t,c,1,w*k,t*length,id,hinge+sway*t*t);
    }
  }
  xyz.copy(base).add(d).addScaledVector(N,-length*.093);
  b.vertex(xyz,M.copy(N).addScaledVector(along,.37),.5,1,c,1,0,length,id,hinge+sway);
  b.face(i,i+1,i+2);b.face(i+1,i+3,i+2);
  b.face(i+2,i+3,i+4);b.face(i+3,i+5,i+4);
}

function floorMesh(b,r,shade){
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
    const u=i/n*2-1,v=j/n*2-1;
    const x=axis[i],z=axis[j],y=heights[j*stride+i];
    N.set(floorAt(x-.05,z)-floorAt(x+.05,z),.1,floorAt(x,z-.05)-floorAt(x,z+.05)).normalize();
    const u0=Math.abs(x+1.23+1.13*Math.sin(.51*z+.3));
    const a=Math.max(0,Math.min(1,(u0-.47)*1.62+r()*.49));
    const c=[.147-.109*a,.074+.007*a,.032-.02*a];
    const k=b.vertex(P.set(x,y,z),N,u,v,c,3,x,z,0,0);
    if(i<n&&j<n)b.cell(k,n+1);
  }
  for(let i=0;i<536;i++){
    const a=r()*tau,d=r()**.59*10;
    const x=Math.sin(a)*d,z=Math.cos(a)*d-2.6;
    const s=.017+r()**4*.164;
    const p=vec(x,floorAt(x,z)-s*.186,z);
    shade(x,z,s*1.86,s*1.47,0,.93);
    sphere(b,p,vec(s,s*(.42+.4*r()),s*.73),[.105,.112,.085],4,r(),d<5?12:6,.147);
  }
  for(let i=0;i<590;i++){
    const z=1.1-r()*8.6;
    const x=-1.23-1.13*Math.sin(.51*z+.3)+(r()-.5)*2.34;
    const s=.008+.041*r()**2.8,h=s*(.23+.46*r()),hue=r();
    const p=vec(x,floorAt(x,z)-h*.23,z);
    const c=[.053+.114*hue,.052+.08*hue,.047+.044*hue];
    shade(x,z,1.42*s,1.31*s,0,.69);
    sphere(b,p,vec(s,h,s*(.47+.41*r())),c,4,r(),6,.229);
  }
}

function fern(b,base,h,r,detail){
  const fronds=detail?13:7,steps=detail?13:8,id=r()*tau;
  for(let i=0;i<fronds;i++){
    const a=id+2.397*i,reach=.47+.61*i/fronds;
    const d=vec(Math.cos(a),0,Math.sin(a));
    const e=vec(-d.z,0,d.x);
    const low=.68+.71*r();
    const c=[.046*low,.146*low,.013*low],len=h*(.68+.54*r());
    const spine=[];
    for(let j=0;j<=steps;j++){
      const t=j/steps;
      const p=base.clone().addScaledVector(d,reach*(.16*t+.69*t**1.63)*len);
      p.y+=t*len*(1.46-.97*reach*t);
      spine.push(p);
      if(t>.16){
        const l=len*Math.sin(Math.PI*(t-.12)*1.08)**.72*(1.41-t)*.167;
        for(const s of [-1,1]){
          const v=d.clone().multiplyScalar(l*(.38+.75*t)).addScaledVector(e,s*l);
          v.y=l*(.51-.69*t+.29*r());
          blade(b,p,v,len*(.012+.017*(1.-t)),c,a+(s<0?.65:-.65),.003*t,.04,.006*t);
        }
      }
    }
    branch(b,spine,spine.map((_,j)=>h*(.0038-.0034*j/steps)),[.165,.228,.043],id,detail?4:3,0,.006);
  }
}

function understory(b,r,shade){
  const xz=()=>[17*r()-8.5,5-16*r()];
  for(let i=0;i<164;i++){
    const [x,z]=xz();
    if(Math.abs(x+1.23+1.13*Math.sin(.51*z+.3))<1.17||Math.hypot(x,z)<.68)continue;
    const p=vec(x,floorAt(x,z),z);
    const detail=Math.hypot(x,z)<4;
    const height=.36+.64*r();
    shade(x,z,.63*height,.52*height,i,.61);
    fern(b,p,height,r,detail);
  }
  for(let i=0;i<2990;i++){
    const [x,z]=xz();
    const corridor=Math.abs(x+1.23+1.13*Math.sin(.51*z+.3));
    const litter=i<330;
    if(!litter&&corridor<.69+r()*.25)continue;
    const h=.049+r()**1.7*.26;
    const pos=vec(x,floorAt(x,z)-.003,z);
    const light=.49+r()*.84;
    const c=litter?[.181,.065,.012]:[.052*light,.114*light,.015*light];
    const n=litter?1:6;
    for(let j=0;j<n;j++){
      const a=i+2.4*j;
      const d=vec(Math.cos(a),litter?.077:.29+.69*r(),Math.sin(a)).multiplyScalar(h);
      const first=b.count;
      blade(b,pos,d,h*(litter?.31:.087+.28*r()),c,1.5+a+.21*r(),litter?0:.003);
      if(litter)shade(x+.51*d.x,z+.51*d.z,h*.66,h*.41,a,.84);
      else if(!j)shade(x,z,h*1.14,h*.92,a,.47);
      // A fallen leaf follows the actual triangle underneath, with just
      // the tips and curled edges lifting off the wet earth.
      if(litter)for(let k=first;k<b.count;k++){
        const edge=Math.abs(b.uv[k*2]-.5)*2,t=b.uv[k*2+1];
        const rise=h*(.042*edge*edge+.08*t**6);
        b.p[k*3+1]=floorAt(b.p[k*3],b.p[k*3+2])+.001+rise;
      }
    }
  }
}

function alongStem(points,t){
  const u=t*(points.length-1),k=Math.min(points.length-2,Math.floor(u));
  return points[k].clone().lerp(points[k+1],u-k);
}

function tree(b,p,h,rad,r,near){
  const c=[.116,.086,.061],id=r()*tau;
  const count=near?25:10,base=p.clone(),stem=[],width=[];
  base.y-=.16;
  const slant=vec(r()-.5,0,r()-.5).multiplyScalar(h*.22);
  for(let i=0;i<=count;i++){
    const t=i/count;
    const k=base.clone().addScaledVector(up,h*t).addScaledVector(slant,t);
    k.x+=rad*.36*Math.sin(3*t+id);k.z+=rad*.29*Math.sin(t*7.+id);
    stem.push(k);width.push(rad*(1.07-.96*t+.59*Math.exp(-32*t)));
  }
  branch(b,stem,width,c,id,near?29:8,.127);
  if(near){
    for(let j=0;j<7;j++){
      const a=tau*j/7+id;
      const dir=vec(Math.sin(a),0,Math.cos(a));
      const len=(3.63+r()*3.24)*rad;
      const points=[stem[1]],sizes=[.56*rad];
      for(let k=1;k<=5;k++){
        const s=k/5;
        const tip=base.clone().addScaledVector(dir,len*s);
        tip.z+=Math.sin(a*1.36+k)*rad*.23;
        tip.y=floorAt(tip.x,tip.z)+.48*rad*Math.exp(-7*s)-.03;
        points.push(tip);sizes.push(rad*(.68*(1-s)**1.62+.016));
      }
      branch(b,points,sizes,c,id,7,.074);
    }
  }
  const arms=near?18:9;
  for(let i=0;i<arms;i++){
    const row=Math.min(count-1,Math.ceil(count*((near?.202:.176)+.735*i/arms)));
    const o=stem[row];
    const a=id+2.399*i;
    const outward=vec(Math.sin(a),0,Math.cos(a));
    const length=h*(.17+.12*r())*(1.-.41*i/arms);
    const incline=.18+.49*r();
    const d=outward.clone().multiplyScalar(length);d.y=length*incline;
    const bow=(r()-.47)*.44;
    const u=width[row]*.386;
    const points=[],radii=[],steps=near?9:5;
    const cross=vec(outward.z,0,-outward.x);
    for(let j=0;j<=steps;j++){
      const t=j/steps,arc=t*(1.-t);
      const bend=arc*(.126*Math.sin(a+4.8*t)+.16*Math.sin(id+2.6*t));
      const q=o.clone().addScaledVector(d,t).addScaledVector(cross,length*bend);
      q.y+=length*arc*(bow+.123*Math.cos(4.21*t+a));
      points.push(q);radii.push(u*(.047+(1.-t)**1.17+.28*Math.exp(-t*14)));
    }
    branch(b,points,radii,c,id+i,near?8:5,.072);
    const sprays=near?7:4;
    for(let j=0;j<sprays;j++){
      const a1=a+(r()-.5)*2.71;
      const fork=alongStem(points,.32+.65*r());
      const off=vec(Math.sin(a1),.59+r()*.42,Math.cos(a1)).multiplyScalar(.82+r()*1.23);
      const bud=fork.clone().add(off);
      const mid=fork.clone().lerp(bud,.5).addScaledVector(cross,.094*Math.sin(id*3+j));
      mid.y+=.13*Math.sin(id+2.39*j);
      const twig=[fork,mid,bud];
      branch(b,twig,[u*.27,u*.157,.0035],c,id+j,4);
      const count=near?21:8;
      const tint=.58+r()*.82;
      const leaf=[.067*tint,.156*tint,.017*tint];
      for(let k=0;k<count;k++){
        const origin=alongStem(twig,1-.77*r());
        const a2=2.4*k+a1;
        const f=vec(Math.sin(a2),r()-.34,Math.cos(a2)).multiplyScalar(.173+.283*r());
        blade(b,origin,f,.061+r()*.074,leaf,a2+1.26,.007+r()*.01,.21*r());
      }
    }
  }
  return y=>{
    const t=Math.max(0,Math.min(count-.0001,(y-base.y)*count/h)),j=Math.floor(t);
    return stem[j].clone().lerp(stem[j+1],t-j);
  };
}

// A trailing briar beside the path. The articulated stalks terminate on
// the hips, with a five-pointed dry calyx at the other end of each fruit.
function briar(b,start,k,r){
  const twig=[.139,.058,.018],crust=[.039,.016,.005];
  const base=vec(-1.29,floorAt(-1.29,.69)-.1,.69);
  const mid=base.clone().lerp(start,.47);
  mid.y+=.21;
  const spine=[],sizes=[];
  for(let i=0;i<=12;i++){
    const t=i/12;
    const p=base.clone().lerp(mid,t).lerp(mid.clone().lerp(start,t),t);
    p.y+=.023*Math.sin(t*9.42);
    p.z+=.039*Math.sin(t*12.566);
    spine.push(p);sizes.push(.0085-.0066*t);
  }
  branch(b,spine,sizes,twig,k,9,.069);
  for(let j=2;j<=12;j++){
    const root=spine[j],a=j*2.39+k*1.7;
    const d=vec(.003+.129*Math.cos(a),.045+.109*r(),.144*Math.sin(a));
    const end=root.clone().add(d);
    const bend=root.clone().lerp(end,.58).addScaledVector(up,.025);
    branch(b,[root,bend,end],[.00159,.00104,.00054],twig,k,6);
    for(let i=0;i<5;i++){
      const s=i===4?0:i%2?1:-1;
      const t=i===4?1:i<2?.37:.69;
      const p=t<.58?root.clone().lerp(bend,t/.58):bend.clone().lerp(end,(t-.58)/.42);
      const dir=vec(.77*Math.cos(a)-s*Math.sin(a),.22*r()-.22,.77*Math.sin(a)+s*Math.cos(a))
        .normalize().multiplyScalar(.059+.038*r());
      const hue=.54+.67*r();
      blade(b,p,dir.multiplyScalar(1.13),.022+.014*r(),[.059*hue,.161*hue,.021*hue],
        Math.atan2(-dir.x,dir.z)+.31*r(),.0025,.102);
    }
    const tip=root.clone().add(vec(-.011,-.014,.012*Math.cos(a)));
    branch(b,[root,tip],[.0035,.00009],crust,k,5);
  }
  for(let i=0;i<6;i++){
    const a=2.397*i+.17*k;
    const stalk=i===0?.009:.041+.028*r();
    const p=start.clone().add(vec(stalk*Math.cos(a),-.063-.061*r(),stalk*Math.sin(a)));
    const sway=.0011+.00063*Math.cos(a);
    const stem=[],radius=[];
    for(let j=0;j<=6;j++){
      const t=j/6;
      const q=start.clone().lerp(p,t);
      q.y+=.067*t*(1.-t);
      q.x+=.025*t*(1.-t)*Math.cos(a);
      q.z+=.032*t*(1.-t)*Math.sin(a);
      stem.push(q);radius.push(.00144-.00088*t+.00074*t**7);
    }
    branch(b,stem,radius,twig,k,6,.037,sway);
    const m=.014+.006*r(),h=m*(1.025+.26*r());
    const colour=[.275+.27*r(),.019+.039*r()+(i===3?.057:0),.009+.016*r()];
    sphere(b,p,vec(m,h,m*.986),colour,2,r(),28,.049,sway);
    p.y-=h*.974;
    sphere(b,p,vec(.0039,.0042,.0038),crust,0,r(),7,.18,sway);
    for(let j=0;j<5;j++){
      const phi=j*tau/5;
      const sepal=p.clone().add(vec(Math.sin(phi)*.0042,-.0056,Math.cos(phi)*.0045));
      branch(b,[p,sepal],[.00138,.00019],crust,k,4,.087,0,sway);
    }
  }
}

// Dense lateral growth starts on the timber. Open slivers above the
// trail let the same rays hit the ground and the air between its trees.
function shadeBranch(b,base,to,r,detail){
  const delta=vec().subVectors(to,base);
  const c=[.085,.057,.032];
  const size=delta.length();
  const arc=delta.clone().set(-delta.z,0,delta.x).normalize();
  const points=[],radius=[],parts=detail?9:5;
  for(let i=0;i<=parts;i++){
    const t=i/parts;
    const q=base.clone().addScaledVector(delta,t)
      .addScaledVector(arc,.074*size*Math.sin(t*5.63));
    q.y+=.17*size*Math.sin(t*3.65);
    points.push(q);radius.push(size*(.003+.021*(1.-t)));
  }
  branch(b,points,radius,c,2.1,detail?8:5,.063);
  for(let j=2;j<=parts;j++){
    const a=points[j],s=(j%2?1:-1);
    const off=delta.clone().multiplyScalar(.154+.22*r()).addScaledVector(arc,s*size*(.16+.2*r()));
    off.y+=size*(.03-r()*.192);
    const fork=a.clone().addScaledVector(off,.63);
    fork.y+=size*.057;
    const end=a.clone().add(off);
    branch(b,[a,fork,end],[size*.0086,size*.0052,size*.0014],c,r(),5,.033);
    for(let k=0;k<4;k++){
      const origin=(k===0?a:fork).clone().lerp(k===0?fork:end,r());
      const bearing=2.4*k+j;
      const arm=vec(Math.cos(bearing),r()*.86-.29,Math.sin(bearing)).multiplyScalar(size*(.13+.162*r()));
      const tip=origin.clone().add(arm);
      const colour=.55+.94*r();
      const f=[.064*colour,.146*colour,.017*colour];
      const count=detail?14:9;
      const length=(detail?.119:.176)*(.83+.57*r());
      const normal=vec(-arm.z,0,arm.x).normalize();
      const dw=arm.clone().normalize();
      const offset=.57+r()*.61;
      const hinge=detail?.003:0;
      branch(b,[origin,tip],[size*.0028,size*.00078],c,6.1,detail?4:3,0,hinge);
      for(let m=0;m<count;m++){
        const t=(.23+.72*(m/count))+.054*r();
        const pos=origin.clone().addScaledVector(arm,t);
        const dir=dw.clone().multiplyScalar(.4+.56*t)
         .addScaledVector(normal,(m%2?1:-1)*offset).addScaledVector(up,.77*r()-.29*t)
         .normalize().multiplyScalar(length*(.72+.65*r()));
        const angle=Math.atan2(dir.x,-dir.z)+.68*r()-.34;
        blade(b,pos,dir,length*(.196+.18*r()),f,angle,.003+.005*t,.09,hinge*t);
      }
    }
  }
}

function thicket(b,r,low,anchors){
  const stems=[
    [0,2.45,-.12,2.74,-1.13],
    [0,2.45,-1.29,1.86,-.914],
    [1,2.71,.86,2.33,-1.22],
    [1,3.54,.22,3.27,-3.04],
    [1,2.033,1.19,.67,-.818],
    [4,2.89,-1.15,3.12,-3.98],
    [4,2.89,-2.61,1.94,-4.22],
    [5,1.68,1.83,1.26,-4.601]
  ];
  for(const [tree,y,tx,ty,tz] of stems){
    shadeBranch(b,anchors[tree](y),vec(tx,ty,tz),r,true);
  }
  const margin=dice(8621);
  shadeBranch(b,anchors[4](2.47),vec(-.29,2.74,-4.39),margin,false);
  shadeBranch(b,anchors[5](2.8),vec(.86,2.4,-3.28),margin,false);
  shadeBranch(b,anchors[0](1.64),vec(-1.72,1.82,-2.72),margin,true);
  for(const [x,z,height] of [[.98,-.78,1.06],[.69,-1.52,.62],[-1.28,-1.67,.66]]){
    fern(b,vec(x,floorAt(x,z)-.014,z),height,margin,true);
  }
  for(let j=0;j<(low?36:89);j++){
    const a=j*2.39,d=2.46+r()**.88*13.;
    const x=Math.sin(a)*d,z=Math.cos(a)*d;
    if(Math.abs(x+1.23+1.13*Math.sin(.51*z+.3))<1.14)continue;
    const base=vec(x,floorAt(x,z)-.13,z);
    const count=d<7?3:2;
    const h=(.79+r()**2*2.46)*(d>8?1.27:1.);
    for(let i=0;i<count;i++){
      const end=base.clone().add(vec(Math.sin(a+i*1.67)*1.12,h*(.78+.49*r()),Math.cos(a+i*1.67)*1.12));
      shadeBranch(b,base,end,r,d<5.64);
    }
  }
}

export function woodlandFloor(branches,quality){
  const r=dice(3741397862);
  const b=new Batch(quality==='low'?344000:436000);
  const {texture,shade}=groundLight(quality);
  floorMesh(b,dice(324),shade);
  // Stable independent sequences keep the stand reproducible if the
  // survey detail of the ground changes.
  const trees=[[-2.35,-1.7,12.4,.33],[1.84,-1.4,11.44,.38],[-1.49,1.77,14.2,.35],
    [1.73,2.1,14.2,.33],[-1.81,-4.23,13.3,.27],[2.67,-4.61,12.8,.26],
    [-4.3,-4.2,15.1,.42],[-3.61,-6.11,14.2,.26]];
  for(let j=0;j<92;j++){
    const a=r()*tau,dist=5.28+r()**.67*27;
    const x=dist*Math.cos(a),z=dist*Math.sin(a);
    if(trees.some(t=>(t[0]-x)**2+(t[1]-z)**2<3.36))continue;
    trees.push([x,z,8.1+9.4*r(),.12+.31*r()]);
  }
  const anchors=[];
  for(const [x,z,h,rad] of trees){
    if(quality==='low'&&Math.hypot(x,z)>25)continue;
    const near=Math.hypot(x,z)<5.4;
    const at=tree(b,vec(x,floorAt(x,z),z),h,rad,r,near);
    const foot=at(floorAt(x,z));
    shade(foot.x,foot.z,rad*2.9,rad*2.9,0,.94);
    if(anchors.length<6)anchors.push(at);
  }
  const shrubs=new Batch(quality==='low'?482000:705000);
  understory(shrubs,dice(72934),shade);
  thicket(shrubs,dice(172357),quality==='low',anchors);
  branches.anchor=anchors[0](1.14);
  const fruit=dice(2387679);
  briar(branches,vec(-.265,1.12,.159),2,fruit);
  briar(branches,vec(-.072,.917,.19),9,fruit);
  const canopy=dice(7382);
  for(const [x,z,height,rad] of [[-3.63,-9.41,12.1,.37],[.12,-11.3,14,.32],
    [2.78,-12.1,13.3,.28],[-.6,-7.42,9.33,.21],[1.75,-10.07,8.75,.31],[-5.7,-8.4,11.3,.25]]){
    tree(b,vec(x,floorAt(x,z),z),height,rad,canopy,false);
  }
  return {meshes:[b.geometry(),shrubs.geometry()],groundVisibility:{value:texture}};
}
