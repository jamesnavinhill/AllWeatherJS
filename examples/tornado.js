// A tornado forms, touches down and crosses a plain. Procedural stand-ins
// only. Every picture is a function of its time, so the slider can jump.
import * as T from 'three'
import {createWeather,createWeatherSky,createSquall,createDirectedStrikes,createTornado,prepareSky} from '../src/index.js'

const query=new URLSearchParams(location.search)
const width=Number(query.get('width')??1280),height=Number(query.get('height')??720)
const fps=30,frames=360

const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true,powerPreference:query.has('film')?'high-performance':'default'})
renderer.setPixelRatio(1)
renderer.setSize(width,height)
renderer.toneMapping=T.ACESFilmicToneMapping
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap
document.body.prepend(renderer.domElement)
const scene=new T.Scene(),camera=new T.PerspectiveCamera(62,width/height,.2,12000)

let dice=23
const random=()=>(dice=dice*16807%2147483647)/2147483647
const groundAt=(x,z)=>1.6*Math.sin(x*.006+.4)*Math.cos(z*.005)+.5*Math.sin(x*.021-z*.017)

// Fields in broad strips, as vertex colours.
const land=new T.PlaneGeometry(7000,7000,280,280).rotateX(-Math.PI/2)
{
  const p=land.attributes.position,c=new Float32Array(p.count*3)
  const crops=[0x6d6238,0x4f5a2c,0x7d6c43,0x584a33,0x43502a].map(v=>new T.Color(v))
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i)
    p.setY(i,groundAt(x,z))
    crops[Math.abs(Math.floor(x/190)*7+Math.floor(z/260)*3)%crops.length].toArray(c,3*i)
  }
  land.setAttribute('color',new T.BufferAttribute(c,3))
  land.computeVertexNormals()
}
function speckle(){
  const n=256,data=new Uint8Array(4*n*n)
  for(let i=0;i<n*n;i++){
    const v=150+Math.round(105*random()**.7)
    data.set([v,v,v,255],4*i)
  }
  const map=new T.DataTexture(data,n,n)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter
  map.generateMipmaps=true;map.anisotropy=8;map.repeat.set(900,900);map.needsUpdate=true
  return map
}
const soil=speckle()
const ground=new T.Mesh(land,new T.MeshStandardMaterial({vertexColors:true,roughness:1,map:soil,bumpMap:soil,bumpScale:1.5}))
ground.receiveShadow=true
scene.add(ground)

function scatter(geometry,color,list){
  const mesh=new T.InstancedMesh(geometry,new T.MeshStandardMaterial({color,roughness:.9}),list.length)
  list.forEach((m,i)=>mesh.setMatrixAt(i,m))
  mesh.castShadow=mesh.receiveShadow=true
  scene.add(mesh)
}
const upright=new T.Vector3(0,1,0)
const put=(x,y,z,sx,sy,sz,turn=0)=>new T.Matrix4().compose(new T.Vector3(x,groundAt(x,z)+y-.1,z),
  new T.Quaternion().setFromAxisAngle(upright,turn),new T.Vector3(sx,sy,sz))
// A line of posts leads into depth. Boxes and prisms give the scale.
const posts=[],homes=[],roofs=[],crowns=[]
for(let i=0;i<26;i++){
  const z=8-i*42,x=-15-i*1.2
  posts.push(put(x,4.75,z,.34,9.5,.34),put(x,8.7,z,2.6,.18,.18))
}
for(const [x,z,w,d,h,a] of [[52,-150,16,11,6,.3],[84,-172,9,9,10,.1],[-120,-330,20,12,6,-.2],
  [150,-420,15,11,6,.5],[230,-380,11,18,7,.1],[-260,-560,18,12,6,.4]]){
  homes.push(put(x,h/2,z,w,h,d,a))
  roofs.push(put(x,h+h*.25,z,w*.74,h*.5,d*.74,a))
}
for(let i=0;i<420;i++){
  const row=i%3,x=-900+random()*1900,z=row?-620-row*230+18*random():-160-900*random()
  const s=5+6*random()
  if(Math.abs(x+30)<60&&z>-300)continue
  crowns.push(new T.Matrix4().compose(new T.Vector3(x,groundAt(x,z)+s*.42,z),
    new T.Quaternion().setFromEuler(new T.Euler(random()*6,random()*6,0)),new T.Vector3(s*.62,s*.55,s*.62)))
}
const box=new T.BoxGeometry(1,1,1)
scatter(box,0x3a3129,posts)
scatter(box,0x8d8578,homes)
const gable=new T.CylinderGeometry(1,1,1,4,1).rotateY(Math.PI/4).toNonIndexed()
for(let p=gable.attributes.position,i=0;i<p.count;i++)if(p.getY(i)>0)p.setX(i,0)
gable.computeVertexNormals()
scatter(gable,0x5a4a42,roofs)
scatter(new T.IcosahedronGeometry(1,2),0x2c3820,crowns)

// The sun stands low behind the storm's shoulder, under a dark deck.
const base={...createWeather({preset:{clouds:.88,speed:11,rain:.12,fog:.05,snow:0,storm:.8},hour:18.5,day:150,latitude:38,north:56,
  seed:41,direction:70,transition:0,flashes:false}).update(0)}
const flow={...base.flow}
function weatherAt(seconds){
  const travel=seconds*base.speed*1.531,bearing=70*Math.PI/180
  return {...base,time:seconds,airTravel:base.airTravel+seconds*base.speed*.306,
    flow:{x:flow.x-Math.sin(bearing)*travel,y:flow.y,z:flow.z+Math.cos(bearing)*travel}}
}

const fields=await prepareSky()
const tornado=await createTornado({scene,renderer,fields,groundAt,seed:3,lean:{x:-95,z:-40},sway:.55,
  path:[{time:0,x:150,z:-640},{time:6,x:95,z:-560},{time:12,x:20,z:-470}],
  life:[{time:0,wind:26,radius:30},{time:4.5,wind:62,radius:34},{time:12,wind:84,radius:44}]})
const strikes=createDirectedStrikes({scene,groundAt,strikes:[{time:8.5,seed:8,ground:true,
  start:{x:-330,y:335,z:-900},end:{x:-300,y:0,z:-820},branches:[{height:[40,150],bearing:270,spread:90}]}]})

const sun=new T.DirectionalLight(0xffffff,1)
sun.castShadow=true
sun.shadow.mapSize.set(2048,2048)
Object.assign(sun.shadow.camera,{left:-420,right:420,top:120,bottom:-120,near:10,far:3600})
sun.shadow.radius=4;sun.shadow.bias=-.0004;sun.shadow.normalBias=.4
const fill=new T.HemisphereLight(0xffffff,0x4a4234,1),flash=new T.PointLight(0xdfe8ff,0,0,2)
scene.add(sun,sun.target,fill,flash)
scene.fog=new T.FogExp2(0,.00042)

const sky=await createWeatherSky({scene,camera,renderer,fields,quality:query.get('quality')??'high'})
const squall=await createSquall(renderer)
squall.attach(scene)
const scale=Math.min(2,Math.max(1,Number(query.get('scale')??2)))
const film=new T.WebGLRenderTarget(Math.round(width*scale),Math.round(height*scale),{type:T.HalfFloatType})
const screen=new T.Scene(),flat=new T.OrthographicCamera(-1,1,1,-1,0,1)
screen.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:film.texture,depthTest:false,depthWrite:false})))
const lit={},local={},turning={}

export function render(seconds){
  const u=seconds/12
  camera.position.set(6-10*u,3.1+.5*u,30-16*u)
  camera.lookAt(34-38*u,120,-430)
  camera.updateMatrixWorld()
  strikes.setTime(seconds)
  tornado.setTime(seconds)
  const state=tornado.applyTo(strikes.applyTo(weatherAt(seconds),lit),null,turning)
  const h=state.horizon,light=strikes.lights[0]
  sun.target.position.set(0,0,-150)
  sun.position.set(state.sun.x,Math.max(.05,state.sun.y),state.sun.z).multiplyScalar(2400).add(sun.target.position)
  sun.target.updateMatrixWorld()
  sun.color.setRGB(state.tint.r,state.tint.g,state.tint.b);sun.intensity=5*state.sunlight
  fill.color.setRGB(h.r,h.g,h.b);fill.intensity=3+1.2*state.charge
  flash.position.copy(light.position);flash.intensity=light.intensity*5e5
  scene.fog.color.setRGB(h.r,h.g,h.b)
  sky.invalidateHistory()
  sky.update(state)
  squall.advect({...tornado.applyTo(state,camera.position,local)},seconds)
  squall.update(camera,local,null,'high')
  strikes.update(camera,{height})
  tornado.update(camera,state,{height:height*scale,air:scene.fog})
  renderer.setRenderTarget(film)
  renderer.render(scene,camera)
  renderer.setRenderTarget(null)
  renderer.render(screen,flat)
}

const slider=document.querySelector('input'),button=document.querySelector('button'),label=document.querySelector('output')
function show(frame){
  slider.value=frame
  label.textContent=(frame/fps).toFixed(2)+' s'
  render(frame/fps)
}
let playing=false,started=0,shown=-1
function tick(now){
  if(!playing)return
  const frame=Math.floor((now-started)*fps/1000)%frames
  if(frame!==shown)show(shown=frame)
  requestAnimationFrame(tick)
}
button.onclick=()=>{
  playing=!playing
  button.textContent=playing?'Pause':'Play'
  shown=-1
  if(playing)requestAnimationFrame(now=>{started=now-slider.value*1000/fps;tick(now)})
}
slider.oninput=()=>{playing=false;button.textContent='Play';show(+slider.value)}
show(Number(query.get('frame')??0))
globalThis.filmExample={render,show,frames,fps,renderer,scene,camera,tornado}
