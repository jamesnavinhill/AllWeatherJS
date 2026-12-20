import {defineConfig} from 'vite';

export default defineConfig({
  build:{
    rolldownOptions:{
      input:['index.html','examples/tornado.html','examples/directed-strikes.html']
    }
  },
  optimizeDeps:{
    include:['three','three/webgpu','three/tsl',
      ...['GLSLDecoder','WGSLEncoder','Transpiler'].map(name=>'three/addons/transpiler/'+name+'.js')]
  }
});
