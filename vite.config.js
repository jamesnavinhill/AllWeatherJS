import {defineConfig} from 'vite';

export default defineConfig({
  optimizeDeps:{
    include:['three','three/webgpu','three/tsl',
      ...['GLSLDecoder','WGSLEncoder','Transpiler'].map(name=>'three/addons/transpiler/'+name+'.js')]
  }
});
