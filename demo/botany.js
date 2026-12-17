import {BufferAttribute,BufferGeometry,Vector3} from 'three';

// Shared by the distant overlook and the lazy-loaded clearing.
export const vec=(x=0,y=0,z=0)=>new Vector3(x,y,z);
export const tau=Math.PI*2;
export const up=vec(0,1,0);
export const dice=seed=>()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);

// Each batch shares one attribute layout. Dye is a linear reflectance with
// a surface class in w, bio stores metric coordinates, variation and sway.
export class Batch {
  constructor(capacity=12288){
    this.count=this.indices=0;
    this.resize(capacity);
    this.tri=new Uint32Array(3*capacity);
  }
  // Write into typed arrays from the start. The big stand never requires
  // a second, boxed copy of all its positions and attributes on the heap.
  resize(capacity){
    this.capacity=capacity;
    for(const [key,width] of [['p',3],['n',3],['uv',2],['bio',4],['dye',4]]){
      const array=new Float32Array(capacity*width);
      if(this[key])array.set(this[key]);
      this[key]=array;
    }
  }
  vertex(p,n,u,v,c,kind,h=0,k=0,id=0,sway=0){
    const i=this.count++;
    if(i===this.capacity)this.resize(Math.ceil(i*1.35));
    const a=3*i,b=2*i,d=4*i;
    this.p[a]=p.x;this.p[a+1]=p.y;this.p[a+2]=p.z;
    this.n[a]=n.x;this.n[a+1]=n.y;this.n[a+2]=n.z;
    this.uv[b]=u;this.uv[b+1]=v;
    this.bio[d]=h;this.bio[d+1]=k;this.bio[d+2]=id;this.bio[d+3]=sway;
    this.dye[d]=c[0];this.dye[d+1]=c[1];this.dye[d+2]=c[2];this.dye[d+3]=kind;
    return i;
  }
  face(a,b,c){
    if(this.indices===this.tri.length){
      const next=new Uint32Array(this.indices+3*Math.ceil(this.indices*.14));
      next.set(this.tri);
      this.tri=next;
    }
    const i=this.indices;
    this.tri[i]=a;this.tri[i+1]=b;this.tri[i+2]=c;
    this.indices+=3;
  }
  cell(i,stride){
    this.face(i,i+1,i+stride);this.face(i+stride,i+1,i+stride+1);
  }
  geometry(){
    const g=new BufferGeometry();
    for(const [key,data,width] of [['position',this.p,3],['normal',this.n,3],
      ['uv',this.uv,2],['bio',this.bio,4],['dye',this.dye,4]]){
      const end=this.count*width;
      const used=end<data.length*.85?data.slice(0,end):data.subarray(0,end);
      g.setAttribute(key,new BufferAttribute(used,width));
    }
    const index=this.tri.subarray(0,this.indices);
    g.setIndex(new BufferAttribute(this.count<65535?new Uint16Array(index):index,1));
    g.computeBoundingSphere();
    return g;
  }
}

// Parallel transport around a bough keeps the bark grain continuous.
export function branch(batch,points,widths,c,id=0,sides=8,detail=0,sway=0,hinge=0){
  const axis=vec().subVectors(points[1],points[0]).normalize();
  const x=vec().crossVectors(axis,Math.abs(axis.y)>.92?vec(1,0,0):up).normalize();
  const z=vec(),p=vec(),n=vec();
  const m=points.length-1;
  let length=0;
  for(let j=0;j<=m;j++){
    if(j)length+=points[j].distanceTo(points[j-1]);
    axis.subVectors(points[Math.min(m,j+1)],points[Math.max(0,j-1)]).normalize();
    z.crossVectors(axis,x).normalize();x.crossVectors(z,axis);
    for(let i=0;i<=sides;i++){
      const u=i/sides,a=tau*u;
      const wobble=Math.sin(5*a+id+.5*length)+.56*Math.sin(8*a-id*3+.68*length)+.38*Math.sin(13*a+length*2);
      n.copy(x).multiplyScalar(Math.cos(a)).addScaledVector(z,Math.sin(a));
      p.copy(points[j]).addScaledVector(n,widths[j]*(1.+detail*wobble));
      const key=batch.vertex(p,n,u,j/m,c,0,tau*widths[0]*u,length,id,hinge+sway*j/m);
      if(j<m&&i<sides)batch.cell(key,sides+1);
    }
  }
}

export function sphere(batch,origin,scale,colour,kind,id,steps=10,jag=0,hinge=0){
  const p=vec(),n=vec(),rings=Math.max(4,steps>>1);
  for(let j=0;j<=rings;j++){
    const t=j/rings,angle=t*Math.PI;
    for(let i=0;i<=steps;i++){
      const u=i/steps,a=tau*u;
      n.set(Math.sin(angle)*Math.cos(a),Math.cos(angle),Math.sin(angle)*Math.sin(a));
      const bump=1+jag*(Math.sin(n.x*6+id)*Math.cos(5*n.y+id*3)+.8*Math.sin(4*n.z-id));
      p.copy(n).multiply(scale).multiplyScalar(bump);
      if(kind===2){
        const hip=1-.143*n.y-.026*Math.cos(5*a+id)*Math.sin(angle);
        p.x*=hip;p.z*=hip;
        p.y-=scale.y*.068*n.y**8;
        n.y+=.136*(1-n.y*n.y);
      }
      p.add(origin);
      n.divide(scale).normalize();
      const key=batch.vertex(p,n,u,t,colour,kind,tau*scale.x*u,Math.PI*scale.y*t,id,hinge);
      if(j<rings&&i<steps)batch.cell(key,steps+1);
    }
  }
}
