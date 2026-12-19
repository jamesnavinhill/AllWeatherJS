// Render the directed-strike example to PNG files and compare a direct jump
// with the full run.  node tools/strikes.mjs [--frames=15,16,57] [--out=dir]
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {launchChromium} from './chromium.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const option=Object.fromEntries(process.argv.slice(2).map(arg=>arg.replace(/^--/,'').split('=')));
const out=option.out??join(root,'test-results/strikes');
const width=Number(option.width??1920),height=Number(option.height??1080);
await mkdir(out,{recursive:true});
const server=await createServer({root,server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
try{
  await server.listen();
  browser=await launchChromium({args:['--force_high_performance_gpu']});
  const errors=[];
  async function open(){
    const page=await browser.newPage({viewport:{width,height}});
    page.setDefaultTimeout(120000);
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text())});
    await page.goto(server.resolvedUrls.local[0]+`examples/directed-strikes.html?film&width=${width}&height=${height}`);
    await page.waitForFunction(()=>globalThis.directedStrikes).catch(error=>{throw new Error(errors.join('\n')||error.message)});
    return page;
  }
  // Read a pixel inside the timed section so queued GPU work is included.
  const shoot=(page,frame)=>page.evaluate(index=>{
    const {render,fps,renderer}=globalThis.directedStrikes,gl=renderer.getContext();
    const start=performance.now();
    render(index/fps);
    const {width,height}=renderer.domElement;
    const pixels=new Uint8Array(4*width*height);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const seconds=(performance.now()-start)/1000;
    return crypto.subtle.digest('SHA-256',pixels).then(hash=>({seconds,
      hash:[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join(''),
      png:renderer.domElement.toDataURL('image/png').split(',')[1]}));
  },frame);
  const page=await open();
  console.log(await page.evaluate(()=>{
    const gl=globalThis.directedStrikes.renderer.getContext();
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
  }));
  const list=option.frames?option.frames.split(',').map(Number):Array.from({length:90},(_,i)=>i);
  const hashes=new Map();
  let total=0,slowest=0;
  for(const frame of list){
    const shot=await shoot(page,frame);
    hashes.set(frame,shot.hash);
    total+=shot.seconds;slowest=Math.max(slowest,shot.seconds);
    await writeFile(join(out,`frame_${String(frame).padStart(4,'0')}.png`),Buffer.from(shot.png,'base64'));
  }
  console.log(`${list.length} frames at ${width}x${height}, ${(total/list.length).toFixed(3)} s each, slowest ${slowest.toFixed(3)} s`);
  await page.close();
  const probe=Number(option.jump??60);
  if(hashes.has(probe)){
    const fresh=await open(),shot=await shoot(fresh,probe);
    const same=shot.hash===hashes.get(probe);
    console.log(`frame ${probe} after a direct jump: ${same?'identical':'DIFFERENT'} (${createHash('sha256').update(shot.hash).digest('hex').slice(0,12)})`);
    if(!same){
      process.exitCode=1;
      await writeFile(join(out,'jump.png'),Buffer.from(shot.png,'base64'));
    }
  }
  if(errors.length)throw new Error(errors.join('\n'));
}finally{
  await browser?.close();
  await server.close();
}
