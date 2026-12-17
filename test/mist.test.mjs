import test from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera,Scene,Vector4} from 'three';
import {createMistBanks,createWeather,createStormFront,writeStormUniforms,stormBendGLSL} from 'allweatherjs';

test('mist follows a seeded patch, skips rejected ground and holds while paused',()=>{
  const camera=new PerspectiveCamera(),scene=new Scene();
  const options={scene,seed:391,radius:180,count:64,groundAt:(x,z)=>x<0?null:z*.04};
  const a=createMistBanks(options),b=createMistBanks(options);
  assert.equal(scene.children.length,2);
  assert.ok(a.mesh.count>0&&a.mesh.count<64);
  assert.equal(a.mesh.visible,false);
  const state=createWeather().update(5);
  a.update(camera,state,.5);b.update(camera,state,.5);
  const matrices=a.mesh.instanceMatrix;
  assert.equal(a.mesh.visible,true);
  assert.equal(a.mesh.material.depthWrite,false);
  assert.deepEqual(matrices.array,b.mesh.instanceMatrix.array);
  const count=matrices.version;
  a.update(camera,state,.6);
  assert.equal(matrices.version,count);
  camera.rotation.y=.62;
  a.update(camera,state,.6);
  assert.equal(matrices.version,count+1);
  assert.notDeepEqual(matrices.array,b.mesh.instanceMatrix.array);
  assert.ok([...matrices.array].every(Number.isFinite));
  a.update(camera,state,0);
  assert.equal(a.mesh.visible,false);
  const releases=[];
  for(const item of [a.mesh,a.mesh.geometry,a.mesh.material,a.mesh.material.map]){
    item.addEventListener('dispose',()=>releases.push(item));
  }
  a.dispose();a.dispose();b.dispose();
  assert.equal(releases.length,4);
  assert.equal(scene.children.length,0);
});
test('a missing receiving surface leaves the patch hidden',()=>{
  const scene=new Scene(),camera=new PerspectiveCamera();
  assert.throws(()=>createMistBanks(),TypeError);
  assert.throws(()=>createMistBanks({scene,groundAt:()=>0,count:0}),RangeError);
  const mist=createMistBanks({scene,groundAt:()=>NaN});
  mist.update(camera,createWeather().state,1);
  assert.equal(mist.mesh.visible,false);
  mist.dispose();
});
test('the public bend inputs carry the same spatial origin and phase as CPU sampling',()=>{
  const axis=new Vector4(),timing=new Vector4();
  const front=createStormFront({seed:99,origin:{x:-242,z:107},direction:90,duration:60});
  const w=createWeather({stormFront:front,rainbow:.5});
  const state=w.update(16);
  assert.equal(state.rainbow,.5);
  assert.throws(()=>createWeather({rainbow:2}),RangeError);
  writeStormUniforms(state.passage,axis,timing);
  assert.equal(axis.x,1);assert.equal(axis.z,-242);assert.equal(axis.w,107);
  assert.equal(timing.x,8);assert.equal(timing.y,1);
  assert.ok(stormBendGLSL.includes('stormBend(vec2'));
  assert.equal(state.passage.elapsed,16);
  writeStormUniforms(null,axis,timing);
  assert.deepEqual([...axis,...timing],Array(8).fill(0));
});
