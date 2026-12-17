import {ShaderMaterial,DoubleSide} from 'three';

export const inputs=/* glsl */`
varying vec3 site,orientation;
varying vec2 chart;
varying vec4 tissue,ink;
`;

const dropVertex=/* glsl */`
 attribute vec4 centre,axis;
 void transform(inout vec3 p,inout vec3 n){
   vec3 v=axis.xyz;
   // A pinned drop tapers towards the blade. Differentiate the profile
   // so its reflection follows the neck as the contact line stretches.
   float t=dot(p,v);
   float width=1.-bio.z*t*(.24+.16*t);
   float slope=bio.z*(.24+.32*t);
   p=centre.xyz+centre.w*(p*width+v*t*(axis.w-width));
   n=n+v*((t*width+(1.-t*t)*slope)/axis.w-t);
 }
`;
const plantVertex=/* glsl */`
 uniform vec4 breeze;
 void transform(inout vec3 p,inout vec3 n){
   float phase=dot(p,vec3(.69,.45,.87))+breeze.x*1.72;
   float swing=.66*sin(phase)+.34*sin(2.34*phase+p.z);
   vec2 drift=breeze.yz*bio.w;
   p.xz+=swing*drift;
   p.y+=.31*drift.x*sin(phase*1.26);
 }
`;
export async function makeMaterials(renderer){
  if(renderer.isWebGPURenderer)return (await import('./plant-gpu.js')).makeMaterialGPU;
  return function makeGL(name,fragment,u,drop=false){
    return new ShaderMaterial({
      name,side:DoubleSide,uniforms:u,
      vertexShader:inputs+`
        attribute vec4 bio,dye;
        ${drop?dropVertex:plantVertex}
        void main(){
          vec3 point=position;
          vec3 norm=normal;
          transform(point,norm);
          site=point;
          orientation=norm;
          chart=uv;
          tissue=bio;
          ink=dye;
          gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
        }
      `,
      fragmentShader:inputs+'\n'+fragment.replace(/\beyePoint\b/g,'cameraPosition')
        .replace('uniform vec3 cameraPosition;','')
        .replace('uniform vec2 pixelUV;','varying vec2 dummyUV;')
        .replace(/\bpixelUV\b/g,'gl_FragCoord.xy')+
        '\n'
    });
  };
}
