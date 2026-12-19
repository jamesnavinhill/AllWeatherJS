// Two scripted strikes over a procedural court of stone blocks. Every
// picture is a function of its time alone, so the slider can jump anywhere.
// Contains bright flashes. Playback starts only on request.
import * as T from 'three'
import {createWeather,createWeatherSky,createSquall,createDirectedStrikes} from '../src/index.js'

const query=new URLSearchParams(location.search)
const width=Number(query.get('width')??1280),height=Number(query.get('height')??720)
const fps=30,frames=90

const renderer=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true,powerPreference:query.has('film')?'high-performance':'default'})
renderer.setPixelRatio(1)
renderer.setSize(width,height)
renderer.toneMapping=T.ACESFilmicToneMapping
renderer.toneMappingExposure=1
renderer.shadowMap.enabled=true
document.body.prepend(renderer.domElement)

const scene=new T.Scene()
const camera=new T.PerspectiveCamera(58,width/height,.1,9000)

// Neutral stand-ins made in code.
let dice=11
const random=()=>(dice=dice*16807%2147483647)/2147483647
const groundAt=(x,z)=>{
  const away=T.MathUtils.smoothstep(Math.hypot(x,z),45,420)
  return away*(9*Math.sin(x*.011+1.3)*Math.cos(z*.009)+5*Math.sin(x*.023-z*.017)+11*away)
}
const land=new T.PlaneGeometry(2400,2400,240,240).rotateX(-Math.PI/2)
for(let i=0,p=land.attributes.position;i<p.count;i++)p.setY(i,groundAt(p.getX(i),p.getZ(i)))
land.computeVertexNormals()
function grainMap(){
  const n=256,data=new Uint8Array(4*n*n)
  for(let i=0;i<n*n;i++){
    const x=(i%n)/n*2*Math.PI,y=Math.floor(i/n)/n*2*Math.PI
    const pool=Math.sin(x*2+1.3*Math.sin(y*3))+Math.sin(y*2+1.7*Math.sin(x))+.5*Math.sin(5*x-3*y)
    const v=Math.round(255*Math.min(1,Math.max(.12,.56+.2*pool+.12*(random()-.5))))
    data.set([v,v,v,255],4*i)
  }
  const map=new T.DataTexture(data,n,n)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter
  map.generateMipmaps=true;map.anisotropy=8;map.repeat.set(130,130);map.needsUpdate=true
  return map
}
const wet=grainMap()
const ground=new T.Mesh(land,new T.MeshStandardMaterial({color:0x4b4d4c,roughness:.95,roughnessMap:wet,bumpMap:wet,bumpScale:.6}))
ground.receiveShadow=true
const stone=new T.MeshStandardMaterial({color:0x77746d,roughness:.72})
const blocks=new T.InstancedMesh(new T.BoxGeometry(1,1,1),stone,64)
const matrix=new T.Matrix4(),turn=new T.Quaternion(),Y=new T.Vector3(0,1,0)
for(let i=0;i<64;i++){
  const row=i<14,side=i%2?1:-1
  const x=row?side*8.5:side*(16+random()*95),z=row?4-Math.floor(i/2)*8:-8-random()*190
  const h=row?6.4:2+random()**2*15,w=row?1.5:3+random()*7,d=row?1.5:3+random()*7
  turn.setFromAxisAngle(Y,row?0:random()*.5)
  blocks.setMatrixAt(i,matrix.compose(new T.Vector3(x,groundAt(x,z)+h/2-.3,z),turn,new T.Vector3(w,h,d)))
}
const ball=new T.Mesh(new T.SphereGeometry(1.5,64,32),new T.MeshStandardMaterial({color:0x8b8d90,roughness:.22,metalness:.1}))
ball.position.set(-2.6,1.5,-13)
for(const mesh of [blocks,ball])mesh.castShadow=mesh.receiveShadow=true
scene.add(ground,blocks,ball)

// A steady storm. Build each state from one fixed record plus its time.
const base={...createWeather({preset:'storm',hour:19.3,day:225,seed:12,direction:70,transition:0,flashes:false}).update(0)}
const flow={...base.flow}
function weatherAt(seconds){
  const travel=seconds*base.speed*1.531,bearing=70*Math.PI/180
  return {...base,time:seconds,airTravel:base.airTravel+seconds*base.speed*.306,
    flow:{x:flow.x-Math.sin(bearing)*travel,y:flow.y,z:flow.z+Math.cos(bearing)*travel}}
}

const strikes=createDirectedStrikes({scene,groundAt,lightPoints:3,strikes:[
  {time:.5,seed:5,ground:true,start:{x:-75,y:345,z:-470},end:{x:5,y:0,z:-92},
    // Two strong limbs in the lower part of the picture.
    branches:[{height:[18,62],bearing:80,spread:46},{height:[30,92],bearing:265,spread:50,strength:.7}]},
  // Passes three metres beside the camera and lands behind it.
  {time:57/30,seed:21,strength:.95,width:.1,sway:.016,forks:6,ground:true,
    start:{x:-62,y:335,z:-150},via:[{x:-21,y:35,z:-27},{x:3.3,y:2.9,z:2.4}],end:{x:9,y:0,z:12}}
]})

// The host owns its lights. One caster per strike and a low fill at contact.
const fill=new T.HemisphereLight(0x8fa3bd,0x2b2a28,.55)
scene.add(fill)
const rigs=strikes.events.map((event,i)=>{
  const key=new T.PointLight(0xffffff,0,0,2),contact=new T.PointLight(0xffffff,0,160,2)
  const reach=i?9:110
  key.castShadow=true
  key.shadow.mapSize.set(1024,1024)
  key.shadow.camera.near=.5;key.shadow.camera.far=900
  key.shadow.bias=-.002;key.shadow.normalBias=.06
  const subject=strikes.closest(i,{x:0,y:3,z:-10})
  // Stand back along the channel so a line light never becomes a hot spot.
  key.position.copy(i?subject:strikes.lights[i].points[2])
  if(event.ground)contact.position.copy(event.end).y+=2.2
  scene.add(key,contact)
  return {key,contact,power:reach*reach*5}
})
scene.fog=new T.FogExp2(0,.0021)

const sky=await createWeatherSky({scene,camera,renderer,quality:query.get('quality')??'high'})
const squall=await createSquall(renderer)
squall.attach(scene)
const lit={}

// Draw into a linear half-float target at twice the size and average down.
// Multisampled canvases do not blend thousands of thin streaks bit-exactly.
const scale=Math.min(2,Math.max(1,Number(query.get('scale')??2)))
const film=new T.WebGLRenderTarget(Math.round(width*scale),Math.round(height*scale),{type:T.HalfFloatType})
const screen=new T.Scene(),flat=new T.OrthographicCamera(-1,1,1,-1,0,1)
screen.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:film.texture,depthTest:false,depthWrite:false})))

export function render(seconds){
  const u=seconds/3
  camera.position.set(.9-1.1*u,1.75+.25*u,11-3.4*u)
  camera.lookAt(-1.2*u,11,-30)
  camera.updateMatrixWorld()

  strikes.setTime(seconds)
  const state=strikes.applyTo(weatherAt(seconds),lit)
  for(const [i,{key,contact,power}] of rigs.entries()){
    const light=strikes.lights[i]
    key.color.copy(light.color);key.intensity=light.intensity*power
    contact.color.copy(light.color);contact.intensity=(light.contact?.intensity??0)*2600
  }
  const h=state.horizon,flash=state.charge
  scene.fog.color.setRGB(h.r+.05*flash,h.g+.065*flash,h.b+.11*flash)
  fill.intensity=.5+.5*flash

  // Independent pictures must not reuse the previous cloud image.
  sky.invalidateHistory()
  sky.update(state)
  // A new record resets the drift, so the elapsed time gives its position.
  squall.advect({...state},seconds)
  squall.update(camera,state,null,'high')
  strikes.update(camera,{height})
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

globalThis.directedStrikes={render,show,frames,fps,renderer,scene,camera,strikes}
