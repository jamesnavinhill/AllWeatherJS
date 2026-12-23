import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,PerspectiveCamera} from 'three';
import {createSquall} from '../src/squall.js';

const renderer=()=>({isWebGLRenderer:true,domElement:{height:720}});
const weather=overrides=>({
  time:2.4,rain:0,snow:0,wind:0,windX:0,windZ:0,night:.2,charge:0,speed:5,storm:0,
  ...overrides
});

test('engine squalls preserve precipitation counts and reparent cleanly',async()=>{
  const field=await createSquall(renderer()),camera=new PerspectiveCamera(52,16/9,.08,40000);
  const a=new Group(),b=new Group(),state=weather({rain:.8});
  field.attach(a);
  field.update(camera,state,null,'high');
  const particle=a.children[0],base=field.count,attribute=particle.geometry.attributes.grain;
  assert.ok(base>0);
  assert.equal(particle.material.depthWrite,false);
  assert.throws(()=>field.update(camera,state,null,'invalid'),RangeError);

  state.passage={spray:1,gust:0};
  field.update(camera,state,null,'high',{groundY:12});
  const withSpray=field.count;
  assert.ok(withSpray>base);
  assert.ok(withSpray<=attribute.count);
  assert.equal(particle.material.uniforms.surface.value.w,base);
  assert.equal(attribute.version,0,'spray reuses the static seed buffer');

  field.update(camera,state,null,'high');
  assert.equal(field.count,base,'spray requires a host ground height');
  assert.equal(attribute.version,0,'switching spray off never rewrites the seed buffer');
  field.attach(b);
  assert.equal(a.children.length,0);
  assert.equal(b.children[0],particle);
  const releases=[];
  particle.geometry.addEventListener('dispose',()=>releases.push('geometry'));
  particle.material.addEventListener('dispose',()=>releases.push('material'));
  field.dispose();field.dispose();
  assert.deepEqual(releases,['geometry','material']);
  assert.equal(b.children.length,0);
  assert.equal(field.count,0);
});

test('passage spray is clamped, restricted to ground-level rain, and leaves still use wind',async()=>{
  const field=await createSquall(renderer()),camera=new PerspectiveCamera(48,1,.1,2000),group=new Group();
  field.attach(group);
  const state=weather({rain:.65,passage:{spray:9,gust:NaN}});
  field.update(camera,state,null,'medium',{groundY:0});
  const particle=group.children[0],air=particle.material.uniforms;
  assert.equal(air.surface.value.x,1);
  assert.equal(air.surface.value.y,0);
  const rainCount=field.count;

  state.snow=.8;
  field.update(camera,state,null,'medium',{groundY:0});
  assert.equal(air.surface.value.x,0,'snow does not receive liquid spray');
  state.snow=0;state.rain=0;state.passage={gust:.75};
  field.update(camera,state,'autumn','medium');
  assert.ok(field.count>=246,'a passage gust can move leaves even below the background-wind threshold');
  assert.equal(air.surface.value.y,.75);
  assert.equal(air.storm.value.w,.75);
  state.wind=1.5;state.passage={gust:Infinity};
  field.update(camera,state,'autumn','medium');
  assert.equal(air.surface.value.y,0);
  assert.ok(rainCount>0);
  field.dispose();
});

test('native GPU adapter builds its squall material without a live device',async()=>{
  const field=await createSquall({isWebGPURenderer:true,domElement:{height:720}});
  const group=new Group(),camera=new PerspectiveCamera(52,16/9,.08,40000);
  field.attach(group);
  field.update(camera,weather({rain:.7,passage:{spray:.6,gust:.4}}),'autumn','low',{groundY:0});
  assert.ok(field.count>0);
  assert.equal(group.children[0].material.isNodeMaterial,true);
  field.dispose();
});

test('rejects missing renderers, scenes, cameras and weather states', async () => {
  await assert.rejects(() => createSquall(), TypeError);
  await assert.rejects(() => createSquall({}), TypeError);
  const field = await createSquall(renderer()), camera = new PerspectiveCamera(52, 16 / 9, .08, 40000);
  const group = new Group(), state = weather({ rain: .5 });
  field.attach(group);
  assert.throws(() => field.attach(null), TypeError);
  assert.throws(() => field.attach({}), TypeError);
  assert.throws(() => field.advect(state, -.01), RangeError);
  assert.throws(() => field.advect(state, NaN), RangeError);
  assert.throws(() => field.advect(null, .01), TypeError);
  assert.throws(() => field.advect({ windX: NaN, windZ: 0 }, .01), TypeError);
  assert.throws(() => field.update(null, state, null, 'low'), TypeError);
  assert.throws(() => field.update(camera, null, null, 'low'), TypeError);
  assert.throws(() => field.update(camera, weather({ rain: NaN }), null, 'low'), TypeError);
  assert.throws(() => field.update(camera, state, null, 'low', { height: 0 }), RangeError);
  assert.throws(() => field.update(camera, state, null, 'low', { height: NaN }), RangeError);
  field.update(camera, state, null, 'low');
  assert.ok(field.count > 0);
  assert.ok(field.advect(state, 0) === undefined);
  field.dispose();
});
