// End-to-end controls and rendering checks. Run against Vite or the
// production build. No WebGPU emulation or GL substitution in a native run.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {launchChromium} from './chromium.mjs';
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
  browser=await launchChromium({gpu,software:flags.has('--software')});
  const page=await browser.newPage({viewport:{width:1056,height:624},deviceScaleFactor:.625,reducedMotion:'reduce'});
  page.setDefaultTimeout(75000);
  const errors=[],warnings=[],modules=[];
  page.on('request',req=>{if(req.resourceType()==='script')modules.push(new URL(req.url()).pathname)});
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error')errors.push(message.text());
    if(message.type()==='warning')warnings.push(message.text());
  });
  page.on('response',response=>{
    if(response.status()>=400)errors.push(response.status()+' '+response.url());
  });
  const control=id=>page.locator('#'+id);
  const group=id=>control(id);
  const button=(id,value)=>group(id).locator(`button[data-value="${value}"]`);
  const click=id=>control(id).click();
  const text=id=>control(id).textContent();
  const attr=(id,name)=>control(id).getAttribute(name);
  const active=async id=>{
    const selected=group(id).locator('button[aria-pressed="true"]');
    return await selected.count()?selected.first().getAttribute('data-value'):null;
  };
  const choose=async(id,value)=>{
    await button(id,value).click();
    await page.waitForFunction(({id,value})=>{
      const el=document.getElementById(id);
      return el?.dataset.value===value&&
        el.querySelector('button[aria-pressed="true"]')?.dataset.value===value;
    },{id,value},{timeout:20000});
  };
  const input=async(id,value)=>{
    await control(id).evaluate((el,n)=>{
      el.value=n;
      el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));
    },String(value));
  };
  const idle=()=>page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  const shot=async()=>{
    await page.mouse.move(1054,622);
    await idle();
    return page.screenshot({clip:{x:52,y:78,width:512,height:274},animations:'disabled'});
  };
  const waitView=view=>page.waitForFunction(value=>{
    const sky=document.getElementById('sky');
    return sky.dataset.view===value&&sky.dataset.ready&&!sky.hasAttribute('aria-busy');
  },view,{timeout:75000});
  const selectView=async view=>{await choose('view',view);await waitView(view)};
  const openPanel=async()=>{
    if(!(await control('panel').isVisible())){
      await click('open');
      await page.waitForFunction(()=>!document.getElementById('panel').hidden,null,{timeout:15000});
    }
  };
  const closePanel=async()=>{
    if(await control('panel').isVisible()){
      await click('close');
      await page.waitForFunction(()=>document.getElementById('panel').hidden,null,{timeout:15000});
    }
  };
  const reset=async view=>{
    await click('reset');
    await waitView(view);
    await idle();
  };
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#sky[data-ready]')||
    document.querySelector('#status').textContent.startsWith('Could not'),null,{timeout:75000});
  const defaultTime=await text('hour-value');
  assert.equal(await text('wind-now'),'7.6');
  assert.ok(await control('hour').evaluate(el=>el.getBoundingClientRect().width>100));
  const dialFits=()=>page.locator('.deck').evaluate(deck=>{
    const play=deck.querySelector('#play').getBoundingClientRect(),body=deck.getBoundingClientRect();
    const first=Math.min(...['#moments','#view'].map(id=>deck.querySelector(id).getBoundingClientRect().left));
    return Math.abs(play.x+.5*play.width-body.x-.5*body.height)<1 &&
      first-play.right>24 && first-body.left-body.height>=7;
  });
  assert.ok(await dialFits(),'Round transport is off centre or lacks clearance');

  // The valley starts in autumn. The three groups expose pressed buttons.
  assert.equal(await page.url(),url);
  assert.equal(await page.title(),'AllWeatherJS');
  assert.equal(await attr('sky','data-renderer'),renderer);
  assert.equal(await attr('sky','data-ready'),'true',await text('status'));
  assert.equal(await attr('play','aria-pressed'),'false');
  assert.match(defaultTime,/^(?:[01]\d|2[0-3]):[0-5]\d$/,'Default solar time should be valid');
  assert.equal(await active('view'),'valley');
  assert.equal(await active('moments'),'autumn');
  assert.equal(await active('preset'),null,'The curated autumn scene should not select a generic preset');
  assert.equal(await active('quality'),'low');
  assert.ok(Number.parseFloat(await text('clouds-value'))>=0&&Number.parseFloat(await text('clouds-value'))<=100);
  assert.ok(Number.parseFloat(await text('speed-value'))>=0&&Number.parseFloat(await text('speed-value'))<=36);
  assert.equal(await attr('speed','max'),'36');
  assert.equal(await page.locator('select').count(),0,'The button interface must not retain native select controls');
  assert.equal(await group('view').locator('button').count(),3);
  assert.equal(await group('moments').locator('button').count(),6);
  assert.equal(await group('quality').locator('button').count(),3);
  assert.equal(await group('preset').locator('button').count(),8);
  assert.equal(await control('panel').isVisible(),false);
  assert.ok(await control('open').isVisible());
  assert.ok(await control('sound').isVisible());

  const first=await shot();
  assert.ok(first.length>5000,'No detail rendered in the sky');
  assert.ok((await shot()).equals(first),'A paused sky should be still');
  await input('hour',1357);
  assert.equal(await text('hour-value'),'22:37');
  const dark=await shot();
  assert.ok(!first.equals(dark),'Changing solar time should change the view');
  await reset('valley');
  assert.equal(await text('hour-value'),defaultTime);
  assert.equal(await active('moments'),'autumn');
  assert.ok((await shot()).equals(first),'Reset should restore the default valley autumn frame');

  const box=await control('sky').boundingBox();
  const x=box.x+box.width*.3,y=box.y+box.height*.35;
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+189,y+41,{steps:2});await page.mouse.up();
  assert.ok(!first.equals(await shot()),'The camera did not move');
  await control('sky').press('Home');
  await waitView('valley');await idle();
  assert.equal(await text('hour-value'),defaultTime);
  await control('sky').press('ArrowUp');
  assert.ok(!first.equals(await shot()),'Keyboard camera control did not move');

  // Weather presets and sliders remain live controls inside the panel.
  await openPanel();
  for(const name of ['clear','fog','rain','storm','snow']){
    await choose('preset',name);
    await idle();
    assert.equal(await active('preset'),name);
    assert.equal(await text('phase'),name==='snow'?'Snow':'Rain');
  }
  const presetSnow=Number.parseFloat(await text('rain-value'));
  assert.ok(presetSnow>=0&&presetSnow<=100,'Snow preset should expose a valid precipitation amount');
  for(const [id,value,expected] of [
    ['rain',31,'31%'],['clouds',66,'66%'],['speed',8.4,'8.4 m/s'],['fog',28,'28%']
  ]){
    await input(id,value);
    assert.equal(await text(id+'-value'),expected);
  }
  assert.equal(await active('preset'),null,'Edited weather should clear the preset state');
  assert.equal(await active('moments'),null,'Edited weather should clear the curated moment state');
  await choose('quality','medium');await idle();
  assert.equal(await active('quality'),'medium');
  await closePanel();
  await reset('valley');
  assert.equal(await active('quality'),'low');
  assert.equal(await active('moments'),'autumn');
  for(const label of ['2×','4×','0.5×','1×']){
    await click('rate');
    assert.equal(await text('rate'),label);
  }
  await click('sound');
  await page.waitForFunction(()=>!document.querySelector('#sound').disabled,null,{timeout:15000});
  assert.equal(await attr('sound','aria-pressed'),'true');
  await control('sky').press('Space');
  assert.equal(await attr('play','aria-pressed'),'true');
  await idle();await click('play');
  assert.equal(await attr('play','aria-pressed'),'false');
  await click('sound');
  assert.equal(await attr('sound','aria-pressed'),'false');

  // Navigation and seasonal buttons use the same pressed-state contract.
  let previousMoment,previousMomentFrame;
  for(const season of ['summer','autumn','winter','spring','after','blue']){
    await choose('moments',season);
    assert.equal(await active('moments'),season);
    assert.match(await text('hour-value'),/^(?:[01]\d|2[0-3]):[0-5]\d$/,'Moment time should be valid');
    const frame=await shot();
    assert.ok(frame.length>5000,'Moment should render a full scene');
    if(previousMoment)assert.ok(!frame.equals(previousMomentFrame),'Changing a seasonal moment should change the view');
    previousMoment=season;previousMomentFrame=frame;
  }
  assert.equal(await active('banks'),'seasons');
  assert.equal(await page.locator('.library #programs #banks button[aria-controls="moments"]').count(),2);
  assert.equal(await page.locator('.library #programs > #front').count(),1);
  await click('skies');
  assert.equal(await active('banks'),'skies');
  assert.equal(await active('moments'),'rays');
  assert.equal(await group('moments').locator('button').count(),6);
  for(const sky of ['drift','shelf','rays','veil','prism','embers']){
    await choose('moments',sky);
    const params=new URL(page.url()).searchParams;
    assert.equal(params.get('sky'),sky);
    assert.equal(params.has('season'),false);
    const frame=await shot();
    assert.ok(frame.length>5000&&!frame.equals(previousMomentFrame),'Expected a new sky for '+sky);
    previousMomentFrame=frame;
  }
  await choose('moments','prism');
  await openPanel();
  assert.equal(await text('phase'),'Shower');
  const wet=await shot();
  await input('rain',0);
  assert.ok(!(await shot()).equals(wet),'Clearing the shower should also remove the bow');
  await closePanel();
  await click('seasons');
  assert.equal(await active('banks'),'seasons');
  assert.equal(await active('moments'),'blue');
  assert.ok(!new URL(page.url()).searchParams.has('sky'));
  await click('skies');
  assert.equal(await active('moments'),'prism');
  await click('skies');
  assert.equal(await active('moments'),'prism','The active switch must not restart the weather');
  await click('front');
  assert.equal(await active('banks'),'seasons');
  assert.equal(await attr('front','aria-pressed'),'true');
  assert.equal(await active('moments'),'autumn');
  await click('play');
  assert.ok(new URL(page.url()).searchParams.has('front'));
  await click('front');
  assert.equal(await attr('front','aria-pressed'),'false');
  assert.ok(!new URL(page.url()).searchParams.has('front'));
  await reset('valley');
  await choose('moments','winter');
  await openPanel();
  await input('speed',29);
  assert.equal(new URL(page.url()).searchParams.get('speed'),'29');
  assert.equal(new URL(page.url()).searchParams.has('snow'),false,'Wind edits should preserve existing ground snow');
  await input('rain',0);
  const bare=await shot();
  await input('rain',100);
  assert.equal(new URL(page.url()).searchParams.get('snow'),'100');
  assert.equal(await text('rain-value'),'100%');
  assert.ok(!bare.equals(await shot()),'Scrubbing snow while paused should change the view');
  await choose('preset','rain');
  await input('rain',0);
  const dry=await shot();
  await input('rain',100);
  assert.equal(new URL(page.url()).searchParams.get('rain'),'100');
  assert.equal(new URL(page.url()).searchParams.has('snow'),false);
  assert.ok(!dry.equals(await shot()),'Scrubbing rain while paused should change the view');
  await input('hour',997);
  await input('rain',31);
  await input('clouds',66);
  await input('speed',6.3);
  await input('fog',28);
  assert.equal(await active('preset'),null);
  assert.equal(await text('hour-value'),'16:37');
  await closePanel();
  const valleyShot=await shot();
  await selectView('grove');
  const trail=await shot();
  assert.ok(trail.length>5000&&!trail.equals(valleyShot),'Missing trail view');
  assert.ok((await shot()).equals(trail),'Idle branches should stay still');
  await selectView('leaf');
  const leaf=await shot(),link=page.url(),params=new URL(link).searchParams;
  assert.ok(leaf.length>5000&&!leaf.equals(trail),'Missing leaf view');
  assert.equal(params.get('view'),'leaf');
  assert.equal(params.get('season'),'winter');
  assert.equal(params.get('time'),'16:37');
  assert.equal(params.get('preset'),'rain');
  assert.equal(params.get('rain'),'31');
  assert.equal(params.get('clouds'),'66');
  assert.equal(params.get('speed'),'6.3');
  assert.equal(params.get('fog'),'28');
  assert.ok(params.has('paused'));
  await reset('valley');
  assert.equal(page.url(),url,'Reset from an edited scene should restore the original default link');

  // A shareable winter leaf URL restores its scene, weather and controls.
  modules.length=0;
  await page.goto(link,{waitUntil:'domcontentloaded'});
  await waitView('leaf');
  if(!production)assert.ok(!modules.some(name=>name.includes('/demo/valley.js')),'The leaf route should lazy-load without the valley mesh');
  assert.equal(await active('view'),'leaf');
  assert.equal(await active('moments'),null,'Custom weather edits should not select a curated moment');
  assert.equal(await text('hour-value'),'16:37');
  assert.equal(await text('speed-value'),'6.3 m/s');
  assert.equal(await text('rain-value'),'31%');
  assert.equal(await text('clouds-value'),'66%');
  assert.equal(await text('fog-value'),'28%');
  assert.equal(await attr('sound','aria-pressed'),'false');
  assert.equal(await attr('play','aria-pressed'),'false');
  assert.equal(await page.locator('select').count(),0);

  // Narrow portrait, small portrait and landscape controls stay on screen.
  for(const [width,height] of [[390,844],[320,568],[480,320],[568,320],[812,375],[653,560],[760,590]]){
    await page.setViewportSize({width,height});await idle();
    if(width>=556)assert.ok(await dialFits(),'The first keys encroach on the dial at '+width+' × '+height);
    assert.ok(await group('programs').evaluate(group=>{
      const box=el=>el.getBoundingClientRect();
      const row=box(document.querySelector('#moments')),tab=box(group);
      return tab.left>=row.left-1&&tab.right<=row.right+1&&tab.top>0&&
        tab.bottom<=row.top&&row.top-tab.bottom<10&&
        [...group.querySelectorAll('button')].every(b=>b.scrollWidth<=b.clientWidth+1&&box(b).height>=24);
    }),'Scene groups and storm front should be attached to the keys at '+width+' × '+height);
    assert.ok(await control('open').isVisible());
    assert.ok(await group('view').isVisible());
    const fits=await group('view').evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.width>50;
    });
    assert.ok(fits,'View buttons outside the viewport');
    assert.ok(await group('moments').evaluate(el=>[...el.children].every(b=>{
      const r=b.getBoundingClientRect();
      return r.left>=0&&r.right<=innerWidth&&r.width>=30&&b.scrollWidth<=b.clientWidth+1;
    })),'Clipped weather scenes at '+width+' × '+height);
    assert.ok(await control('front').isVisible());
    assert.equal(await page.locator('select').count(),0);
    await openPanel();
    assert.ok(await control('panel').isVisible());
    assert.ok(await group('quality').isVisible());
    const boxes=await page.evaluate(()=>['panel','clock'].map(id=>{
      const r=document.getElementById(id).getBoundingClientRect();
      return {x:r.x,y:r.y,right:r.right,bottom:r.bottom};
    }));
    const viewport=page.viewportSize();
    for(const rect of boxes)assert.ok(rect.x>=0&&rect.y>=0&&rect.right<=viewport.width+.01&&rect.bottom<=viewport.height+.01,JSON.stringify(rect));
    assert.ok(boxes[0].bottom<=boxes[1].y,'Weather panel overlaps the playback bar');
    await choose('preset','cloudy');
    assert.equal(await active('preset'),'cloudy');
    await page.keyboard.press('Escape');
    assert.equal(await attr('open','aria-expanded'),'false');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'open');
    await openPanel();await closePanel();
    assert.equal(await control('panel').isVisible(),false);
  }
  await page.setViewportSize({width:1056,height:624});await idle();
  await selectView('grove');
  await reset('leaf');
  assert.equal(page.url(),link);
  assert.equal(await active('view'),'leaf');
  assert.equal(await text('speed-value'),'6.3 m/s');
  assert.equal(await page.locator('select').count(),0);
  await page.goto(url+'&front=13&paused',{waitUntil:'domcontentloaded'});
  await waitView('valley');
  assert.equal(await attr('front','aria-pressed'),'true');
  assert.equal(await attr('play','aria-pressed'),'false');
  assert.equal(await text('remaining'),'17 s');
  await openPanel();await idle();
  assert.equal(await text('rain-value'),'100%');
  await input('rain',17);
  assert.equal(await attr('front','aria-pressed'),'false');
  assert.equal(await text('rain-value'),'17%');
  assert.equal(new URL(page.url()).searchParams.has('front'),false);
  await closePanel();await reset('valley');
  assert.equal(await attr('front','aria-pressed'),'true');
  await selectView('grove');
  assert.equal(await text('remaining'),'17 s');
  await selectView('leaf');
  assert.equal(await attr('front','aria-pressed'),'true');
  await choose('moments','spring');
  assert.equal(await attr('front','aria-pressed'),'false');
  assert.deepEqual(errors,[]);
  assert.deepEqual(warnings.filter(s=>/validation|shader error|device lost|context lost|uncaptured/i.test(s)),[]);
  await page.close();
  // A mobile toolbar can change height before the first interaction.
  // The key backgrounds and their labels must remain on the same layer.
  const phone=await browser.newPage({isMobile:true,hasTouch:true,deviceScaleFactor:2,
    viewport:{width:369,height:735},reducedMotion:'no-preference'});
  phone.on('pageerror',e=>errors.push(e.message));
  await phone.goto(url+'&paused');
  await phone.waitForSelector('#sky[data-ready=true]',{timeout:75000});
  await phone.setViewportSize({width:369,height:607});
  assert.ok(await phone.locator('.deck').evaluate(deck=>{
    if(!document.body.classList.contains('touch-glass')||document.body.classList.contains('refracted'))return false;
    const tray=deck.getBoundingClientRect();
    return tray.bottom<=innerHeight&&tray.left>=0&&tray.right<=innerWidth&&
      [...deck.querySelectorAll('.moment')].every(button=>{
        const key=button.getBoundingClientRect();
        return getComputedStyle(button).backgroundImage!=='none'&&
          [...button.querySelectorAll('svg, small')].every(el=>{
            const box=el.getBoundingClientRect();
            return box.width>0&&box.left>=key.left&&box.right<=key.right&&box.top>=key.top&&box.bottom<=key.bottom;
          });
      });
  }),'Initial touch layout drifted after toolbar resize');
  const winter=phone.locator('#moments [data-value="winter"]');
  await winter.evaluate(el=>el.addEventListener('pointerdown',()=>{
    el.dataset.responded=String(document.querySelector('.touch-drop')?.getAnimations().length===1);
  },{once:true}));
  await winter.tap();
  assert.equal(await winter.getAttribute('data-responded'),'true','Touch feedback did not start on pointerdown');
  assert.equal(await winter.getAttribute('aria-pressed'),'true');
  await phone.waitForSelector('.frosted .deck .snow-trim:visible');
  assert.ok(await phone.locator('.snow-trim').evaluateAll(layers=>layers.length===1&&layers.every(canvas=>{
    const bank=canvas.getBoundingClientRect(),parent=canvas.parentElement.getBoundingClientRect();
    return Math.abs(bank.width-parent.width)<1&&bank.top<parent.top&&bank.bottom>parent.bottom&&
      getComputedStyle(canvas).pointerEvents==='none'&&canvas.getAttribute('aria-hidden')==='true';
  })),'Snow should follow the entire station without intercepting taps');
  await phone.locator('#skies').tap();
  assert.equal(await phone.locator('#skies').getAttribute('aria-pressed'),'true');
  await phone.locator('#seasons').tap();
  assert.equal(await winter.getAttribute('aria-pressed'),'true');
  await phone.locator('#moments [data-value="summer"]').tap();
  await phone.waitForSelector('.snow-trim:visible',{state:'hidden'});
  assert.equal(await phone.locator('body.frosted').count(),0);
  await phone.close();
  assert.deepEqual(errors,[]);
  console.log('PASS',renderer,production?'production':'development','twelve scenes, storm playback, three views, share/reset, weather extremes, desktop dial and first touch after mobile resize');
  if(warnings.length)console.log('Browser warnings',Array.from(new Set(warnings)).map(s=>s.slice(0,200)));
}finally{
  await browser?.close();
  await server.close();
}
