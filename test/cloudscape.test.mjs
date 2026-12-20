import test from 'node:test';
import assert from 'node:assert/strict';
import {createWeather,createStormFront,createWeatherModule} from 'allweatherjs';
import {fallTime} from '../src/weather/column.js';

const shower={x:720,z:-940,width:800,depth:270};
const cloudscape={bearing:90,shelf:.8,shower};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} vs ${b}`);

test('the shower has a dry exterior, smooth shoulders and a wind-shifted core',()=>{
  const rig=createWeather({preset:{rain:.8,speed:5},direction:90,cloudscape,seed:42});
  const s=rig.state;
  assert.equal(s.rain,0);
  assert.equal(s.leafWater,0);
  assert.equal(s.wetness,0);
  const x=shower.x+s.windX*fallTime,z=shower.z;
  close(rig.update(0,{x,z}).rain,.8);
  close(rig.update(0,{x:x+136,z}).rain,0);
  close(rig.update(0,{x,z:z+150}).rain,.8);
  close(rig.update(0,{x,z:z+400*Math.sqrt(.58)}).rain,.4);
  close(rig.set({rain:.6},{immediate:true}).rain,.3);
  assert.equal(s.front,.6);
  close(rig.update(0,{x,z:z+401}).rain,0);
  assert.deepEqual(shower,{x:720,z:-940,width:800,depth:270});
});

test('one moving cell feeds observers, surfaces and host rain signals',()=>{
  const rig=createWeather({preset:{rain:1,speed:10},cloudscape,direction:90});
  const target={x:shower.x+10*1.531*25+rig.state.windX*fallTime,z:shower.z};
  const ctx={signals:new Map(),eye:target};
  const module=createWeatherModule({createWeatherState:()=>({
    update:(dt,host)=>rig.update(dt,host.eye)
  })});
  module.init(ctx);
  module.update(0,ctx);
  assert.equal(ctx.signals.get('rainIntensity'),0);
  module.update(25,ctx);
  assert.equal(ctx.signals.get('rainIntensity'),1);
  assert.ok(ctx.signals.get('wetness')>.9);
  assert.equal(ctx.signals.get('windSpeed'),10);
  rig.setDirection(270);
  assert.equal(rig.state.rain,0);
  module.dispose();
});

test('a scripted storm returns to local rain at its end, including an exact seek',()=>{
  const front=createStormFront({seed:11});
  const rig=createWeather({preset:'rain',stormFront:front,cloudscape});
  const eye={x:6500,z:8200};
  assert.ok(rig.update(11,eye).passage);
  const s=rig.update(front.duration-11,eye);
  assert.equal(s.passage,null);
  assert.equal(s.rain,0);
  assert.ok(s.front>0);
});

test('layers without a shower preserve rain, wind and the calendar while diffusing light',()=>{
  const options={seed:427,hour:12,localRain:true,preset:'rain',direction:143};
  const original=createWeather(options);
  const layers=createWeather({...options,cloudscape:{stratus:1}});
  const eye={x:-720,z:481};
  for(const dt of [0,.013,12,53]){
    const a=original.update(dt,eye),b=layers.update(dt,eye);
    for(const k of ['rain','front','snow','hour','day','windX','windZ','wetness'])close(a[k],b[k]);
    assert.deepEqual(a.flow,b.flow);
    assert.deepEqual(a.sun,b.sun);
    assert.ok(b.sunlight<a.sunlight);
  }
});

test('invalid cloud dimensions, layer weights and wind axes fail before drawing',()=>{
  for(const cloudscape of [{shower:{}},{opening:{...shower,depth:0}},
    {spacing:Number.MIN_VALUE},{shower:{...shower,x:1e60}},{opening:{...shower,width:1e-40}},
    {development:1.1},{ripples:-.1},{bearing:NaN},{shelf:Infinity},{streets:'1'},{stratus:2},{spacing:0}]){
    assert.throws(()=>createWeather({cloudscape}),RangeError);
  }
  assert.throws(()=>createWeather({cloudscape:'shelf'}),TypeError);
  const spec={shower:{...shower}};
  const s=createWeather({cloudscape:spec}).state;
  spec.shower.z=0;
  assert.equal(s.cloudscape.shower.z,shower.z);
});
