import {test} from 'node:test';
import assert from 'node:assert/strict';
import {airProfile,layerPath,transmission} from '../src/air.js';
import {airSize,directTint,solarBeam,skyRadiance} from '../src/weather/solar-air.js';
import {prepareSky,checkFields} from '../src/prepare.js';
import {createWeather} from '../src/weather.js';

test('vertical extinction agrees with numerical quadrature in both directions',()=>{
  const length=3188;
  for(const height of [89,270,867]){
    for(const [a,b] of [[37,37],[.00001,.00039],[-71,913],[1891,-27],[514,3309]]){
      const samples=4096;
      let sum=0;
      for(let i=0;i<samples;i++){
        const y=a+(b-a)*((i+.5)/samples);
        sum+=Math.exp((21-y)/height);
      }
      const expected=sum*length/samples;
      const path=layerPath(length,a,b,21,height);
      assert.ok(Math.abs(path/expected-1)<.000003);
      assert.equal(path,layerPath(length,b,a,21,height));
    }
  }
  assert.throws(()=>layerPath(-1,5,4,0,9),RangeError);
  assert.throws(()=>layerPath(5,1,1,0,0),RangeError);
});

test('composing two line segments yields the same transmission as one',()=>{
  for(const preset of ['clear','fog','rain','storm','snow']){
    const air=airProfile(createWeather({preset}).state);
    const one=transmission(air,1200,12,312);
    const split=transmission(air,400,12,112)*transmission(air,800,112,312);
    assert.ok(one>0&&one<1);
    assert.ok(Math.abs(one-split)<1e-10);
    assert.equal(transmission(air,0,0,0),1);
    assert.ok(one<transmission(air,1200,212,512));
  }
});

test('the planet blocks direct light below the tangent and attenuates grazing blue',()=>{
  assert.deepEqual(solarBeam(1,-.04),[0,0,0]);
  const dawn=solarBeam(.42,.001);
  const noon=solarBeam(.42,1);
  assert.ok(dawn[0]>dawn[1]&&dawn[1]>dawn[2]);
  assert.ok(noon.every((v,k)=>v>dawn[k]&&v<=1));
  for(let i=0;i<=100;i++){
    const s=i/100,direct=solarBeam(.42,s,128),t=directTint({},s);
    assert.equal(t.r,1);
    assert.ok(Math.abs(direct[1]/direct[0]-t.g)<.0025);
    assert.ok(Math.abs(direct[2]/direct[0]-t.b)<.0025);
  }
});

test('the baked ground sky tracks a denser quadrature including twilight and both azimuth limits',async()=>{
  const data=await prepareSky({worker:false});
  checkFields(data);
  assert.throws(()=>checkFields({...data,daylight:data.daylight.subarray(4)}));
  assert.throws(()=>checkFields({...data,noise:new Uint8Array()}));
  const {view,sun,back,below,range}=airSize;
  let error=0,count=0;
  for(const x of [0,2,7,10,17,28,view-1]){
    for(const y of [0,4,8,9,10,11,12,15,20,29,sun-1]){
      for(const z of [0,1,6,9,back-1]){
        const v=(x/(view-1))**2,s=(y-below)/(sun-below-1),azimuth=1-2*(z/(back-1))**2;
        const at=4*(x+view*(y+sun*z));
        const exact=skyRadiance(v,s*Math.abs(s),azimuth);
        for(let k=0;k<3;k++){
          const expected=Math.round(255*Math.cbrt(Math.min(1,exact[k]/range)));
          const delta=Math.abs(data.daylight[at+k]-expected);
          assert.ok(delta<=3);
          error+=delta;count++;
        }
        assert.equal(data.daylight[at+3],255);
      }
    }
  }
  assert.ok(error/count<.1);
});
