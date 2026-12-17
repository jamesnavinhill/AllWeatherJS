export const maxChannelSegments=1500

// A private stream per discharge makes the same forks recur on every
// return, regardless of animation rate or camera position.
function stream(seed,id){
  let x=seed^Math.imul(id+1,0x9e3779b1)
  return ()=>{
    x=(x+0x6d2b79f5)|0
    let r=Math.imul(x^x>>>15,1|x)
    r^=r+Math.imul(r^r>>>7,61|r)
    return ((r^r>>>14)>>>0)/4294967296
  }
}

function distance(a,b){return Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)}

// Displace midpoints in 3D. A slightly uneven split and the slow decay of
// the offset preserve sharp elbows in small forks as well as the trunk.
function subdivide(points,i,j,amplitude,vertical,floor,random){
  if(j-i<2)return
  const k=(i+j)>>1,a=points[i],b=points[j]
  const u=(k-i)/(j-i)+.19*(random()-.5)
  points[k]={
    x:a.x+(b.x-a.x)*u+(random()-.5)*amplitude,
    y:Math.max(floor,a.y+(b.y-a.y)*u+(random()-.5)*amplitude*vertical),
    z:a.z+(b.z-a.z)*u+(random()-.5)*amplitude
  }
  subdivide(points,i,k,amplitude*.505,vertical,floor,random)
  subdivide(points,k,j,amplitude*.505,vertical,floor,random)
}

/** World-space segments, with normalized leader arrival times at both
 * ends. Ground contact is t=1. Side branches die out in the air. */
export function buildChannel(flash,seed=1,groundY=0){
  if(![flash?.x,flash?.y,flash?.z,groundY].every(Number.isFinite)||!Number.isInteger(seed)){
    throw new TypeError('Expected finite strike and ground coordinates and an integer seed')
  }
  const {x,y,z,id=0,cloudX=x,cloudZ=z}=flash
  if(!Number.isFinite(cloudX)||!Number.isFinite(cloudZ))throw new TypeError('Expected finite cloud coordinates')
  if(groundY>=y)throw new RangeError('The ground must be below the source')
  const height=y-groundY,random=stream(seed,id)
  const output=[],paths=[[],[],[]]
  function path(a,b,n,level,power,t0,t1){
    const points=[a]
    points[n]=b
    const span=distance(a,b)
    subdivide(points,0,n,span*(level?.32:.38),level?.48:.29,groundY,random)
    if(!level){
      // Preserve the straight-line drift between the two electrodes,
      // scaling only the transverse excursions about that line.
      const bend=p=>{
        const u=(p.y-groundY)/height
        return [p.x-x-(cloudX-x)*u,p.z-z-(cloudZ-z)*u]
      }
      let reach=.00001
      for(const p of points)reach=Math.max(reach,Math.hypot(...bend(p)))
      const scale=height*(.123+.066*random())/reach
      for(let i=1;i<n;i++){
        const [dx,dz]=bend(points[i])
        points[i].x+=dx*(scale-1)
        points[i].z+=dz*(scale-1)
      }
    }
    const arc=[0]
    for(let i=1;i<=n;i++)arc.push(arc[i-1]+distance(points[i-1],points[i]))
    const times=arc.map(s=>t0+(t1-t0)*s/arc[n])
    times[n]=t1
    for(let i=0;i<n&&output.length<maxChannelSegments;i++){
      const taper=level?Math.exp(-((i/n)**2)*2.35):1
      output.push({a:points[i],b:points[i+1],level,power:power*taper,t0:times[i],t1:times[i+1]})
    }
    const record={points,times,power,span,heading:Math.atan2(b.z-a.z,b.x-a.x)}
    paths[level]?.push(record)
    return record
  }
  const trunk=path({x:cloudX,y,z:cloudZ},{x,y:groundY,z},168+Math.floor(random()*54),0,1,0,1)
  function fork(parent,u,level,heading,reach,drop,power){
    const j=Math.round(u*(parent.points.length-1)),p=parent.points[j],t=parent.times[j]
    const b={x:p.x+reach*Math.cos(heading),z:p.z+reach*Math.sin(heading),
      y:Math.max(groundY+.04*(p.y-groundY),p.y-drop)}
    const span=distance(p,b)/height
    const end=t+(1-t)*Math.min(.94,span*(.88+.67*random()))
    const segments=Math.min(122,Math.ceil(3+span*(136+49*random())))
    path(p,b,segments,level,power,t,end)
  }

  // A fork can keep advancing along the previous heading when the main
  // leader changes course. Spread the energetic forks over distinct heights.
  const axis=cloudX===x&&cloudZ===z?2*Math.PI*random():trunk.heading
  const side=random()<.5?1:-1
  for(let i=0;i<4;i++){
    const u=.082+.145*i+.103*random()
    const heading=axis+(i%2===0?0:Math.PI)+side*(random()-.5)*1.48
    const reach=height*(i<2?.36+.32*random():.115+.21*random())
    const drop=height*(1-u)*(i===0?.12+.18*random():.29+.48*random())
    fork(trunk,u,1,heading,reach,drop,.77+.23*random())
  }
  for(let i=0;i<9;i++){
    const u=.096+.84*random()
    fork(trunk,u,1,random()*2*Math.PI,height*(.028+.128*random()),
      height*(1-u)*(.064+.186*random()),.36+.44*random())
  }
  for(let level=2;level<=3;level++){
    for(const parent of paths[level-1]){
      const n=Math.floor(parent.span/height*(level===2?5:3.3)+random())
      for(let i=0;i<n&&output.length<maxChannelSegments;i++){
        const heading=parent.heading+(random()<.5?-1:1)*(.46+random()*1.14)
        fork(parent,.1+random()*.64,level,heading,parent.span*(.068+.26*random()),
          parent.span*(.08+.28*random()),parent.power*(.5+.32*random()))
      }
    }
  }
  return output
}
