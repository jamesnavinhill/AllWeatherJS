import {
  BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, Vector2, Vector3, Vector4
} from 'three';
import {glassShader} from './glass-optics.js';

// Port of the Glas-Kit pane to the scene's existing linear-light compositor.
// Only the rectangles under the controls get shaded. Both backends sample
// the current scene texture directly, with no second renderer or readback.
export async function createGlass(renderer,panes,change){
  const native=renderer.isWebGPURenderer;
  const factory=native?(await import('./lens-gpu.js')).gpuMaterial:null;
  const nodes=[...panes];
  const geometry=new BufferGeometry();
  const positions=new Float32BufferAttribute(new Float32Array(nodes.length*12),3);
  const coords=new Float32BufferAttribute(new Float32Array(nodes.length*8),2);
  const boxes=new Float32BufferAttribute(new Float32Array(nodes.length*16),4);
  const edges=new Float32BufferAttribute(new Float32Array(nodes.length*16),4);
  geometry.setAttribute('position',positions);
  geometry.setAttribute('uv',coords);
  geometry.setAttribute('glassBox',boxes);
  geometry.setAttribute('glassEdge',edges);
  geometry.setIndex(nodes.flatMap((_,i)=>[0,2,1,2,3,1].map(x=>4*i+x)));
  const screenSize=new Vector4(),lamp=new Vector4(),shine=new Vector3(),climate=new Vector4();
  const ray=new Vector3(),press=new Vector4(),wave=new Vector2();
  const uniforms=Object.fromEntries(Object.entries({screenSize,lamp,shine,climate,press,wave})
    .map(([k,value])=>[k,{value}]));
  const quiet=matchMedia('(prefers-reduced-motion: reduce)');
  let surface,mesh,measure=true,ice,wet=0,age=10,elapsed=0,down,rain,snow;
  function refresh(){measure=true;change()}
  function layout(){
    const canvas=renderer.domElement.getBoundingClientRect();
    const w=canvas.width||1,h=canvas.height||1,dpr=renderer.getPixelRatio();
    screenSize.set(w,h,dpr,native?1:0);
    let count=0;
    for(const [i,el] of nodes.entries()){
      const rect=el.getBoundingClientRect();
      const x=rect.left-canvas.left,y=rect.top-canvas.top,{width,height}=rect;
      if(width<1||height<1)continue;
      const r=Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius),width*.5,height*.5);
      const dock=el.classList.contains('deck');
      const shaped=dock&&matchMedia('(min-width: 653px), (min-width: 556px) and (max-height: 480px)').matches;
      const active=el.classList.contains('moment')&&el.getAttribute('aria-pressed')==='true';
      for(let j=0;j<4;j++){
        const at=count*4+j;
        const u=(x-.8+(j%2)*(width+1.6))/w,v=1-(y-.8+(j>>1)*(height+1.6))/h;
        positions.setXYZ(at,u*2-1,v*2-1,0);
        coords.setXY(at,u,v);
        boxes.setXYZW(at,x+width*.5,y+height*.5,width*.5,height*.5);
        edges.setXYZW(at,r,active?1:0,i*31.7,shaped?1:dock?2:el.id==='play'?3:0);
      }
      count++;
    }
    geometry.setDrawRange(0,count*6);
    for(const attr of Object.values(geometry.attributes))attr.needsUpdate=true;
    measure=false;
  }
  function detach(){
    if(mesh){mesh.removeFromParent();mesh.material.dispose();mesh=undefined}
  }
  function attach(next){
    if(surface===next){refresh();return}
    const refs={...uniforms,backdrop:{value:next.image}};
    const material=factory?factory({...refs,pane:{attribute:'glassBox'},bevel:{attribute:'glassEdge'}},
      glassShader,'glass'):new ShaderMaterial({
      uniforms:refs,vertexShader:`
        attribute vec4 glassBox,glassEdge;
        varying vec4 pane,bevel;
        varying vec2 uvSky;
        void main(){
          pane=glassBox;bevel=glassEdge;uvSky=uv;
          gl_Position=vec4(position.xy,0.,1.);
        }`,
      fragmentShader:glassShader.replace('uniform vec4 pane,bevel;', 'varying vec4 pane,bevel;')
    });
    detach();
    material.name='Weather glass';
    material.transparent=true;material.forceSinglePass=true;
    material.depthTest=material.depthWrite=false;
    mesh=new Mesh(geometry,material);
    mesh.frustumCulled=false;
    mesh.renderOrder=10;
    surface=next;
    surface.scene.add(mesh);
    document.body.classList.add('refracted');
    refresh();
  }

  // Time, ice and liquid persist across season cuts. A paused or reduced-
  // motion scene jumps to equilibrium and never schedules a second clock.
  function reset(){ice=undefined;wet=elapsed=0;age=10;down=undefined}
  function update(s,camera,dt,playing){
    if(measure)layout();
    camera.updateMatrixWorld();
    ray.copy(s.night>.7?s.moon:s.sun).transformDirection(camera.matrixWorldInverse);
    const p=camera.projectionMatrix.elements;
    const dx=.5*ray.x*p[0]/Math.max(.4,-ray.z),dy=-.5*ray.y*p[5]/Math.max(.4,-ray.z);
    const strength=s.sunlight*.88+.14*s.moonlight;
    lamp.set(.5+Math.max(-1,Math.min(1,dx)),.5+Math.max(-1,Math.min(1,dy)),strength,s.charge);
    shine.set(1-.51*s.night,1-.28*s.sunset-.33*s.night,1-.62*s.sunset);
    const snap=quiet.matches||ice===undefined||(!playing&&(s.rain!==rain||s.snow!==snow));
    rain=s.rain;snow=s.snow;
    const cold=Math.min(1,.54*s.snow+.77*s.snowCover*Math.min(1,s.snow*6));
    const prior=ice;
    ice=snap?cold:ice+(cold-ice)*-Math.expm1(-dt*(cold>ice?1.32:1.04+s.sunlight*.36));
    const melt=Math.max(0,(prior??ice)-ice);
    const water=s.rain*(1-.85*ice);
    wet=snap?water:Math.min(1,wet+(water-wet)*-Math.expm1(-dt*(water>wet?2.45:.52+.62*s.sunlight))+melt*1.9);
    elapsed+=quiet.matches?0:dt;
    climate.set(ice,wet,elapsed%240,s.windX);
    age+=dt;
    if(snap||!playing){age=10;down=undefined}
    press.z=down===undefined?0:1;
    wave.set(340*age,Math.max(0,1-age*1.86));
  }
  function touch(e){
    if(quiet.matches||!e.target.closest?.('.pane')||e.button!==0)return;
    press.set(e.clientX,e.clientY,1,0);
    down=e.pointerId;age=10;
  }
  function release(e){
    if(down!==undefined&&e.pointerId===down){
      age=e.type==='pointerup'?0:10;down=undefined;
    }
  }
  const ro=new ResizeObserver(refresh);
  ro.observe(renderer.domElement);
  const mo=new MutationObserver(refresh);
  for(const el of nodes){
    ro.observe(el);
    if(el.classList.contains('moment'))mo.observe(el,{attributes:true,attributeFilter:['aria-pressed']});
  }
  addEventListener('pointerdown',touch);
  addEventListener('pointerup',release);
  addEventListener('pointercancel',release);
  function dispose(){
    ro.disconnect();mo.disconnect();
    removeEventListener('pointerdown',touch);
    removeEventListener('pointerup',release);
    removeEventListener('pointercancel',release);
    detach();geometry.dispose();
    document.body.classList.remove('refracted');
  }
  return {update,attach,refresh,dispose,reset,climate};
}
