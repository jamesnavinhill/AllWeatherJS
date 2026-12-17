import {
  DynamicDrawUsage,InstancedBufferGeometry,InstancedBufferAttribute,SphereGeometry,Mesh
} from 'three';
import {createLeafRunoff} from '../../src/runoff.js';
import {Batch,vec,branch} from '../botany.js';

// The moving surface that receives a drop is exactly the triangle drawn
// by the camera. No separate animation, pick texture or CPU readback.
function addLeaf(batch,blades,start,dir,face,length,width,seed,colour,visibility=1){
  const first=batch.count,cols=12,rows=96,stride=cols+1;
  const along=dir.normalize(),across=vec().crossVectors(along,face).normalize();
  const top=vec().crossVectors(across,along).normalize();
  const p=vec(),q=vec(),n=vec();
  const phase=2.41*seed;
  for(let j=0;j<=rows;j++){
    const t=j/rows;
    const arc=Math.sin(t*Math.PI);
    const line=arc*(.069+.027*Math.sin(phase))-.031*t*t;
    const wave=Math.sin(6.5*t+phase)*arc;
    q.copy(start).addScaledVector(along,t*length).addScaledVector(top,line*length)
      .addScaledVector(across,length*(.029*wave+.024*Math.sin(phase)*t));
    const roll=(t-.23)*(.38*Math.sin(phase)-.17)+.049*wave;
    for(let i=0;i<=cols;i++){
      const s=i*2/cols-1,mag=Math.abs(s);
      // The saw teeth lengthen into the ends of the secondary veins.
      const period=(j+(s<0?1:0))%6;
      const tooth=(period===4?.062:period===3?.035:period===5?-.024:0)*
        (.76+.25*Math.sin(phase+Math.floor(j/6)*2.051+Math.sign(s)));
      const size=.009+Math.pow(Math.max(0,arc),.704)*(1.12-.29*t);
      const shell=size*(1+.047*Math.sin(phase+12.*t+s)+
        (.021*Math.sin(47*t+phase+3*s)+.018*Math.cos(63*t-2*s)+tooth)*mag**6);
      const x=width*s*shell;
      const ridge=width*mag*shell;
      const fluting=(.029*Math.sin(32.*Math.PI*t-5.77*mag)+.05*wave)*mag;
      const fold=.294+.13*Math.sin(7.7*t+phase)+fluting-.085*mag;
      p.copy(q).addScaledVector(across,x).addScaledVector(top,roll*x-ridge*fold);
      n.copy(top).addScaledVector(across,Math.sign(s)*(fold-.042*mag)-roll)
        .addScaledVector(along,-.249*Math.cos(Math.PI*t)+.06*t).normalize();
      const k=batch.vertex(p,n,.5+.5*s,t,colour,1,x,length*t,seed);
      if(i<cols&&j<rows)batch.cell(k,stride);
    }
  }
  const last=batch.count;
  // Precompute per-vertex deflection gains. Only the two dominant wind
  // modes are sampled per blade, rather than evaluating waves per contact.
  const gain=new Float32Array(last-first),twist=gain.slice();
  for(let k=0;k<gain.length;k++){
    const t=Math.floor(k/stride)/rows;
    gain[k]=length*t*(.24+.76*t);
    twist[k]=width*2*(k%stride/cols-.5)*t*(1.-t);
  }
  let positions;
  blades.push({
    visibility,colour,
    bend(g,state){
      const base=g.rest,restNormals=g.restNormals;
      positions=g.attributes.position.array;
      const normals=g.attributes.normal.array;
      const time=state.time;
      const air=.013+.032*state.wind;
      const w=1.86*time+phase*.168;
      const rising=air*(Math.sin(w)+.23*Math.sin(w*2.7+phase))-.045*state.leafWater;
      const curling=air*(2.62*Math.sin(3.41*time+phase)+1.2*Math.sin(w));
      const drift=air*.72*Math.sin(w*1.41+.34*phase);
      for(let k=first,i=0;k<last;k++,i++){
        const d=gain[i]*rising+twist[i]*curling,e=gain[i]*drift;
        const t=gain[i]/length,r=k*3;
        positions[r]=base[r]+d*top.x+e*across.x;
        positions[r+1]=base[r+1]+d*top.y+e*across.y;
        positions[r+2]=base[r+2]+d*top.z+e*across.z;
        normals[r]=restNormals[r]-t*(1.68*along.x*rising+across.x*curling);
        normals[r+1]=restNormals[r+1]-t*(1.68*along.y*rising+across.y*curling);
        normals[r+2]=restNormals[r+2]-t*(1.68*along.z*rising+across.z*curling);
      }
    },
    surface(u,v,out){
      const a=Math.max(0,Math.min(1,u))*cols,b=Math.max(0,Math.min(1,v))*rows;
      const x=Math.min(cols-1,Math.floor(a)),y=Math.min(rows-1,Math.floor(b));
      const i=3*(first+y*stride+x);
      let du=a-x,dv=b-y,step=3,o=i;
      if(du+dv>1){
        du=1-du;dv=1-dv;o+=3*(stride+1);step=-3;
      }
      const c=o+step,d=o+stride*step,p=positions;
      out.x=(1-du-dv)*p[o]+du*p[c]+dv*p[d];
      out.y=(1-du-dv)*p[o+1]+du*p[c+1]+dv*p[d+1];
      out.z=(1-du-dv)*p[o+2]+du*p[c+2]+dv*p[d+2];
    }
  });
}

function makeShells(capacity,material){
  const sphere=new SphereGeometry(1,24,16);
  const g=new InstancedBufferGeometry();
  for(const key of ['position','normal','uv'])g.setAttribute(key,sphere.attributes[key]);
  g.setIndex(sphere.index);
  for(const field of ['centre','axis','dye','bio']){
    const attribute=new InstancedBufferAttribute(new Float32Array(capacity*4),4);
    attribute.setUsage(DynamicDrawUsage);
    g.setAttribute(field,attribute);
  }
  sphere.dispose();
  const mesh=new Mesh(g,material);
  mesh.name='Rain · lenses and free drops';
  mesh.frustumCulled=false;
  g.instanceCount=0;
  return mesh;
}

export function createSprig(group,wood,leafMaterial,rainMaterial,groundAt,quality){
  const leaves=[],batch=new Batch();
  const twig=[wood.anchor,vec(-1.25,1.62,-.912),
    vec(-.94,1.66,-.71),vec(-.53,1.595,-.564),
    vec(-.32,1.524,-.551),vec(-.207,1.476,-.511),vec(-.113,1.424,-.475)];
  const bark=[.139,.067,.028];
  branch(wood,twig,[.071,.034,.012,.008,.006,.0038,.0023],bark,1.94,9,.036);
  const shades=[[.054,.151,.014],[.052,.152,.025],[.112,.229,.025],
    [.075,.183,.017],[.081,.21,.019],[.099,.185,.021],[.055,.128,.024]];
  // A lower lateral catches runoff from the main blade. Both surfaces
  // are part of the same swept collision patch, including during gusts.
  twig.push(vec(-.151,1.321,-.416));
  branch(wood,[twig[4],vec(-.23,1.411,-.463),twig[7]],[.0038,.0027,.00164],bark,2.4,8,.04);
  function blade(j,p,d,f,l,w,k){
    const base=vec(...p);
    branch(wood,[twig[j+2],base],[.00159,.00104],bark,k+.51,7);
    addLeaf(batch,leaves,base,vec(...d),vec(...f),l,w,k,shades[k%shades.length]);
  }
  blade(4,[-.101,1.415,-.47],[.96,-.24,.039],[.024,.94,.76],.209,.041,1);
  blade(4,[-.103,1.431,-.486],[.54,.21,-.61],[-.3,1,.53],.184,.037,2);
  blade(4,[-.113,1.411,-.472],[.038,-.81,-.21],[.6,.38,.94],.186,.038,3);
  blade(3,[-.185,1.472,-.506],[.83,.24,.3],[.08,.67,.95],.183,.041,4);
  blade(3,[-.212,1.46,-.501],[-.19,-.49,.62],[.16,.83,.44],.177,.038,5);
  blade(3,[-.204,1.464,-.524],[.36,-.61,-.95],[.81,.59,-.3],.204,.039,6);
  blade(2,[-.307,1.512,-.54],[.66,-.68,.37],[.15,.85,.67],.185,.043,7);
  blade(2,[-.318,1.511,-.563],[-.26,-.32,-.82],[.04,1.,-.12],.214,.043,8);
  blade(5,[-.128,1.306,-.414],[.97,.055,-.24],[.14,.91,.58],.233,.039,6);
  const g=batch.geometry();
  g.rest=g.attributes.position.array.slice();
  g.restNormals=g.attributes.normal.array.slice();
  g.attributes.position.setUsage(DynamicDrawUsage);g.attributes.normal.setUsage(DynamicDrawUsage);
  const leaf=new Mesh(g,leafMaterial);
  leaf.name='Chestnut · wind and wet cuticle';
  group.add(leaf);
  const capacity=quality==='low'?116:256;
  const sim=createLeafRunoff({leaves,capacity,seed:37,groundAt});
  const shells=makeShells(capacity,rainMaterial);
  group.add(shells);
  const {centre,axis,dye,bio}=shells.geometry.attributes;
  const free=[.12,.205,.135];
  const contact=vec();
  let fresh=true;
  function reset(){sim.reset();fresh=true}
  function update(s,dt){
    if(!fresh&&dt===0)return;
    for(const blade of leaves)blade.bend(g,s);
    g.attributes.position.needsUpdate=g.attributes.normal.needsUpdate=true;
    if(fresh&&s.rain>.01)for(let i=0;i<64;i++)sim.update(s,.1);
    fresh=false;
    sim.update(s,dt);
  }
  // The precipitation receiver can add a bead after the plant moved.
  // Upload it in the same frame as the intercepted streak disappears.
  function sync(){
    for(let i=0;i<sim.count;i++){
      const p=sim.drops[i];
      const c=p.flying?free:leaves[p.leaf].colour;
      const r=p.radius;
      const rim=!p.flying&&(p.u===0||p.u===1||p.v===0||p.v===1);
      let taper=0;
      if(p.flying){
        const speed=Math.hypot(p.vx,p.vy,p.vz)||1;
        // The simulated centre starts above the blade. Blend away its
        // visual offset over the first 32 ms to avoid a snap at release.
        const tail=Math.max(0,1-p.age/.032);
        const stretch=1+Math.min(.9,.06*speed*speed)+.34*tail;
        const offset=.58*r*tail;
        centre.setXYZW(i,p.x-p.nx*offset,p.y-p.ny*offset-1.39*r*tail,p.z-p.nz*offset,r/Math.cbrt(stretch));
        if(tail>.5){axis.setXYZW(i,0,1,0,stretch);taper=.48*tail}
        else axis.setXYZW(i,p.vx/speed,p.vy/speed,p.vz/speed,stretch);
      }else if(rim){
        const stretch=1.27+Math.min(.61,p.age*9.5);
        leaves[p.leaf].surface(p.u,p.v,contact);
        const size=r/Math.cbrt(stretch);
        centre.setXYZW(i,contact.x,contact.y+.14*r-size*stretch,contact.z,size);
        axis.setXYZW(i,0,1,0,stretch);
        taper=1;
      }else{
        centre.setXYZW(i,p.x,p.y,p.z,r*1.14);
        axis.setXYZW(i,p.nx,p.ny,p.nz,.76);
      }
      dye.setXYZW(i,c[0],c[1],c[2],p.flying?1:0);
      bio.setXYZW(i,p.radius,p.age,taper,0);
    }
    for(const attr of [centre,axis,dye,bio]){
      attr.clearUpdateRanges();
      if(sim.count){attr.addUpdateRange(0,sim.count*4);attr.needsUpdate=true}
    }
    shells.geometry.instanceCount=sim.count;
    shells.visible=sim.count>0;
  }
  return {leaves,sim,leaf,shells,reset,update,sync};
}
