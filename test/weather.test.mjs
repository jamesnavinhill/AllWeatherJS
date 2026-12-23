import test from 'node:test';
import assert from 'node:assert/strict';
import {createWeather,createStormFront,presets,sunPosition,nextWeather} from '../src/weather.js';
import {rainSource,columnAt,cellPeriod,columnRate} from '../src/weather/column.js';
import {coverageMap} from '../src/weather/coverage.js';

function close(a,b,epsilon=1e-8){
  assert.ok(Math.abs(a-b)<epsilon,`${a} vs ${b}`);
}
test('solar vectors remain unit length at the poles and cross the meridian at noon',()=>{
  for(const lat of [-90,-65,0,45,90])for(const day of [1,81,172,270,365])for(let i=0;i<96;i++){
    const p=sunPosition(i/4,day,lat,-34.9);
    close(Math.hypot(p.x,p.y,p.z),1);
  }
  close(sunPosition(12,81,0).y,1);
  close(sunPosition(6,81,0).x,1);
  close(sunPosition(18,81,0,90).z,-1);
});

test('one wind change has the same displacement at 10 Hz and 90 Hz',()=>{
  const results=[1,10,90].map(fps=>{
    const w=createWeather({preset:'fair',direction:90,timeScale:0});
    w.set('storm');
    for(let i=0;i<fps*10;i++)w.update(1/fps);
    return w.state;
  });
  const a=results[0];
  for(const b of results.slice(1)){
    for(const k of ['front','speed','fog','rain','storm','clouds','airTravel'])close(a[k],b[k]);
    close(a.flow.x,b.flow.x);
    close(a.flow.z,0);
  }
  assert.ok(a.flow.x<0&&a.windX>0);
});
test('a change of wind or time of day never teleports the field',()=>{
  const w=createWeather();
  w.update(160);
  const old=structuredClone(w.state.flow);
  w.setDirection(90);w.set({speed:1},{immediate:true});w.setHour(-1);
  assert.deepEqual(w.update(0).flow,old);
  assert.equal(w.state.hour,23);
  w.update(1);
  close(w.state.flow.z,old.z);
  close(w.state.flow.x,old.x-1.531);
});
test('seasons, day wrap and deterministic forecast',()=>{
  const make=()=>createWeather({hour:23.5,day:365,seed:123,timeScale:1800,forecastEvery:5});
  const a=make(),b=make();
  a.update(21);
  for(let i=0;i<21;i++)b.update(1);
  assert.equal(a.state.day,1);close(a.state.hour,10);
  close(a.state.clouds,b.state.clouds);
  close(a.state.flow.x,b.state.flow.x);
  assert.equal(a.preset,b.preset);
  const seen=new Set();
  for(let season=0;season<4;season++)for(let i=0;i<128;i++){
    seen.add(nextWeather({season,hour:3,day:1,weather:'cloudy'},i));
  }
  for(const name of ['fog','fair','rain','snow','storm','clear'])assert.ok(seen.has(name));
});
test('mapping across negative coordinates, tile boundaries and wind drift',()=>{
  const m=coverageMap();
  for(let i=-30;i<30;i++){
    const x=i*109.37,z=4412*i;
    close(columnAt(m,x,62,z),columnAt(m,x-cellPeriod,62,z+cellPeriod));
  }
  const w=createWeather({preset:'rain',localRain:true,seed:41});
  const values=[];
  for(let i=0;i<72;i++){
    const p={x:i*81,z:-i*53},s=w.update(0,p);
    close(s.rain,s.front*columnRate(rainSource(m,p.x,p.z,s.flow,s.windX,s.windZ)));
    values.push(s.rain);
  }
  assert.ok(Math.max(...values)-Math.min(...values)>.55);
});
test('changing the wind bearing resamples local rain immediately',()=>{
  const w=createWeather({preset:'rain',localRain:true,direction:10,seed:23});
  const eye={x:160,z:80};
  const before=w.update(0,eye).rain;
  close(before,.5980699955713537);
  w.setDirection(190);
  assert.equal(w.state.rain,.79,'the observer is now under a rain cell');
  assert.ok(w.state.rain!==before);
  assert.equal(w.update(0,eye).rain,w.state.rain,'a later update agrees');
  // A bearing change still leaves the cloud field in place.
  const flow={...w.state.flow};
  w.setDirection(370);
  assert.deepEqual(w.state.flow,flow);
});
test('an empty control patch keeps the preset and a running storm front',()=>{
  const w=createWeather({preset:'rain',seed:9});
  const before=structuredClone(w.state);
  assert.equal(w.set({}),w.state);
  assert.equal(w.preset,'rain');
  assert.deepEqual(w.state,before);
  w.setStormFront(createStormFront({seed:5}));
  w.update(2);
  assert.ok(w.stormFront,'the front is running');
  w.set({});
  assert.ok(w.stormFront,'an empty patch does not cancel the front');
  w.set({clouds:.5});
  assert.equal(w.stormFront,null,'a real patch still takes control');
});
test('surface, cloth and foliage dry at independent rates',()=>{
  const w=createWeather({preset:'rain'});
  w.set('clear',{immediate:true});
  const s=w.update(12);
  assert.equal(s.rain,0);
  assert.ok(s.wetness>s.fabric&&s.fabric>s.leafWater&&s.leafWater>0);
  assert.equal(w.update(600).rain,0);
});
test('lightning has a fixed position, one event per pulse and an opt-out',()=>{
  const hits=[],w=createWeather({preset:'storm',seed:141,onLightning:p=>hits.push(p)});
  const eye={x:22,z:100};
  for(let i=0;i<5400;i++){
    const s=w.update(1/60,eye);
    if(s.charge>.002)assert.equal(hits.at(-1).x,s.flash.x);
    eye.z+=.13;
  }
  assert.ok(hits.length>=4&&hits.length<=14);
  for(let i=1;i<hits.length;i++){
    assert.ok(hits[i].time-hits[i-1].time>=7);
    assert.equal(hits[i].id,i+1);
  }
  const silent=createWeather({preset:'storm',flashes:false,onLightning:assert.fail});
  assert.equal(silent.update(31).charge,0);
});
test('all presets work headlessly and invalid inputs fail before changing state',()=>{
  for(const preset of Object.keys(presets)){
    const w=createWeather({preset});
    const old=structuredClone(w.state);
    assert.throws(()=>w.set({rain:.75,fog:Infinity}));
    assert.throws(()=>w.update(-1));
    assert.throws(()=>w.set('toString'));
    assert.throws(()=>w.setHour(NaN));
    assert.deepEqual(w.state,old);
  }
  assert.throws(()=>createWeather({latitude:-100}));
});

test('ending a storm cancels its diffuse pulse, including an immediate restart',()=>{
  const events=[];
  const w=createWeather({preset:'storm',onLightning:flash=>events.push(flash)});
  for(let i=0;i<96&&events.length===0;i++)w.update(.05);
  assert.equal(events.length,1);
  assert.ok(w.update(.07).charge>.18);
  w.set('clear',{immediate:true});
  assert.equal(w.state.charge,0);
  w.set('storm',{immediate:true});
  assert.equal(w.update(.01).charge,0);
  assert.equal(w.update(.7).charge,0);
  for(let i=0;i<96&&events.length===1;i++)w.update(.05);
  assert.equal(events.length,2);
  assert.equal(events[1].id,2);
});
