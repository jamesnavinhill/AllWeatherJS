import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RedFormat} from 'three';

// The objects in contact with the trail are static. Integrate their
// footprints once in metres, so the shade stays put during a camera move.
const width=12,midZ=-2;
export function groundLight(quality){
  const size=quality==='high'?512:256,step=size/width;
  const light=new Uint8Array(size*size).fill(255);
  const texture=new DataTexture(light,size,size,RedFormat);
  texture.name='Litter · ground visibility';
  texture.magFilter=LinearFilter;texture.minFilter=LinearMipmapLinearFilter;
  texture.generateMipmaps=true;texture.needsUpdate=true;
  function shade(x,z,rx,rz,angle,strength){
    const u=size/2+x*step-.5,v=size/2+(z-midZ)*step-.5;
    const s=Math.sin(angle),c=Math.cos(angle);
    const a=rx*step+.32,b=rz*step+.32;
    const r=Math.max(a,b);
    for(let j=Math.max(0,Math.ceil(v-r));j<=Math.min(v+r,size-1);j++){
      for(let i=Math.max(0,Math.ceil(u-r));i<=Math.min(u+r,size-1);i++){
        const dx=i-u,dz=j-v;
        const d=((c*dx+s*dz)/a)**2+((s*dx-c*dz)/b)**2;
        if(d<1)light[j*size+i]*=1-strength*(1-d)**2;
      }
    }
  }
  return {texture,shade};
}

export const floorGLSL=/* glsl */`
uniform sampler2D groundVisibility;
float groundLight(vec3 site,float footprint){
  vec2 p=(site.xz-vec2(0.,${midZ}.))/${width}.;
  float inside=1.-smoothstep(.405,.498,max(abs(p.x),abs(p.y)));
  float lod=max(0.,log2(max(.01,footprint*42.67)));
  return mix(1.,textureLod(groundVisibility,p+vec2(.5),lod).r,inside);
}
`;

// Project the generated leaf triangles into four height bands. The solar
// camera handles individual moving shadows. This lower-frequency zenith
// transmission models diffuse skylight, rain shelter and snow interception.
const span=36,edge=128,scale=edge/span;
export function canopyLight(meshes){
  const density=new Float32Array(edge*edge*4);
  for(const g of meshes){
    const p=g.attributes.position.array,k=g.attributes.dye.array,index=g.index.array;
    for(let i=0;i<index.length;i+=3){
      if(k[index[i]*4+3]!==1)continue;
      const a=index[i]*3,b=index[i+1]*3,c=index[i+2]*3;
      const h=(p[a+1]+p[b+1]+p[c+1])/3;
      if(h<.54)continue;
      const x=Math.floor(edge*.5+scale*(p[a]+p[b]+p[c])/3);
      const z=Math.floor(edge*.5+scale*(p[a+2]+p[b+2]+p[c+2])/3);
      if(x<0||x>=edge||z<0||z>=edge)continue;
      const area=Math.abs((p[b]-p[a])*(p[c+2]-p[a+2])-(p[c]-p[a])*(p[b+2]-p[a+2]));
      const band=h<2.4?0:h<6?1:h<12?2:3;
      density[4*(z*edge+x)+band]+=area*.5*scale*scale;
    }
  }
  const bytes=new Uint8Array(density.length);
  for(let i=0;i<bytes.length;i+=4){
    let mass=0;
    for(let j=3;j>=0;j--){
      mass+=density[i+j];
      bytes[i+j]=Math.round(255*Math.exp(-.86*mass));
    }
  }
  const map=new DataTexture(bytes,edge,edge);
  map.name='Canopy · diffuse transmission';
  map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return map;
}

export const canopyGLSL=/* glsl */`
uniform sampler2D canopy;
float skylight(vec3 p){
  vec2 uv=p.xz/${span}.+vec2(.5);
  vec4 t=textureLod(canopy,uv,1.35);
  float lower=mix(t.r,t.g,smoothstep(.54,2.4,p.y));
  float upper=mix(t.b,t.a,smoothstep(6.,12.,p.y));
  float value=mix(lower,upper,smoothstep(2.4,6.,p.y));
  return mix(value,1.,smoothstep(12.,18.,p.y));
}
`;
