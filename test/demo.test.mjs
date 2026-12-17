import test from 'node:test';
import assert from 'node:assert/strict';
import {initialWeather} from '../demo/start.js';
import {ridge} from '../demo/terrain.js';
import {presets} from '../src/weather.js';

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
