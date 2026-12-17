import {
  DataTexture,RepeatWrapping,LinearFilter,LinearMipmapLinearFilter
} from 'three';
import {dice} from './botany.js';

// The grain is shared by bark, leaf tissue, lichen and soil. Store both
// broad height and an irregular cell network rather than a tiled colour.
export function makeGrain(){
  const n=256,m=n-1,bytes=new Uint8Array(n*n*4),rand=dice(67931);
  const noise=Float32Array.from({length:n*n},rand);
  const at=(x,y,k=7)=>noise[(x&k)+n*(y&k)];
  const smooth=t=>t*t*(3-2*t);
  function layer(s,x,y){
    x*=s;y*=s;
    const a=Math.floor(x),b=Math.floor(y),u=smooth(x-a),v=smooth(y-b);
    const k=s-1;
    return (at(a,b,k)*(1-u)+at(a+1,b,k)*u)*(1-v)
      +(at(a,b+1,k)*(1-u)+at(a+1,b+1,k)*u)*v;
  }
  function cells(x,y){
    const a=Math.floor(x),b=Math.floor(y);
    let p=4,q=4;
    for(let i=a-1;i<=a+1;i++)for(let j=b-1;j<=b+1;j++){
      const dx=i+.07+.86*at(i,j,31)-x,dy=j+.07+.86*at(j+73,i+5,31)-y;
      const d=dx*dx+dy*dy;
      if(d<p){q=p;p=d}else if(d<q)q=d;
    }
    return Math.sqrt(q)-Math.sqrt(p);
  }
  const height=new Float32Array(n*n);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=i/n,y=j/n,k=j*n+i;
    let h=0;
    for(let q=4;q<=128;q*=2)h+=layer(q,x,y)*Math.pow(4/q,.71);
    height[k]=(h*.42+.026*noise[k]);
    bytes[4*k]=Math.min(255,Math.floor(255*height[k]));
    const cell=cells(x*32+.51*layer(16,x,y),y*32+.76*layer(8,x,y));
    bytes[4*k+1]=Math.round(255*Math.exp(-10*cell));
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=4*(y*n+x);
    const dx=height[y*n+((x+1)&m)]-height[y*n+((x-1)&m)];
    const dy=height[((y+1)&m)*n+x]-height[((y-1)&m)*n+x];
    bytes[i+2]=Math.max(0,Math.min(255,128+820*dx));
    bytes[i+3]=Math.max(0,Math.min(255,128+820*dy));
  }
  const texture=new DataTexture(bytes,n,n);
  texture.wrapS=texture.wrapT=RepeatWrapping;
  texture.generateMipmaps=true;
  texture.magFilter=LinearFilter;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.needsUpdate=true;
  return texture;
}
