import {Scene,Mesh,Vector2} from 'three';
import {makeMaterials} from '../plant.js';
import {createLens} from '../lens.js';
import {Batch} from '../botany.js';
import {makeGrain} from '../grain.js';
import {canopyLight} from './canopy.js';
import {createLocalAir} from './air.js';
import {createSprig} from './sprig.js';
import {makeSun} from './sun.js';
import {woodlandFloor,floorAt} from './stand.js';
import {leaf,bead,shadeForest} from './light.js';

export async function createWoodland(scene,renderer,quality='high'){
  const group=new Scene(),particles=new Scene();
  group.name='Woodland';particles.name='Woodland precipitation';
  const makeMaterial=await makeMaterials(renderer);
  const sun=makeSun(renderer,group,makeMaterial,quality);
  const branches=new Batch();
  const {meshes,groundVisibility}=woodlandFloor(branches,quality);
  const u={...sun.u,patina:{value:makeGrain()},canopy:{value:canopyLight(meshes)},groundVisibility};
  const taps=quality==='high'?24:quality==='medium'?14:8;
  const lens=await createLens(renderer,context=>createLocalAir(context,u,taps));
  const subject=createSprig(group,branches,makeMaterial('chestnut',leaf,u),
    makeMaterial('rainPearl',bead,u,true),floorAt,quality);
  const shader=makeMaterial('woodland',shadeForest,u);
  meshes.push(branches.geometry());
  for(const geometry of meshes)group.add(new Mesh(geometry,shader));
  scene.add(group);

  function update(state,dt,theme){
    subject.update(state,dt);
    const drops=subject.shells.visible;
    subject.shells.visible=false;
    try{sun.update(state,theme)}
    finally{subject.shells.visible=drops}
  }
  const buffer=new Vector2();
  const lenses={leaf:{focus:.471,aperture:.0086,maxRadius:32,exposure:.0048},
    grove:{focus:1.46,aperture:.0044,maxRadius:10,exposure:.0093}};
  function optics(view){
    const settings=lenses[view];
    settings.height=renderer.getDrawingBufferSize(buffer).y;
    return settings;
  }
  function frame(camera,view='leaf',options={}){
    subject.sync();
    const spray=particles.children.some(group=>group.visible&&group.children.some(mesh=>mesh.visible));
    lens.render(scene,camera,{...lenses[view],particles:spray?particles:null,...options});
  }
  function position(camera,view='leaf'){
    lens.air.invalidate();
    if(view==='leaf'){
      camera.position.set(.007,1.383,0);
      camera.rotation.set(-.017,0,0,'YXZ');
    }else{
      camera.position.set(.296,.991,.793);
      camera.rotation.set(.046,.254,0,'YXZ');
    }
    fit(camera,view);
  }
  function fit(camera,view){
    camera.near=.023;
    camera.fov=view==='leaf'?Math.min(69,Math.max(24.5,29/camera.aspect)):camera.aspect<1?68:54;
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
  }
  function dispose(){
    group.removeFromParent();
    sun.dispose();u.patina.value.dispose();u.canopy.value.dispose();groundVisibility.value.dispose();lens.dispose();
    const materials=new Set();
    for(const obj of group.children){obj.geometry.dispose();materials.add(obj.material)}
    for(const material of materials)material.dispose();
  }
  const precipitation={scene:particles,seed:441,volume:{radius:6.3,above:4.15,below:1.7},
    dropDiameters:[.0011,.0032],rainDensity:quality==='high'?5:quality==='medium'?4:3,
    receiver:subject.sim,ringAt:()=>false};
  function reset(){
    subject.reset();
    sun.invalidate();
    lens.air.invalidate();
  }
  return {position,fit,frame,update,dispose,group,groundAt:floorAt,subject,sun,precipitation,reset,air:lens.air,optics,surface:lens.surface};
}
