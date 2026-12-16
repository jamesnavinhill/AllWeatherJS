import {DataTexture,LinearFilter,LinearMipmapLinearFilter} from 'three';

// Build four little conifers in 3D and rasterise the branchlets once. A
// depth test keeps their light-facing needles. The atlas stores occlusion,
// a signed normal and coverage, so light and accumulated snow remain live.
export function needles(){
  const span=224,height=512,width=span*4;
  const bytes=new Uint8Array(width*height*4),zbuf=new Float32Array(span*height);
  let seed=873109;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
  for(let tree=0;tree<4;tree++){
    zbuf.fill(-1e3);
    const bend=(rand()-.5)*23;
    const axis=t=>span*.5+bend*t*t+Math.sin(7*t+tree)*2.1;
    function dot(x,y,z,r,light,n,u){
      const x0=Math.max(0,Math.floor(x-r)),x1=Math.min(span-1,Math.ceil(x+r));
      const y0=Math.max(0,Math.floor(y-r)),y1=Math.min(height-1,Math.ceil(y+r));
      for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
        const d=(i-x)*(i-x)+(j-y)*(j-y);
        const addr=j*span+i;
        if(d>r*r||z<zbuf[addr])continue;
        zbuf[addr]=z;
        const id=(j*width+tree*span+i)*4;
        bytes[id]=Math.min(255,255*light);
        bytes[id+1]=Math.min(255,Math.max(0,127.5+126*n));
        bytes[id+2]=Math.min(255,Math.max(0,127.5+126*u));
        bytes[id+3]=255;
      }
    }
    for(let i=0;i<height-5;i++){
      const t=i/height;
      dot(axis(t),i,0,3.8-3.1*t,.14,.02,.08);
    }
    const lowest=.107+.105*rand();
    let rotation=1.1;
    for(let y=height*lowest;y<height-6;y+=6.4+rand()*8){
      const t=y/height;
      const length=(.048+.911*Math.pow(1-t,.77))*(.77+.22*rand())*span*.48;
      const count=3+Math.floor(rand()*5);
      for(let k=0;k<count;k++){
        rotation+=2.4+rand()*.63;
        const amplitude=length*(.81+.22*rand());
        const dx=Math.cos(rotation),dz=Math.sin(rotation);
        const sag=.23+.38*rand()-.48*t;
        const lift=.12+.34*rand();
        const level=y+6*(rand()-.5);
        for(let i=0;i<=amplitude;i+=.92){
          const h=i/amplitude;
          const cx=axis(t)+i*dx,cz=dz*i,cy=level-i*(sag-h*lift);
          const light=.23+.39*h+.16*t+.14*dz;
          dot(cx,cy,cz,1.3,light,dx,.19);
          const sign=rand()>.5?1:-1;
          const tx=.34*dx+.62*dz*sign,tz=.34*dz-.62*dx*sign;
          const l=2+(.18-.116*h)*amplitude*(.55+.58*rand());
          const drop=.82*rand()-.53+.27*t;
          const tuft=.74+rand()*.45;
          for(let j=0;j<=l;j+=.91){
            const u=j/l;
            dot(cx+j*tx,cy+j*(drop+.39*u)+rand()*2.2,cz+j*tz,1.71-.78*u,
              (.75+.4*rand())*tuft*(light+.18*u),dx*.7+tx*.33,drop+.54*u);
          }
        }
      }
    }
  }
  const texture=new DataTexture(bytes,width,height);
  texture.minFilter=LinearMipmapLinearFilter;texture.magFilter=LinearFilter;
  texture.generateMipmaps=true;texture.needsUpdate=true;
  return texture;
}
