import {
  HalfFloatType, Mesh, OrthographicCamera, PlaneGeometry, RenderTarget,
  Scene, ShaderMaterial, Vector2, Vector4, Vector3, Matrix3
} from 'three';

// Colour timing for the illustrated seasons. Work from linear radiance so a
// silver cloud edge and a patch of open sky keep their different exposures.
// A custom link without a season bypasses the grade.
const shader=/*glsl*/`
varying vec2 uvSky;
uniform sampler2D plate;
uniform vec2 flip,texel;
uniform vec4 calendar;
uniform vec4 shimmer;
uniform mat3 toRay;
uniform vec3 sunlight;
vec3 develop(vec3 rgb,vec3 ray){
  float key=calendar.x;
  float dusk=calendar.y;
  float front=calendar.z;
  float day=1.-calendar.w;
  float mu=max(0.,dot(ray,sunlight));
  float luma=dot(rgb,vec3(.22,.69,.09));
  float warm=max(0.,rgb.r-.71*rgb.b);
  vec3 colour=rgb;
  if(key==2.){
    float gold=dusk*day*(1.-.84*front);
    float bright=smoothstep(.15,.83,luma);
    vec3 neutral=mix(vec3(luma),rgb,.74);
    vec3 shade=neutral*vec3(.56,.51,.6);
    vec3 brass=rgb*vec3(1.58,1.02,.37);
    vec3 lit=mix(shade,brass,smoothstep(.028,.337,warm+.31*luma));
    float glow=pow(mu,18.)*(.46+1.94*bright);
    lit+=vec3(1.,.352,.027)*glow*(.087*luma+warm*1.38);
    lit+=vec3(.42,.17,.025)*warm*warm;
    colour=mix(rgb,lit,gold);
  }else if(key==3.){
    float sunset=dusk*(1.-front*.38);
    float afterglow=pow(mu,11.)+max(0.,1.-abs(ray.y)*5.)*.36;
    float horizon=exp(-abs(ray.y-.067)*6.);
    vec3 blue=rgb*vec3(.36,.563,.81);
    vec3 ice=vec3(.051,.091,.171)*luma;
    vec3 polar=blue+ice+vec3(1.94,.497,.26)*warm*(.81+afterglow);
    polar+=vec3(.35,.076,.065)*max(0.,luma-.09)*horizon*afterglow;
    colour=mix(rgb*vec3(.84,.9,1.14),polar,sunset);
  }else if(key==1.){
    vec3 mint=mix(vec3(luma),rgb,.97)*vec3(1.05,1.22,.93);
    float silk=pow(mu,6.)*smoothstep(.0,.58,luma);
    float pollen=pow(mu,29.)*(1.-front*.8);
    colour=mix(rgb,mint+vec3(.3,.159,.079)*silk+vec3(.086,.042,.016)*pollen,day);
  }else{
    vec3 azure=mix(vec3(luma),rgb,1.13);
    colour=mix(rgb,azure*vec3(1.1,1.25,1.17),day*(1.-.68*front));
  }
  return max(colour,vec3(0.));
}
void main(){
  vec2 p=vec2(uvSky.x,flip.x+flip.y*uvSky.y);
  vec3 ray=normalize(toRay*vec3(uvSky*2.-1.,1.));
  if(shimmer.y>.001){
    // Narrow layers of rising warm air displace distant silhouettes
    // most at grazing angles. The UI is composited afterwards.
    float lift=ray.y*280.-shimmer.x*4.9;
    float lane=ray.x*115.+ray.z*76.;
    float plume=sin(lane+sin(lift*.47))+.6*sin(2.31*lane-.44*lift);
    float fade=1.-smoothstep(.0,.187,abs(ray.y+.042));
    p+=vec2(.00039*plume,.00135*sin(lift+plume*1.76))*fade*shimmer.y;
  }
  vec3 rgb=texture2D(plate,p).rgb;
  if(calendar.x>=0.)rgb=develop(rgb,ray);
  if(shimmer.z>.001){
    float dusk=exp(-abs(ray.y-.025)*6.1);
    float openSky=smoothstep(-.088,.167,ray.y);
    vec3 lastLight=mix(vec3(.025,.051,.15),vec3(.11,.072,.149),dusk);
    rgb+=shimmer.z*lastLight*(.12+.79*openSky)*(.26+.82*dusk);
  }
  if(shimmer.w>.001){
    float glow=smoothstep(.13,.74,dot(rgb,vec3(.22,.69,.09)));
    rgb*=mix(vec3(1.),mix(vec3(.89,.97,1.14),vec3(1.13,1.02,.91),glow),shimmer.w);
  }
  vec2 xy=uvSky-.5;
  float vignette=1.-step(0.,calendar.x)*.24*dot(xy,xy);
  gl_FragColor=vec4(rgb*vignette,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function seasonLight(renderer,factory){
  const scene=new Scene(),eye=new OrthographicCamera(-1,1,1,-1,0,1);
  const target=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:true});
  const native=renderer.isWebGPURenderer,flip=native?new Vector2(1,-1):new Vector2(0,1);
  const size=new Vector2(),calendar=new Vector4(),toRay=new Matrix3(),screen=new Matrix3();
  const sunlight=new Vector3(),texel=new Vector2();
  const shimmer=new Vector4();
  const uniforms=Object.fromEntries(Object.entries({plate:target.texture,flip,calendar,toRay,sunlight,texel,shimmer})
    .map(([k,value])=>[k,{value}]));
  const material=native?factory(uniforms,shader,'season'):new ShaderMaterial({
    uniforms,fragmentShader:shader,
    vertexShader:'varying vec2 uvSky;void main(){uvSky=uv;gl_Position=vec4(position.xy,0.,1.);}'
  });
  material.depthTest=material.depthWrite=false;
  material.name='Seasons · colour';
  const quad=new Mesh(new PlaneGeometry(2,2),material);
  scene.add(quad);
  function render(world,camera,s,theme){
    renderer.getDrawingBufferSize(size);
    target.setSize(size.x,size.y);texel.set(1/size.x,1/size.y);
    calendar.set(theme?s.season:-1,s.sunset,Math.max(s.rain,s.charge*.73),s.night);
    shimmer.set(s.time%4096,theme==='summer'?s.sunlight*(1-s.rain):0,
      theme==='blue'?s.night:0,theme==='after'?s.sunlight:0);
    sunlight.copy(s.sun);
    const p=camera.projectionMatrix.elements;
    toRay.setFromMatrix4(camera.matrixWorld).multiply(screen.set(1/p[0],0,p[8]/p[0],0,1/p[5],p[9]/p[5],0,0,-1));
    const dst=renderer.getRenderTarget();
    try{renderer.setRenderTarget(target);renderer.render(world,camera)}
    finally{renderer.setRenderTarget(dst)}
    renderer.render(scene,eye);
  }
  function dispose(){target.dispose();material.dispose();quad.geometry.dispose()}
  return {render,dispose,surface:{scene,image:target.texture}};
}
