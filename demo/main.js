import * as T from 'three';
import {createGlass} from './weather-glass.js';
import {createMeter,touchGlass} from './instruments.js';
import {makeMaterials} from './plant.js';
import {gust} from './squall.js';
import {createWeather,createWeatherSky,createPrecipitation,createWeatherSound,presets,
  createSquall,createLightning,createStormFront} from '../src/index.js';
import {moments,initialScene,viewLink} from './start.js';
import {skies} from './skies.js';

const $=id=>document.getElementById(id);
if(import.meta.env.DEV)$('trailer').href=import.meta.env.BASE_URL+'docs/media/AllWeatherJS-Skies.mp4';
let canvas=$('sky');
const status=$('status');
let glass,squall,lightning;
const mixSound={};
const quiet=matchMedia('(prefers-reduced-motion: reduce)').matches;
const small=matchMedia('(max-width: 760px)').matches;
const touch=matchMedia('(pointer: coarse), (hover: none)').matches;
const compact=touch&&Math.min(innerWidth,innerHeight)<760;
const meter=createMeter($('scope'));
const search=new URLSearchParams(location.search);
const original=location.href;
const requestedQuality=search.get('quality');
const options={...initialScene(search),
  quality:['low','medium','high'].includes(requestedQuality)?requestedQuality:small||compact?'medium':'high'};
let weather,theme=options.season,curated=options.curated;
const shot=()=>moments[theme]??skies[theme];
const seasonArt=()=>shot()?.cloudscape?null:theme;
const stationKeys=[...$('moments').children];
const seasonKeys=stationKeys.map(button=>button.cloneNode(true));
let skyBank=false,lastSky='rays',lastSeason='autumn';

// The six button elements also own the refraction geometry and focus.
// Change their content in place when switching banks.
function showBank(){
  const next=!!shot()?.cloudscape;
  if(next)lastSky=theme;
  else if(theme)lastSeason=theme;
  choose('banks',next?'skies':'seasons');
  if(next===skyBank)return;
  skyBank=next;
  const keys=next?$('sky-keys').content.children:seasonKeys;
  stationKeys.forEach((button,index)=>{
    const key=keys[index].cloneNode(true);
    button.dataset.value=key.dataset.value;
    button.title=key.title;
    if(key.hasAttribute('aria-label'))button.setAttribute('aria-label',key.getAttribute('aria-label'));
    else button.removeAttribute('aria-label');
    button.replaceChildren(...key.children);
  });
  $('moments').setAttribute('aria-label',next?'Sky scenes':'Seasonal scenes');
  glass?.refresh();
}
const homeYaw=()=> (shot()?.yaw??0)+Math.max(0,1.39-innerWidth/Math.max(1,innerHeight))*
  (weather?.stormFront ? .174 : shot()?.adjust??.266);
const homePitch=()=>shot()?.pitch??.19;
let home=homeYaw(),tilt=homePitch();
let quality=options.quality,playing=!quiet&&!search.has('paused'),rate=1,dirty=true;
let audio,context,active=false;
let renderer,sky,precipitation,valley,woodland,view;
let revision=0,disposed=false;
const scene=new T.Scene();
const camera=new T.PerspectiveCamera(52,1,.08,40000);
const right=new T.Vector3();
camera.position.set(0,52,0);
camera.rotation.order='YXZ';
camera.rotation.set(homePitch(),home,0,'YXZ');
const pad=n=>String(n).padStart(2,'0');
function indicator(element,value){
  if(element.getAttribute('aria-pressed')!==String(value))element.setAttribute('aria-pressed',String(value));
}
function choose(id,value){
  const element=$(id);
  element.dataset.value=value??'';
  for(const button of element.querySelectorAll('button'))indicator(button,button.dataset.value===value);
}
function connect(id,select){
  const group=$(id);
  group.addEventListener('click',e=>{
    const button=e.target.closest('button');
    if(button&&group.contains(button))select(button.dataset.value);
  });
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
  if(el.getAttribute('aria-valuetext')===text)return;
  (id==='hour'?el.parentNode:el).style.setProperty('--level',100*value/el.max+'%');
  if(id==='hour')$('play').style.setProperty('--day',100*value/1440+'%');
  el.setAttribute('aria-valuetext',text);
  const out=$(id+'-value');
  if(out.value!==text)out.value=text;
}
function clock(){
  const s=weather.state;
  const wind=s.speed.toFixed(1);
  if($('wind-now').textContent!==wind)$('wind-now').textContent=wind;
  const minute=Math.floor(s.hour*60+.00001)%1440;
  slider('hour',minute,pad(Math.floor(minute/60))+':'+pad(minute%60));
  $('light').classList.toggle('night',s.sun.y<-.02);
}
const fmt=(name,num)=>name==='speed'?num.toFixed(1)+' m/s':Math.round(num)+'%';
const channels=['clouds','speed','rain','fog'];
let frozen=false,preset;
const edited=new Set();
function controls(name,patch={}){
  const p={...presets[name],...(curated?shot().weather:null),...patch};
  frozen=name==='snow';preset=name;
  $('phase').textContent=frozen?'Snow':weather.state.cloudscape?.shower?'Shower':'Rain';
  edited.clear();
  for(const key of Object.keys(patch))if(key!=='storm')edited.add(key);
  choose('preset',edited.size||curated?null:name);
  choose('moments',curated&&!edited.size?theme:null);
  for(const key of channels){
    const value=key==='speed'?p.speed:Math.round((key==='rain'&&frozen?p.snow:p[key])*100);
    slider(key,value,fmt(key,value));
  }
  choose('quality',quality);
  clock();
}
function createSimulation(settings=options){
  lightning?.dispose();lightning=undefined;
  const {season,preset,hour,edits={}}=settings;
  theme=season;curated=settings.curated;
  showBank();
  const scene=shot();
  const start=curated||Object.keys(edits).length?
    {...presets[preset],...(curated?scene.weather:null),...edits}:preset;
  const front=settings.front===undefined?null:createStormFront({seed:scene.seed});
  let seeking=!!settings.front;
  weather=createWeather({preset:start,seed:scene?.seed??2885,hour,north:scene?.north??60,stormFront:front,
    day:scene?.day??236,transition:1.55,season:scene?.season??0,timeScale:6,flashes:!quiet,
    cloudscape:curated?scene?.cloudscape:null,
    rainbow:curated?(theme==='after'?1:scene?.rainbow??0):0,
    onLightning:flash=>{
      if(!active||seeking)return;
      // Approximate the first crack at ear height over the terrain contact.
      // More distant segments make up the rolling tail.
      flash.y=Math.min(flash.y,Math.max(camera.position.y,valley?.groundAt(flash.x,flash.z)??0));
      right.setFromMatrixColumn(camera.matrixWorld,0);
      audio.lightning(flash,camera.position,right);
    }});
  if(curated)for(const key of ['leafWater','wetness','snowCover']){
    if(scene[key]!==undefined&&(key==='snowCover'||edits.rain===undefined))weather.state[key]=scene[key];
  }
  if(edits.snow!==undefined)weather.state.snowCover=edits.snow;
  if(seeking)weather.update(settings.front);
  seeking=false;
  controls(preset,edits);
  frontControl();
}

function frontControl(){
  const p=weather.state.passage,button=$('front');
  indicator(button,!!p);
  button.title=p?'Stop the storm front':'Play a 30-second storm front';
  button.setAttribute('aria-label',button.title);
  if(p){
    $('remaining').textContent=Math.ceil(30-p.phase)+' s';
    button.style.setProperty('--progress',p.progress.toFixed(3));
  }
}
function showFront(s){
  if(!s.passage){
    if($('front').getAttribute('aria-pressed')==='true'){
      frontControl();controls(preset);share();
    }
    return;
  }
  const left=Math.ceil(30-s.passage.phase)+' s';
  if($('remaining').textContent!==left)$('remaining').textContent=left;
  $('front').style.setProperty('--progress',s.passage.progress.toFixed(3));
  if(!$('panel').hidden)for(const id of channels){
    const value=id==='speed'?Math.round(s.speed*10)/10:Math.round(s[id]*100);
    slider(id,value,fmt(id,value));
  }
}
function particles(owner,forest,level){
  // The overlook eye is at 52 m and the local ridge never exceeds 47 m.
  // Its snow volume ends at 47.75 m, so flakes need no terrain queries.
  const overhead=frozen&&!forest;
  const settings=forest?owner.precipitation:{seed:182,
    volume:overhead?{radius:10.2,above:5.7,below:4.25}:undefined};
  const next=createPrecipitation({scene,quality:level,groundAt:overhead?undefined:owner.groundAt,
    snowDensity:frozen?6:1,...settings});
  squall.attach(next.group);
  precipitation?.dispose();
  precipitation=next;
}
function selectMoment(season,front){
  const {preset,hour}=moments[season]??skies[season];
  createSimulation({season,preset,hour,curated:true,front});
  woodland?.reset();
  particles(woodland??valley,!!woodland,quality);
  sky.invalidateHistory();
  size(true);
  previous=undefined;
  panel(false);
  change();share();
}

// Commit a shareable moment only on user actions, never on a clock tick.
function share(){
  const url=new URL(viewLink(location.href,view)),params=url.searchParams;
  params.delete('sky');params.delete('season');
  if(theme)params.set(shot().cloudscape?'sky':'season',theme);
  if(curated)params.delete('preset');else params.set('preset',preset);
  const passage=weather.state.passage;
  if(passage){
    // The URL stores the original clock and the position in the front.
    // Reopening a paused strike must not advance the solar clock twice.
    const minute=Math.round((weather.state.hour-passage.phase/600+24)*60)%1440;
    params.set('time',pad(Math.floor(minute/60))+':'+pad(minute%60));
    params.set('front',Math.min(29.999,passage.phase).toFixed(3));
  }else{
    params.delete('front');
    params.set('time',$('hour-value').value);
  }
  if(playing)params.delete('paused');
  else params.set('paused','');
  if(search.has('quality')||quality!==options.quality)params.set('quality',quality);
  else params.delete('quality');
  for(const id of [...channels,'snow'])params.delete(id);
  // A winter morning can have deep old snow and just a few fresh flakes.
  // Only an explicit change of the snow slider should replace that cover.
  for(const id of edited)params.set(id,$(id==='snow'?'rain':id).value);
  history.replaceState(null,'',url);
}
let currentWidth,currentHeight;
function size(place=false){
  glass?.refresh();
  const width=Math.max(1,innerWidth),height=Math.max(1,innerHeight);
  const ratio=Math.min(devicePixelRatio,quality==='high'?1.5:quality==='medium'&&!compact?1.25:1);
  if(currentWidth!==width||currentHeight!==height||renderer.getPixelRatio()!==ratio){
    renderer.setDrawingBufferSize(width,height,ratio);
    currentWidth=width;currentHeight=height;
  }
  const yaw=homeYaw();
  camera.aspect=Math.max(1,innerWidth)/Math.max(1,innerHeight);
  if(woodland){
    if(place)woodland.position(camera,view);
    else woodland.fit(camera,view);
  }else{
    camera.near=.08;
    const plate=shot();
    camera.fov=plate?.fov?plate.fov+(camera.aspect<1?9:0):camera.aspect<1?63:52;
    // Keep the foot of the shower and the ridgeline above the station.
    // Resizing preserves any pitch the user has added by dragging.
    const covered=plate?.cloudscape?Math.max(0,.96-document.querySelector('.deck').getBoundingClientRect().top/height):0;
    const pitch=homePitch()-Math.atan(covered*Math.tan(camera.fov*Math.PI/360));
    if(place){
      camera.position.set(0,plate?.eye??52,0);
      camera.rotation.set(pitch,yaw,0,'YXZ');
    }else{
      camera.rotation.y+=yaw-home;
      camera.rotation.x+=pitch-tilt;
    }
    tilt=pitch;
    camera.updateProjectionMatrix();
    valley?.place(seasonArt(),camera,yaw,quality);
  }
  home=yaw;
  change();
}

// Keep the old view usable during the lazy import. Only the last request
// can take ownership of the camera, particles and render loop.
async function selectView(next,level,restore=false){
  const ticket=++revision,forest=next!=='valley';
  const replace=forest?(!woodland||level!==quality):!valley;
  const place=restore||next!==view,leavingValley=forest&&!!valley;
  let candidate;
  choose('view',next);
  choose('quality',level);
  canvas.setAttribute('aria-busy','true');
  try{
    if(replace){
      if(forest){
        const {createWoodland}=await import('./woodland/index.js');
        if(ticket!==revision)return;
        candidate=await createWoodland(scene,renderer,level);
      }else{
        const [{createValley},native,post,plant]=await Promise.all([import('./valley.js'),
          renderer.isWebGPURenderer?import('./valley-gpu.js'):null,
          renderer.isWebGPURenderer?import('./lens-gpu.js'):null,makeMaterials(renderer)]);
        if(ticket!==revision)return;
        candidate=createValley(scene,sky,native?.valleyMaterial,renderer,post?.gpuMaterial,plant);
      }
    }
    if(ticket!==revision){candidate?.dispose();return}
    if(restore)createSimulation();
    if(replace||restore||level!==quality)particles(candidate??woodland??valley,forest,level);
    if(replace){
      glass?.attach?.(candidate.surface);
      valley?.dispose();
      woodland?.dispose();
      valley=forest?undefined:candidate;
      woodland=forest?candidate:undefined;
      candidate=undefined;
    }
    view=next;quality=level;
    if(restore){
      choose('quality',quality);
      woodland?.reset();
      speed(1);glass?.reset();
      pause(quiet||search.has('paused'));
    }
    // Older Three WebGPU versions retain disposed valley bindings on the
    // sky textures until those targets are released as well.
    sky.invalidateHistory({releaseTargets:leavingValley&&renderer.isWebGPURenderer});
    size(place);
    previous=undefined;
    canvas.dataset.view=view;
    const button=$('view').querySelector('[aria-pressed=true]');
    canvas.setAttribute('aria-label',button.title+'. Drag to look around.');
    if(restore)history.replaceState(null,'',original);
    else if(canvas.dataset.ready)share();
  }catch(error){
    candidate?.dispose();
    if(ticket!==revision)return;
    if(!view)throw error;
    choose('view',view);
    choose('quality',quality);
    console.error(error);
    message('Could not load this view. Try again.');
  }finally{
    if(ticket===revision)canvas.removeAttribute('aria-busy');
  }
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
  $('panel').hidden=!value;
  if(value)($('preset').querySelector('[aria-pressed=true]')??$('preset').querySelector('button')).focus({preventScroll:true});
}
function reset(){
  return selectView(options.view,options.quality,true);
}
function bind(){
  connect('banks',group=>{
    const next=group==='skies';
    if(next!==skyBank)selectMoment(next?lastSky:lastSeason);
  });
  $('front').onclick=()=>{
    if(weather.stormFront){
      weather.setStormFront(null);
      controls(preset);frontControl();sky.invalidateHistory();change();share();
    }else{
      speed(1);pause(false);
      selectMoment(theme==='summer'?'summer':'autumn',0);
    }
  };
  connect('view',name=>{panel(false);selectView(name,$('quality').dataset.value)});
  connect('quality',level=>selectView($('view').dataset.value,level));
  connect('moments',selectMoment);
  connect('preset',name=>{
    const phaseChange=frozen!==(name==='snow');
    curated=false;
    if(weather.state.cloudscape)weather.state.cloudscape=null;
    weather.state.rainbow=0;
    weather.set(name,{immediate:!playing});
    frontControl();
    if(!playing){
      const {rain,snow}=presets[name];
      Object.assign(weather.state,{wetness:rain,leafWater:rain,snowCover:snow});
      sky.invalidateHistory();woodland?.reset();
    }
    controls(name);
    if(phaseChange||!playing)particles(woodland??valley,!!woodland,quality);
    change();share();
  });
  for(const id of channels)$(id).oninput=e=>{
    const value=+e.target.value;
    if(weather.stormFront){
      weather.setStormFront(null);
      controls(preset);frontControl();sky.invalidateHistory();
    }
    slider(id,value,fmt(id,value));
    if(!edited.size){choose('preset',null);choose('moments',null)}
    const key=id==='rain'&&frozen?'snow':id;
    edited.add(key);
    const patch={[key]:value/(id==='speed'?1:100)};
    if(id==='rain'&&!frozen)patch.storm=presets[preset].storm*value/100;
    weather.set(patch,{immediate:true});
    // Scrubbing previews both the air and the settled cover immediately.
    // Unattended weather transitions still accumulate and thaw over time.
    if(patch.snow!==undefined)weather.state.snowCover=patch.snow;
    if(patch.rain!==undefined&&!weather.state.cloudscape?.shower){
      const s=weather.state;
      s.wetness=playing?Math.max(s.wetness,patch.rain):patch.rain;
      s.leafWater=playing?Math.max(s.leafWater,patch.rain):patch.rain;
      if(!playing)woodland?.reset();
    }
    if(!playing&&id==='rain'&&!value&&precipitation.stats.impacts)particles(woodland??valley,!!woodland,quality);
    change();
  };
  for(const id of [...channels,'hour'])$(id).onchange=share;
  $('hour').oninput=e=>{weather.setHour(+e.target.value/60);sky.invalidateHistory();clock();change()};
  $('reset').onclick=reset;
  $('open').onclick=()=>{panel($('panel').hidden);change()};
  $('close').onclick=()=>{panel(false);$('open').focus()};
  $('play').onclick=()=>{pause(playing);share()};
  $('rate').onclick=()=>speed(rate===1?2:rate===2?4:rate===4?.5:1);
  $('sound').onclick=async()=>{
    $('sound').disabled=true;
    try{
      if(!context)context=new AudioContext();
      await context.resume();
      if(!audio){
        const voice=createWeatherSound(context,{seed:7,volume:.72,destination:meter.output(context)});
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
    const gain=1.48/innerHeight*(view==='leaf'?camera.fov/54:1);
    look(gain*(e.clientX-drag.x),gain*(e.clientY-drag.y));
    drag.x=e.clientX;drag.y=e.clientY;
  });
  canvas.addEventListener('lostpointercapture',()=>{drag=undefined});
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&$('open').getAttribute('aria-expanded')==='true'){
      panel(false);$('open').focus();
    }
    if(e.target!==canvas&&e.target!==document.body)return;
    if(e.code==='Space'){e.preventDefault();pause(playing);share()}
    if(e.key==='ArrowRight')look(-.055,0);
    if(e.key==='ArrowLeft')look(.055,0);
    if(e.key==='ArrowUp')look(0,.044);
    if(e.key==='ArrowDown')look(0,-.044);
    if(e.key==='Home')reset();
  });
  window.addEventListener('resize',()=>size());
  window.visualViewport?.addEventListener('resize',()=>{glass?.refresh();change()});
  canvas.addEventListener('webglcontextrestored',()=>{woodland?.sun.invalidate();change()});
  document.addEventListener('visibilitychange',()=>{
    if(active)audio.mute(document.hidden||!playing);
    previous=undefined;change();
  });
  window.addEventListener('pagehide',e=>{if(!e.persisted)dispose()});
}
let previous,deadline;
function draw(dt){
  if(disposed)return;
  // Particle interception and leaf runoff share the same bounded step,
  // even when a slow frame at 4× spans several tenths of a second.
  const steps=Math.max(1,Math.ceil(dt/.1)),tick=dt/steps;
  const optics=woodland?.optics(view);
  if(optics)optics.groundY=woodland.groundAt(camera.position.x,camera.position.z);
  let state;
  for(let i=0;i<steps;i++){
    state=weather.update(tick,camera.position);
    if(!state.passage)gust(state,theme);
    squall.advect(state,tick);
    if(i===steps-1)break;
    woodland?.subject.update(state,tick);
    precipitation.update(camera,state,tick,optics);
  }
  glass?.update(state,camera,dt,playing);
  meter.update(state,active&&playing);
  sky.update(state,quality);
  if(woodland)woodland.update(state,tick,seasonArt());
  else valley.update(state,camera,seasonArt());
  precipitation.update(camera,state,tick,optics);
  squall.update(camera,state,theme,quality,optics);
  if(valley&&!quiet&&(state.passage||state.strike||lightning&&state.storm>.15)){
    lightning??=createLightning({scene,seed:shot()?.channel??shot()?.seed??2885,groundAt:valley.groundAt});
    lightning.update(camera,state);
  }else if(lightning){
    lightning.dispose();lightning=undefined;
  }
  if(audio){
    right.setFromMatrixColumn(camera.matrixWorld,0);
    const p=state.passage;
    mixSound.gust=p?.gust??0;
    mixSound.windPan=p?p.weight*(state.windX*right.x+state.windZ*right.z)/
      Math.max(.001,Math.hypot(state.windX,state.windZ)):0;
    audio.update(Object.assign(mixSound,state));
  }
  if(woodland)woodland.frame(camera,view);
  else valley.frame(camera,state,seasonArt());
  clock();showFront(state);
  dirty=false;
}
function animate(now){
  if(document.hidden||disposed||(!dirty&&!playing)){previous=deadline=undefined;return}
  if(previous!==undefined&&now<deadline-.5)return;
  const dt=previous===undefined?0:Math.min(.1,(now-previous)*.001);
  const interval=1000/(compact&&quality!=='high'?30:60);
  deadline=previous===undefined||now-deadline>interval?now+interval:deadline+interval;
  previous=now;
  draw(playing?dt*rate:0);
}
function dispose(){
  if(disposed)return;
  disposed=true;revision++;
  renderer.setAnimationLoop(null);
  glass?.dispose();
  meter.dispose();
  lightning?.dispose();
  squall?.dispose();
  precipitation?.dispose();woodland?.dispose();valley?.dispose();sky?.dispose();
  audio?.dispose();context?.close();
  renderer.dispose();
}
async function start(){
  if(search.get('renderer')!=='webgl'&&navigator.gpu){
    // Three can end up with a WebGL backend even after an adapter probe
    // succeeded. Keep the original canvas free for the native GL shaders.
    const adapter=await navigator.gpu.requestAdapter({featureLevel:'compatibility'}).catch(()=>null);
    if(adapter){
      let candidate;
      try{
        const {WebGPURenderer}=await import('three/webgpu');
        candidate=new WebGPURenderer({canvas:canvas.cloneNode(),antialias:!compact});
        await candidate.init();
        if(candidate.backend.isWebGPUBackend){
          canvas.replaceWith(candidate.domElement);
          canvas=candidate.domElement;
          renderer=candidate;
        }
      }catch(error){console.warn('Starting WebGL 2 after WebGPU initialization failed.',error)}
      if(!renderer&&candidate?.initialized)candidate.dispose();
    }
  }
  if(!renderer){
    const {WebGLRenderer}=await import('./webgl.js');
    renderer=new WebGLRenderer({canvas,antialias:!compact,powerPreference:'high-performance'});
  }
  canvas.dataset.renderer=renderer.isWebGPURenderer?'webgpu':'webgl';
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=.846;
  createSimulation();
  sky=await createWeatherSky({scene,renderer,camera});
  squall=await createSquall(renderer);
  if(search.get('glass')!=='off')glass=touch?touchGlass():await createGlass(renderer,document.querySelectorAll('.pane'),change);
  await selectView(options.view,quality);
  pause(!playing);bind();
  for(const button of document.querySelectorAll('button'))button.disabled=false;
  draw(0);
  status.hidden=true;
  canvas.dataset.ready='true';
  renderer.setAnimationLoop(animate);
  if(import.meta.env.DEV&&search.has('inspect')){
    window.inspector={renderer,scene,sky,camera,get valley(){return valley},get woodland(){return woodland},
      get view(){return view},get glass(){return glass},squall,get weather(){return weather},draw,pause,reset,dispose,
      get precipitation(){return precipitation},get lightning(){return lightning},get audio(){return audio}};
  }
}
for(const button of document.querySelectorAll('button'))button.disabled=true;
start().catch(error=>{
  console.error(error);
  status.hidden=false;
  status.textContent='Could not start the weather renderer. '+error.message;
});
