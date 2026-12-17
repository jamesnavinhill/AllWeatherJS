import test from 'node:test';
import assert from 'node:assert/strict';
import {createWeather,createStormFront,presets} from '../src/weather.js';
import {initialScene} from '../demo/start.js';

const close=(a,b,tolerance=1e-8)=>assert.ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`);
const make=()=>createStormFront({seed:2026});
test('one acoustic event per leader and return sequence, followed by cloud light alone',()=>{
  const front=make(),events=[];
  const w=createWeather({stormFront:front,onLightning:e=>events.push(e)});
  for(const [i,flash] of front.events.entries()){
    const seek=age=>w.update(flash.time+age-w.state.time);
    const lead=seek(-.054);
    assert.ok(lead.strike.leader>0&&lead.strike.leader<1);
    assert.equal(lead.flash.id,i);
    assert.equal(lead.strike.id,i+1);
    assert.equal(lead.strike.impact,0);
    assert.equal(events.length,i);
    const root=lead.strike.cloudX;
    assert.notEqual(root,flash.x);
    const hit=seek(.02);
    assert.ok(hit.strike.impact>.9&&hit.strike.returnStroke>.9);
    assert.equal(hit.strike.cloudX,root);
    assert.equal(hit.flash.id,i+1);
    assert.equal(events.length,i+1);
    const lull=seek(.128).strike.returnStroke;
    assert.ok(seek(.159).strike.returnStroke>lull*3);
    const glow=seek(1.24);
    assert.equal(glow.strike.bolt,0);
    assert.ok(glow.strike.afterglow>0&&glow.charge>0);
    assert.equal(seek(2.42).strike,null);
    assert.equal(events.length,i+1);
  }
});
test('a freely scheduled leader stays in place and has no premature thunder',()=>{
  const events=[];
  const w=createWeather({preset:'storm',seed:256,onLightning:e=>events.push(e)});
  for(let i=0;i<300&&!w.state.strike;i++)w.update(.02,{x:11,z:3});
  const first=w.state.strike;
  assert.ok(first&&first.age<0);
  const {x,z,id}=first.source;
  assert.equal(events.length,0);
  w.update(.14,{x:312,z:-156});
  assert.equal(events.length,1);
  assert.deepEqual([events[0].x,events[0].z,events[0].id],[x,z,id]);
  assert.equal(w.state.strike.id,id);
  w.set('clear',{immediate:true});
  assert.equal(w.state.strike,null);
});
test('a moving storm reaches a distant slope while the camera remains dry',()=>{
  const front=make(),out={};
  assert.equal(front.sample(6,0,-800,out),out);
  assert.ok(out.rain>.9);
  assert.equal(front.sample(6).rain,0);
  assert.ok(front.sample(5).gust>.7);
  assert.ok(front.sample(7.5).speed<3);
  assert.equal(front.sample(13).rain,1);
  assert.ok(front.sample(13).spray>.92);
  assert.equal(front.sample(23).rain,0);
  assert.equal(front.sample(-1).weight,0);
  assert.equal(front.sample(31).weight,0);
  assert.deepEqual(front.sample(12,101,-407),make().sample(12,101,-407));
  assert.notEqual(front.sample(12).gust,createStormFront({seed:43}).sample(12).gust);
  for(let i=0;i<1000;i++){
    const p=front.sample(i*.03,78*Math.sin(i),455*Math.cos(i));
    for(const k of ['gust','rain','weight','spray','clouds','band','bolt','charge','progress']){
      assert.ok(p[k]>=0&&p[k]<=1,k+'='+p[k]);
    }
    close(Math.hypot(p.windX,p.windZ),.45*p.speed);
  }
});
test('metre offsets, compass bearing and playback duration transform the same field',()=>{
  const origin={x:1024,z:-310},a=createStormFront({seed:84,direction:0});
  const b=createStormFront({seed:84,direction:450,duration:60,origin});
  origin.x=900;
  const x=a.sample(7,-22,532),y=b.sample(14,492,-332);
  for(const key of ['local','gust','speed','rain','clouds','phase','fog'])close(x[key],y[key]);
  close(x.windX,y.windZ);close(x.windZ,-y.windX);
  assert.equal(b.direction,90);
  assert.ok(Object.isFrozen(b.events[0]));
  assert.equal(b.origin.x,1024);
  assert.equal(a.events[0].time*2,b.events[0].time);
});
test('the weather controller reuses its state and sheds only the front on exit',()=>{
  const front=make(),w=createWeather({preset:'fair',stormFront:front});
  const {state:s}=w,p=s.passage,flow=s.flow,flash=s.flash;
  assert.equal(w.stormFront,front);
  assert.equal(w.update(6,{x:0,z:-800}),s);
  assert.equal(s.passage,p);
  close(s.rain,front.sample(6,0,-800).rain);
  const oldFlow={...s.flow};
  w.update(0,{x:0,z:0});
  assert.equal(s.rain,0);
  assert.deepEqual(s.flow,oldFlow);
  w.update(7);
  assert.ok(s.wetness>.1&&s.sunlight<.1);
  w.update(17);
  assert.equal(s.passage,null);assert.equal(w.stormFront,null);
  assert.equal(s.flow,flow);assert.equal(s.flash,flash);
  for(const [key,value] of Object.entries(presets.fair))close(s[key],value);
  assert.ok(s.wetness>.5&&s.leafWater>0&&s.fabric>0);
  assert.equal(s.charge,0);
  close(w.update(600).wetness,0,.001);
});
test('global cloud flow and flash IDs are independent of frame rate, camera travel and pause',()=>{
  const front=make();
  const results=[1,30,60,120].map(hz=>{
    const hits=[],w=createWeather({stormFront:front,onLightning:e=>hits.push(e)});
    for(let i=0;i<30*hz;i++){
      const point={x:hz*4,z:i*.36};
      w.update(1/hz,point);
      const old=w.state.windX;
      w.update(0,point);
      close(old,w.state.windX);
    }
    assert.equal(w.stormFront,null);
    assert.deepEqual(hits.map(e=>e.id),[1,2]);
    return {...w.state.flow,hits};
  });
  for(const b of results.slice(1)){
    for(const k of ['x','y','z'])close(b[k],results[0][k],1e-6);
    assert.deepEqual(b.hits,results[0].hits);
  }
});
test('return strokes illuminate one channel and schedule exactly one thunder per event',()=>{
  const hits=[],front=make(),w=createWeather({onLightning:p=>hits.push(p)});
  w.update(47);
  w.setStormFront(front);
  w.update(front.events[0].time+.024);
  assert.ok(w.state.passage.bolt>.8&&w.state.charge>.45);
  close(hits[0].time,47+front.events[0].time);
  const first=w.state.passage.bolt;
  w.update(.111);const trough=w.state.passage.bolt;
  w.update(.045);
  assert.ok(trough<first&&trough<w.state.passage.bolt);
  assert.equal(hits.length,1);
  w.update(front.events[1].time+47-w.state.time+.05);
  assert.deepEqual(hits.map(e=>e.id),[1,2]);
  w.setStormFront(null);w.set('storm',{immediate:true});
  for(let j=0;j<90;j++)w.update(.1);
  assert.equal(hits[2].id,3);
  const quiet=createWeather({flashes:false,stormFront:front,onLightning:assert.fail});
  quiet.update(front.events[0].time+.04);
  assert.equal(quiet.state.charge,0);assert.equal(quiet.state.passage.bolt,0);
  const jump=createWeather({stormFront:front,onLightning:assert.fail});
  assert.equal(jump.update(600).charge,0);
});
test('manual controls cancel cleanly, forecasts continue in the background',()=>{
  const front=make(),w=createWeather({forecastEvery:5,stormFront:front});
  w.update(13);
  assert.equal(w.stormFront,front);
  w.setHour(16);w.setDirection(90);
  assert.ok(w.state.rain>.9);
  assert.throws(()=>w.set({rain:NaN}));
  assert.equal(w.stormFront,front);
  const wet=w.state.wetness;
  w.set('clear',{immediate:true});
  assert.equal(w.stormFront,null);assert.equal(w.state.rain,0);assert.equal(w.state.charge,0);
  close(w.state.wetness,wet);
  close(w.state.windZ,0);
  w.setStormFront(front);
  assert.equal(w.update(120).passage,null);
  assert.equal(w.state.time,133);
});
test('bad front input is rejected before touching live weather',()=>{
  for(const opts of [{seed:1.2},{duration:0},{span:1},{origin:null},{direction:Infinity}]){
    assert.throws(()=>createStormFront(opts),RangeError);
  }
  const front=make(),w=createWeather({stormFront:front});
  assert.throws(()=>front.sample(Infinity),TypeError);
  assert.throws(()=>w.setStormFront({}),TypeError);
  assert.equal(w.stormFront,front);
});
test('a paused link can reopen the front at a strike across views',()=>{
  const read=query=>initialScene(new URLSearchParams(query));
  assert.equal(read('front').front,0);
  assert.equal(read('front=9.83&view=leaf&paused').front,9.83);
  assert.equal(read('front=9.83&view=leaf&paused').season,'autumn');
  assert.equal(read('front&season=summer').season,'summer');
  assert.equal(read('front&time=13:45').hour,13.75);
  for(const bad of ['NaN','-1','30','3e1','Infinity'])assert.equal(read('front='+bad).front,undefined);
});
