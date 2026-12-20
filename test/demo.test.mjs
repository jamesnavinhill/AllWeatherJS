import test from 'node:test';
import assert from 'node:assert/strict';
import {initialScene,initialWeather,initialView,moments,viewLink,overrides} from '../demo/start.js';
import {skies} from '../demo/skies.js';
import {createGlaze} from '../demo/station-ice.js';
import {Group,PerspectiveCamera} from 'three';
import {gust} from '../demo/squall.js';
import {createSquall} from '../src/squall.js';
import {ridge} from '../demo/terrain.js';
import {createWeather,presets} from '../src/weather.js';

const clear={snow:0,snowCover:0,rain:0,sunlight:1};
const blizzard={snow:1,snowCover:1,rain:0,sunlight:0};

test('snow packs down, ice thaws into water, then the housing drains at any frame rate',()=>{
  function run(fps){
    const glass=createGlaze();
    const step=(state,seconds)=>{
      for(let i=0;i<seconds*fps;i++)glass.update(state,1/fps,true,false);
      return {...glass.film};
    };
    glass.update(clear,0,true,false);
    const cold=step(blizzard,2);
    assert.ok(cold.ice>cold.powder&&cold.powder>.8&&cold.liquid===0);
    const warm=step({...clear},1);
    assert.ok(warm.ice<cold.ice&&warm.powder<warm.ice&&warm.runoff>.3&&warm.liquid>.6);
    const dry=step(clear,16);
    assert.ok(dry.ice<.001&&dry.powder<.001&&dry.liquid<.001);
    return [cold,warm,dry];
  }
  const reference=run(1);
  for(const fps of [30,60,120])run(fps).forEach((state,i)=>{
    for(const key in state)assert.ok(Math.abs(state[key]-reference[i][key])<1e-10,key+' at '+fps+' fps');
  });
});

test('a pause holds a partial thaw, edits redraw immediately, reset and reduced motion skip history',()=>{
  const glass=createGlaze(),wet={...clear,rain:1};
  assert.equal(glass.update(blizzard,0,true,false).powder,1);
  const partial={...glass.update(clear,.75,true,false)};
  assert.deepEqual(glass.update(clear,1,false,false),partial);
  assert.equal(glass.update(wet,0,false,false).liquid,1);
  wet.rain=0;
  assert.equal(glass.update(wet,0,false,false).liquid,0);
  assert.equal(glass.update(blizzard,0,true,true).ice,1);
  assert.equal(glass.update(clear,.01,true,true).runoff,0);
  glass.update(blizzard,1,true,false);
  glass.reset();
  assert.deepEqual(glass.update(clear,0,true,false),{ice:0,powder:0,liquid:0,runoff:0,time:0});
});

test('gallery links open individual weather presets at a local solar time',()=>{
  const read=s=>initialWeather(new URLSearchParams(s));
  for(const preset of Object.keys(presets)){
    assert.deepEqual(read('preset='+preset+'&time=17%3A30'),{preset,hour:17.5});
  }
  assert.equal(read('time=00:00').hour,0);
  assert.equal(read('time=9:45').hour,9.75);
  for(const bad of ['preset=constructor&time=24:00','preset=custom&time=13:60','preset=__proto__&time=NaN']){
    assert.deepEqual(read(bad),read(''));
  }
});

test('the exact starting point has finite ground for precipitation',()=>{
  assert.equal(ridge(0,0),47);
  for(const z of [-1e-6,1e-6])assert.ok(Math.abs(ridge(0,z)-47)<1e-6);
});

test('shareable camera links retain the gallery moment and host options',()=>{
  const base='https://example.test/AllWeatherJS/?renderer=webgl&preset=rain&time=16:40&paused#start';
  const read=href=>initialView(new URL(href).searchParams);
  assert.equal(read(base),'valley');
  for(const key of ['grove','leaf','valley']){
    const url=new URL(viewLink(viewLink(base,'leaf'),key));
    assert.equal(read(url),key);
    assert.equal(url.pathname,'/AllWeatherJS/');
    assert.equal(url.hash,'#start');
    assert.equal(url.searchParams.get('renderer'),'webgl');
    assert.ok(url.searchParams.has('paused'));
    assert.deepEqual(initialWeather(url.searchParams),{preset:'rain',hour:16+40/60});
    assert.equal(url.searchParams.getAll('view').length,key==='valley'?0:1);
  }
  for(const key of ['invalid','constructor','__proto__',''])assert.equal(initialView(new URLSearchParams({view:key})),'valley');
});

test('shared sliders keep their units, phase and valid ranges',()=>{
  const read=(query,preset)=>overrides(new URLSearchParams(query),preset);
  assert.deepEqual(read('rain=52&snow=31&speed=8.4&fog=28&clouds=66','snow'),
    {snow:.31,speed:8.4,fog:.28,clouds:.66});
  assert.deepEqual(read('rain=52&snow=31','storm'),{rain:.52,storm:.52});
  assert.deepEqual(read('rain=-2&clouds=101&fog=NaN&speed=36.1','rain'),{});
  assert.deepEqual(read('speed=29&rain=100','storm'),{speed:29,rain:1,storm:1});
  assert.deepEqual(read('rain=0&speed=0&clouds=0&fog=0','rain'),{rain:0,speed:0,clouds:0,fog:0});
});

test('sky links preserve their view and weather controls without overriding a scripted front',()=>{
  const read=s=>initialScene(new URLSearchParams(s));
  for(const [key,scene] of Object.entries(skies)){
    assert.deepEqual(read('sky='+key+'&view=leaf'),{
      season:key,view:'leaf',hour:scene.hour,preset:scene.preset,curated:true,edits:{}
    });
    const tuned=read('sky='+key+'&time=13:21&clouds=64&rain=51');
    assert.equal(tuned.hour,13+21/60);
    assert.deepEqual(tuned.edits,{clouds:.64,rain:.51});
    assert.equal(read('sky='+key+'&preset=storm').curated,false);
    assert.equal(read('sky='+key+'&front').season,'autumn');
  }
  assert.equal(read('sky=constructor&season=winter').season,'winter');
});

test('season keys, legacy links and standalone snowfall select the right camera and weather',()=>{
  const read=s=>initialScene(new URLSearchParams(s));
  assert.equal(read('inspect&quality=medium').season,'autumn');
  for(const [season,scene] of Object.entries(moments)){
    const settings=read('view=leaf&season='+season);
    assert.deepEqual(settings,{season,view:'leaf',hour:scene.hour,preset:scene.preset,curated:true,edits:{}});
    assert.equal(read('season='+season+'&time=00:00').hour,0);
  }
  for(const view of ['leaf','grove']){
    assert.equal(read('view='+view).preset,'rain');
    assert.equal(read('view='+view).hour,16+40/60);
  }
  for(const preset of Object.keys(presets)){
    assert.deepEqual(read('preset='+preset+'&time=16:54'),{
      view:'valley',season:null,preset,hour:16.9,curated:false,edits:{}});
  }
  assert.equal(read('season=constructor').season,null);
  assert.equal(read('snow=100').preset,'snow');
  assert.deepEqual(read('season=summer&snow=100').edits,{snow:1});
  assert.equal(read('season=summer&snow=101').preset,'fair');
  assert.deepEqual(read('season=winter&speed=11').edits,{speed:11});
  assert.deepEqual(read('season=winter&preset=rain&rain=100&snow=100').edits,{rain:1});
});

test('gusts vary the local velocity without compounding on paused frames or changing the mean',()=>{
  const weather=createWeather({preset:'storm'});
  const s=weather.state,wind=s.windX;
  gust(s,'autumn');
  assert.ok(s.windX<wind);
  const x=s.windX,z=s.windZ;
  for(let i=0;i<30;i++){
    gust(weather.update(0),'autumn');
    assert.equal(s.windX,x);
    assert.equal(s.windZ,z);
  }
  gust(weather.update(.77),'autumn');
  assert.notEqual(s.windZ,z);
  assert.equal(s.speed,presets.storm.speed);
  weather.set({speed:0},{immediate:true});
  gust(s,'autumn');
  assert.ok(s.windX===0&&s.windZ===0);
});

test('storm detail grows through the top of the slider and moves with the active camera group',async()=>{
  const renderer={domElement:{height:720}},camera=new PerspectiveCamera(52,16/9,.08,40000);
  const a=new Group(),b=new Group(),field=await createSquall(renderer);
  field.attach(a);
  const current=createWeather({preset:'clear'}).state;
  field.update(camera,current,null,'high');
  assert.equal(a.children.length,0);
  for(const phase of ['rain','snow']){
    let before=0;
    for(const level of [.25,.5,.75,1]){
      current[phase]=level;
      field.advect(current,.01);
      field.update(camera,current,null,'high');
      assert.ok(field.count>before);
      assert.ok(field.count<=a.children[0].geometry.attributes.grain.count);
      before=field.count;
    }
    field.update(camera,current,null,'low');
    assert.ok(field.count<before);
    current[phase]=0;
  }
  const particle=a.children[0];
  assert.equal(particle.material.depthWrite,false);
  field.attach(b);
  assert.equal(a.children.length,0);
  assert.equal(b.children[0],particle);
  field.update(camera,current,null,'high');
  assert.equal(field.count,0);
  current.wind=1.5;
  field.update(camera,current,'autumn','high');
  assert.ok(field.count>0);
  let releases=0;
  for(const item of [particle.geometry,particle.material])item.addEventListener('dispose',()=>releases++);
  field.dispose();field.dispose();
  assert.equal(releases,2);
  assert.equal(b.children.length,0);
});
