import * as T from 'three';
import {createWeather,createWeatherSky,createPrecipitation,createWeatherSound,presets} from '../src/index.js';
import {initialWeather} from './start.js';
import {createValley} from './valley.js';

const $=id=>document.getElementById(id);
const canvas=$('sky'),status=$('status');
const quiet=matchMedia('(prefers-reduced-motion: reduce)').matches;
const small=matchMedia('(max-width: 760px)').matches;
const search=new URLSearchParams(location.search);
const requestedQuality=search.get('quality');
const options={...initialWeather(search),pitch:.19,
  quality:['low','medium','high'].includes(requestedQuality)?requestedQuality:small?'medium':'high'};
const homeYaw=()=>Math.max(0,1.39-innerWidth/Math.max(1,innerHeight))*.266;
let home=homeYaw();
let quality=options.quality,playing=!quiet&&!search.has('paused'),rate=1,dirty=true;
let audio,context,active=false;
let renderer,sky,precipitation,weather,valley;
const scene=new T.Scene();
const camera=new T.PerspectiveCamera(52,1,.08,40000);
const right=new T.Vector3();
camera.position.set(0,52,0);
camera.rotation.order='YXZ';
camera.rotation.set(options.pitch,home,0,'YXZ');
const pad=n=>String(n).padStart(2,'0');
function indicator(element,value){
  element.setAttribute('aria-pressed',String(value));
}
function message(text){
  status.hidden=false;status.textContent=text;
  setTimeout(()=>{if(status.textContent===text)status.hidden=true},4200);
}
function change(){
  dirty=true;
}
function slider(id,value,text){
  const el=$(id);
  if(+el.value!==value)el.value=value;
  el.style.setProperty('--level',100*value/el.max+'%');
  el.setAttribute('aria-valuetext',text);
  const out=$(id+'-value');
  if(out.value!==text)out.value=text;
}
function clock(){
  const s=weather.state;
  const minute=Math.floor(s.hour*60+.00001)%1440;
  slider('hour',minute,pad(Math.floor(minute/60))+':'+pad(minute%60));
  $('light').classList.toggle('night',s.sun.y<-.02);
}
const fmt=(name,num)=>name==='speed'?num.toFixed(1)+' m/s':Math.round(num)+'%';
const channels=['clouds','speed','rain','fog'];
let frozen=false,thunder=0;
function controls(name){
  const p=presets[name];
  frozen=name==='snow';thunder=p.storm;
  $('phase').textContent=frozen?'Snow':'Rain';
  $('preset').value=name;
  $('sunshine').style.display=p.clouds<.47?'':'none';
  for(const key of channels){
    const value=key==='speed'?p.speed:Math.round((key==='rain'&&frozen?p.snow:p[key])*100);
    slider(key,value,fmt(key,value));
  }
  $('quality').value=quality;
  clock();
}
function createSimulation(){
  weather=createWeather({preset:options.preset,seed:2885,hour:options.hour,north:60,day:236,transition:1.55,
    season:0,timeScale:6,flashes:!quiet,
    onLightning:flash=>{
      if(!active)return;
      right.setFromMatrixColumn(camera.matrixWorld,0);
      audio.lightning(flash,camera.position,right);
    }});
}
function detail(level){
  const old=precipitation;
  quality=level;
  precipitation=createPrecipitation({scene,quality,seed:182,groundAt:valley.groundAt});
  old?.dispose();
  size();
}
function size(){
  const ratio=Math.min(devicePixelRatio,quality==='high'?1.5:quality==='medium'?1.25:1);
  renderer.setPixelRatio(ratio);
  renderer.setSize(innerWidth,innerHeight,false);
  const yaw=homeYaw();
  camera.rotation.y+=yaw-home;
  home=yaw;
  camera.aspect=Math.max(1,innerWidth)/Math.max(1,innerHeight);
  camera.fov=camera.aspect<1?63:52;
  camera.updateProjectionMatrix();
  change();
}
function pause(value){
  playing=!value;
  indicator($('play'),playing);
  $('play').title=(playing?'Pause':'Play')+' (space)';
  $('play').setAttribute('aria-label',playing?'Pause':'Play');
  if(active)audio.mute(!playing);
  change();
}
function speed(value){
  rate=value;
  $('rate').textContent=value+'×';
  $('rate').setAttribute('aria-label','Playback speed '+value+'×');
}
function panel(value){
  $('open').setAttribute('aria-expanded',String(value));
  if(value)$('preset').focus();
}
function reset(){
  createSimulation();
  sky.invalidateHistory();
  detail(options.quality);
  camera.rotation.set(options.pitch,home,0,'YXZ');
  speed(1);controls(options.preset);change();
}
function bind(){
  $('preset').onchange=e=>{
    const name=e.target.value;
    weather.set(name,{immediate:!playing});
    if(!playing)sky.invalidateHistory();
    controls(name);change();
  };
  for(const id of channels)$(id).oninput=e=>{
    const value=+e.target.value;
    slider(id,value,fmt(id,value));
    $('preset').value='custom';
    if(id==='clouds')$('sunshine').style.display=value<47?'':'none';
    const patch={[id==='rain'&&frozen?'snow':id]:value/(id==='speed'?1:100)};
    if(id==='rain'&&!frozen)patch.storm=thunder*value/100;
    weather.set(patch,{immediate:true});
    change();
  };
  $('hour').oninput=e=>{weather.setHour(+e.target.value/60);clock();change()};
  $('quality').onchange=e=>detail(e.target.value);
  $('reset').onclick=reset;
  $('open').onclick=()=>panel(true);
  $('close').onclick=()=>{panel(false);$('open').focus()};
  $('play').onclick=()=>pause(playing);
  $('rate').onclick=()=>speed(rate===1?2:rate===2?4:rate===4?.5:1);
  $('sound').onclick=async()=>{
    $('sound').disabled=true;
    try{
      if(!context)context=new AudioContext();
      await context.resume();
      if(!audio){
        const voice=createWeatherSound(context,{seed:7,volume:.72});
        try{await voice.play(weather.state);audio=voice}
        catch(error){voice.dispose();throw error}
      }
      active=!active;
      audio.mute(!active||!playing);
      indicator($('sound'),active);
      $('sound').title=active?'Mute sound':'Enable sound';
    }catch{message('Sound unavailable. Use HTTPS or localhost and enable audio.')}
    finally{$('sound').disabled=false}
  };
  if(!document.fullscreenEnabled)$('full').hidden=true;
  $('full').onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{message('Fullscreen is unavailable in this browser.')}
  };
  document.addEventListener('fullscreenchange',()=>indicator($('full'),Boolean(document.fullscreenElement)));
  function look(dx,dy){
    camera.rotation.y+=dx;
    camera.rotation.x=T.MathUtils.clamp(camera.rotation.x+dy,-.66,1.43);
    change();
  }
  let drag;
  canvas.addEventListener('pointerdown',e=>{
    panel(false);
    if(!e.isPrimary)return;
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY};
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drag||!canvas.hasPointerCapture(e.pointerId))return;
    const gain=1.48/innerHeight;
    look(gain*(e.clientX-drag.x),gain*(e.clientY-drag.y));
    drag.x=e.clientX;drag.y=e.clientY;
  });
  canvas.addEventListener('lostpointercapture',()=>{drag=undefined});
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&$('open').getAttribute('aria-expanded')==='true'){
      panel(false);$('open').focus();
    }
    if(e.target!==canvas&&e.target!==document.body)return;
    if(e.code==='Space'){e.preventDefault();pause(playing)}
    if(e.key==='ArrowRight')look(-.055,0);
    if(e.key==='ArrowLeft')look(.055,0);
    if(e.key==='ArrowUp')look(0,.044);
    if(e.key==='ArrowDown')look(0,-.044);
    if(e.key==='Home')reset();
  });
  window.addEventListener('resize',size);
  canvas.addEventListener('webglcontextrestored',change);
  document.addEventListener('visibilitychange',()=>{
    if(active)audio.mute(document.hidden||!playing);
    previous=undefined;change();
  });
}
let previous;
function draw(dt){
  const state=weather.update(dt,camera.position);
  sky.update(state,quality);
  valley.update(state,camera);
  precipitation.update(camera,state,dt);
  audio?.update(state);
  renderer.render(scene,camera);
  clock();
  dirty=false;
}
function animate(now){
  const dt=previous===undefined?0:Math.min(.1,(now-previous)*.001);
  previous=now;
  if(!document.hidden&&(dirty||playing))draw(playing?dt*rate:0);
}
async function start(){
  const config={canvas,antialias:true,powerPreference:'high-performance'};
  let valleyMaterial;
  if(search.get('renderer')!=='webgl'&&navigator.gpu){
    // Probe first so a browser exposing WebGPU without a usable adapter
    // can still open a WebGL context on the same canvas.
    const adapter=await navigator.gpu.requestAdapter().catch(()=>null);
    if(adapter){
      const {WebGPURenderer}=await import('three/webgpu');
      renderer=new WebGPURenderer({canvas,antialias:true});
      await renderer.init();
      if(!renderer.backend.isWebGPUBackend)throw new Error('WebGPU initialization failed.');
      ({valleyMaterial}=await import('./valley-gpu.js'));
    }
  }
  if(!renderer){
    const {WebGLRenderer}=await import('./webgl.js');
    renderer=new WebGLRenderer(config);
  }
  canvas.dataset.renderer=renderer.isWebGPURenderer?'webgpu':'webgl';
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=.846;
  createSimulation();
  sky=await createWeatherSky({scene,renderer,camera});
  valley=createValley(scene,sky,valleyMaterial);
  detail(quality);pause(!playing);controls(options.preset);bind();
  draw(0);
  status.hidden=true;
  canvas.dataset.ready='true';
  renderer.setAnimationLoop(animate);
  if(import.meta.env.DEV&&search.has('inspect')){
    window.inspector={renderer,scene,sky,camera,valley,get weather(){return weather},draw,pause,reset,
      get precipitation(){return precipitation},get audio(){return audio}};
  }
}
start().catch(error=>{
  console.error(error);
  status.hidden=false;
  status.textContent='Could not start the weather renderer. '+error.message;
});
