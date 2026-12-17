import {
  BufferGeometry,Float32BufferAttribute,InstancedBufferGeometry,InstancedBufferAttribute,
  DataTexture,LinearFilter,RGFormat
} from 'three';

export const lake=-106;
const sin=Math.sin,cos=Math.cos,pi=Math.PI;
const ease=(a,b,x)=>{
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
};
const lerp=(a,b,t)=>a+(b-a)*t;
function hash(x,y){
  let h=Math.imul(x,11927)^Math.imul(y,35771);
  h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);
  return ((h^(h>>>16))>>>0)/4294967296;
}
function n(x,z,size){
  x=x/size+17.1;z=z/size+33.7;
  const i=Math.floor(x),j=Math.floor(z);
  const a=ease(0,1,x-i),b=ease(0,1,z-j);
  return lerp(lerp(hash(i,j),hash(i+1,j),a),lerp(hash(i,j+1),hash(i+1,j+1),a),b)-.5;
}
export function ridge(x,z){
  const d=Math.hypot(x,z);
  if(d===0)return 47;
  const along=-z;
  const bend=along*(.306+.076*cos(along*.0049));
  const cross=Math.abs(x+bend+36*sin(.011*along));
  const rough=n(x,z,108)*23+n(x,z,51)*9+n(x,z,21)*3+n(x,z,7)*1.6;
  const flank=ease(.03,.94,cross/(d+12));
  const shoulder=ease(.19,.62,cross/(d+12));
  const slope=.426-.245*flank-.039*shoulder;
  let y=46-d*slope+rough*(.41+ease(20,390,d))-.014*x;
  const downstream=-142+82*ease(930,1540,d);
  const hill=downstream+(.89+.55*n(x,z,460))*Math.min(393,Math.max(0,cross-43))*.74;
  y=lerp(y,hill+rough+63*n(x,z,387),ease(228,795,d));
  const roll=n(x,z,1730)*.112+n(x,z,541)*.04+n(x,z,286)*.024+n(x,z,120)*.009;
  const far=-42+d*(-.005+roll*.63+.021*sin(d*.0041+roll*16))+rough;
  const spurs=ease(730,1650,d)*Math.min(1,cross/(d*.78))*(.21+.53*n(x,z,700));
  y=lerp(y,far+spurs*235,ease(610,1540,d)*(.23+.77*ease(.08,.54,cross/Math.max(1,d))));
  y=lerp(y,far,ease(1390,2250,d));
  const source=218*ease(210,398,d)*(1-ease(400,795,d));
  y+=source*(.336+.24*n(x,z,245)+.275*ease(.08,.41,x/Math.max(1,d))-.012*ease(.36,.73,-x/Math.max(1,d)));
  y+=84*ease(1182,1681,d)*(1-ease(1800,2480,d))*(.53+n(x,z,560));
  // The reservoir sits in a closed basin. Every shore, including
  // those behind the starting view, ends in real ground.
  const outlet=ease(979,1450,Math.hypot(x,z+405));
  y=lerp(y,Math.max(y,lake+34+n(x,z,825)*44),outlet);
  y-=36*ease(87,380,d)*(1-ease(453,898,d))*ease(.05,.42,x/Math.max(1,d));
  if(d<12)y=lerp(47,y,ease(4,12,d));
  return y+Math.min(1,d/1420)*n(x,z,48)*6;
}

// Logarithmic rings keep the near ground dense all around the observer.
// Tree feet query exactly the same function as the mesh generator.
export function relief(){
  const slices=706,rows=215,vertices=[],index=[];
  for(let j=0;j<=rows;j++){
    const r=10*(Math.exp(j*.034)-1)+.01;
    for(let i=0;i<slices;i++){
      const a=i*2*pi/slices;
      const x=r*sin(a),z=r*cos(a);
      vertices.push(x,ridge(x,z),z);
      if(j===0)continue;
      const p=i+j*slices,q=(i+1)%slices+j*slices;
      index.push(p-slices,p,q,q,q-slices,p-slices);
    }
  }
  const geo=new BufferGeometry();
  geo.setAttribute('position',new Float32BufferAttribute(vertices,3));
  geo.setIndex(index);geo.computeVertexNormals();geo.computeBoundingSphere();
  return geo;
}

// Give each stand a rounded cross-section, shared trunk and independent
// turn. The smaller trees use one less plane at long range.
export function firs(far=false){
  const g=new InstancedBufferGeometry();
  const points=[],tex=[],indices=[],roots=[],grain=[];
  const sides=far?2:3;
  for(let j=0;j<sides;j++){
    const a=pi*j/sides,x=.249*cos(a),z=.249*sin(a);
    const base=points.length/3;
    for(const t of [0,1]){
      points.push(-x,t,-z,x,t,z);
      tex.push(.008,t,.992,t);
    }
    indices.push(base,base+1,base+3,base,base+3,base+2);
  }
  const inner=far?176:31,outer=far?1900:176;
  const count=far?93800:5300;
  for(let i=0;i<count;i++){
    const a=hash(i,181)*2*pi;
    const d=lerp(inner,outer,Math.pow(hash(i,102),far?.99:.65));
    const x=d*sin(a),z=d*cos(a),y=ridge(x,z);
    if(y<lake-1.6)continue;
    const height=lerp(6.8,15.2,hash(i,3))*(1+.4*n(x,z,37));
    if(d<62&&y+height-49>-d*.116)continue;
    roots.push(x,y-height*.05,z,height);
    grain.push(hash(84,i),hash(33,i),hash(137,i));
  }
  g.setAttribute('position',new Float32BufferAttribute(points,3));
  g.setAttribute('uv',new Float32BufferAttribute(tex,2));
  g.setAttribute('root',new InstancedBufferAttribute(new Float32Array(roots),4));
  g.setAttribute('grain',new InstancedBufferAttribute(new Float32Array(grain),3));
  g.setIndex(indices);g.instanceCount=roots.length/4;
  return g;
}

// Coverage of the actual stands at the foot of the trees. The same
// non-linear mapping at lookup gives the nearest trees most of the texels.
export function treeCover(...stands){
  const size=1024,bytes=new Uint8Array(2*size*size);
  const project=x=>size*(.5+.67*x/(310+Math.abs(x)))-.5;
  for(const geometry of stands){
    const roots=geometry.attributes.root.array;
    for(let i=0;i<roots.length;i+=4){
      const x=roots[i],z=roots[i+2],h=roots[i+3];
      if(x*x+z*z>720*720)continue;
      const px=project(x),pz=project(z);
      const rx=Math.max(.82,project(x+.29*h)-px),rz=Math.max(.82,project(z+.29*h)-pz);
      for(let j=Math.ceil(pz-rz);j<=pz+rz;j++)for(let k=Math.ceil(px-rx);k<=px+rx;k++){
        const q=((j-pz)/rz)**2+((k-px)/rx)**2;
        if(q>1)continue;
        const idx=2*(j*size+k);
        const density=(1-q)*(1-q);
        bytes[idx]=255-(255-bytes[idx])*(1-.94*density);
        bytes[idx+1]=Math.max(bytes[idx+1],Math.min(255,12.75*h*(1-q)));
      }
    }
  }
  const map=new DataTexture(bytes,size,size,RGFormat);
  map.magFilter=map.minFilter=LinearFilter;map.needsUpdate=true;
  return map;
}
