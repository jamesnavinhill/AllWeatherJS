// End-to-end controls and rendering checks. Run against Vite or the
// production build. No WebGPU emulation or GL substitution in a native run.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createServer,preview} from 'vite';

const flags=new Set(process.argv.slice(2));
const root=fileURLToPath(new URL('../',import.meta.url));
const production=flags.has('--preview'),gpu=flags.has('--webgpu');
const renderer=gpu?'webgpu':'webgl';
const local={host:'127.0.0.1',port:0};
const server=production
  ?await preview({root,preview:local,logLevel:'error'})
  :await createServer({root,server:local,logLevel:'error'});
let browser;
try{
  if(!production)await server.listen();
  const url=server.resolvedUrls.local[0]+'?renderer='+renderer+'&quality=low';
  const args=[];
  if(gpu){
    args.push('--enable-unsafe-webgpu');
    if(process.platform==='linux')args.push('--enable-features=Vulkan');
  }
  if(flags.has('--software')){
    args.push('--enable-unsafe-swiftshader','--use-angle=swiftshader');
    if(gpu)args.push('--use-vulkan=swiftshader','--disable-vulkan-surface');
  }
  browser=await chromium.launch({args});
  const page=await browser.newPage({viewport:{width:1056,height:624},deviceScaleFactor:.625,reducedMotion:'reduce'});
  page.setDefaultTimeout(75000);
  const errors=[],warnings=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error')errors.push(message.text());
    if(message.type()==='warning')warnings.push(message.text());
  });
  page.on('response',response=>{
    if(response.status()>=400)errors.push(response.status()+' '+response.url());
  });
  const control=id=>page.locator('#'+id);
  const click=id=>control(id).click();
  const input=(id,value)=>control(id).evaluate((el,n)=>{
    el.value=n;el.dispatchEvent(new Event('input',{bubbles:true}));
  },String(value));
  const attr=(id,name)=>control(id).getAttribute(name);
  const text=id=>control(id).textContent();
  const idle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const shot=async()=>{
    await idle();
    return page.screenshot({clip:{x:52,y:78,width:512,height:274}});
  };
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#sky[data-ready]')||
    document.querySelector('#status').textContent.startsWith('Could not'));
  assert.equal(await attr('sky','data-renderer'),renderer);
  assert.equal(await attr('sky','data-ready'),'true',await text('status'));
  assert.equal(await attr('play','aria-pressed'),'false');
  assert.equal(await text('hour-value'),'17:40');
  assert.equal(await control('preset').inputValue(),'fair');
  assert.equal(await control('quality').inputValue(),'low');
  assert.ok(await control('panel').isVisible());
  assert.equal(await page.locator('header a').getAttribute('href'),'https://github.com/maxliebscher/AllWeatherJS');
  const first=await shot();
  assert.ok(first.length>5000,'No detail rendered in the sky');
  assert.deepEqual(await shot(),first,'A paused sky should be still');
  await input('hour',1357);
  assert.equal(await text('hour-value'),'22:37');
  const dark=await shot();
  assert.ok(!first.equals(dark),'Changing solar time should change the view');
  await click('reset');
  await page.mouse.move(165,178);await page.mouse.down();
  await page.mouse.move(354,219,{steps:2});await page.mouse.up();
  assert.ok(!first.equals(await shot()),'The camera did not move');
  await control('sky').press('Home');
  await idle();
  assert.equal(await text('hour-value'),'17:40');
  await control('sky').press('ArrowUp');
  assert.ok(!first.equals(await shot()),'Keyboard camera control did not move');
  for(const name of ['clear','fog','rain','storm','snow']){
    await control('preset').selectOption(name);
    await idle();
    assert.equal(await text('phase'),name==='snow'?'Snow':'Rain');
  }
  assert.equal(await text('rain-value'),'90%');
  for(const [id,value,expected] of [
    ['rain',31,'31%'],['clouds',66,'66%'],['speed',8.4,'8.4 m/s'],['fog',28,'28%']
  ]){
    await input(id,value);
    assert.equal(await text(id+'-value'),expected);
    assert.equal(await control('preset').inputValue(),'custom');
  }
  await control('quality').selectOption('medium');await idle();
  await click('reset');
  assert.equal(await control('quality').inputValue(),'low');
  assert.equal(await text('phase'),'Rain');
  for(const label of ['2×','4×','0.5×','1×']){
    await click('rate');
    assert.equal(await text('rate'),label);
  }
  await click('sound');
  await page.waitForFunction(()=>!document.querySelector('#sound').disabled);
  assert.equal(await attr('sound','aria-pressed'),'true');
  await control('sky').press('Space');
  assert.equal(await attr('play','aria-pressed'),'true');
  await idle();await click('play');
  assert.equal(await attr('play','aria-pressed'),'false');
  await click('sound');
  assert.equal(await attr('sound','aria-pressed'),'false');

  for(const [width,height] of [[390,844],[320,568],[812,375]]){
    await page.setViewportSize({width,height});await idle();
    assert.ok(await control('open').isVisible());
    await click('open');
    assert.ok(await control('panel').isVisible());
    assert.equal(await attr('open','aria-expanded'),'true');
    const boxes=await page.evaluate(()=>['panel','clock'].map(id=>{
      const r=document.getElementById(id).getBoundingClientRect();
      return {x:r.x,y:r.y,right:r.right,bottom:r.bottom};
    }));
    for(const box of boxes)assert.ok(box.x>=0&&box.y>=0&&box.right<=width+.01&&box.bottom<=height+.01,JSON.stringify(box));
    assert.ok(boxes[0].bottom<=boxes[1].y);
    await control('preset').selectOption('cloudy');
    await page.keyboard.press('Escape');
    assert.equal(await attr('open','aria-expanded'),'false');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'open');
    await click('open');await click('close');
    assert.ok(!await control('panel').isVisible());
  }
  await page.setViewportSize({width:1056,height:624});await idle();
  assert.ok(await control('panel').isVisible());
  assert.deepEqual(errors,[]);
  assert.deepEqual(warnings.filter(s=>/validation|shader error|device lost|context lost|uncaptured/i.test(s)),[]);
  console.log('PASS',renderer,production?'production':'development','playback, light, presets, audio, input, 4 viewports');
  if(warnings.length)console.log('Browser warnings',Array.from(new Set(warnings)).map(s=>s.slice(0,200)));
}finally{
  await browser?.close();
  await server.close();
}
