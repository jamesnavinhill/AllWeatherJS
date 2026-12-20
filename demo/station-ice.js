// The glass and the deposits on the housing share the simulation clock.
// Retain the cold surface when a new season replaces the weather instance.
const clamp=x=>Math.max(0,Math.min(1,x));

export function createGlaze(){
  const film={ice:0,powder:0,liquid:0,runoff:0,time:0};
  let previous,snow,rain,cover,water=0;
  function reset(){
    previous=undefined;film.time=0;
  }
  function update(s,dt,playing,quiet){
    const changed=s!==previous||s.snow!==snow||s.rain!==rain||s.snowCover!==cover;
    const snap=!previous||quiet||(!playing&&changed);
    previous=s;snow=s.snow;rain=s.rain;cover=s.snowCover;
    const settled=cover*clamp(snow*6);
    const cold=clamp(.42*snow+.75*settled);
    const load=clamp(.59*snow+.41*settled);
    if(snap){
      film.ice=cold;film.powder=load;film.runoff=0;water=rain;
    }else if(playing&&dt>0){
      const sun=clamp(s.sunlight);
      const thaw=.68+.41*sun+.46*rain;
      const drain=.36+.26*sun;
      const ice=Math.exp(-(cold>film.ice?1.38:thaw)*dt);
      const wet=Math.exp(-drain*dt);
      // Integrate water from receding ice over the full tick, including
      // its simultaneous drainage. Neither term depends on display FPS.
      film.runoff=film.runoff*wet+Math.max(0,film.ice-cold)*thaw*(wet-ice)/(thaw-drain);
      film.ice=cold+(film.ice-cold)*ice;
      film.powder=load+(film.powder-load)*Math.exp(-(load>film.powder?.93:1.55*thaw)*dt);
      water+=(rain-water)*-Math.expm1(-(rain>water?2.45:.52+.62*sun)*dt);
      film.time+=dt;
    }
    film.liquid=clamp(water*(1-.85*film.ice)+1.98*film.runoff);
    return film;
  }
  return {film,update,reset};
}

const pad=54;
function hash(i){
  let x=Math.imul(i^(i>>>16),0x7feb352d);
  x=Math.imul(x^(x>>>15),0x846ca68b);
  return ((x^(x>>>16))>>>0)/4294967296;
}
function noise(x,seed){
  const k=Math.floor(x),u=x-k;
  const a=hash(k+seed);
  return a+(hash(k+1+seed)-a)*u*u*(3-2*u);
}

// Touch glass has no refraction pass. Cache a few dendrites on the inner
// edges instead of sampling a procedural crystal field on every pixel.
function crystals(b,id){
  const {profile,steps,bottom}=b;
  const paths=[new Path2D(),new Path2D(),new Path2D()];
  const count=bottom?Math.ceil(steps/18):2+Math.floor(hash(id+1)*3);
  for(let i=0;i<count;i++){
    const seed=id+i*23;
    const side=.095+hash(seed+7)*.21;
    const t=bottom?(.5+i+.69*Math.sin(i*1.63)*hash(seed))/count:
      (i+hash(id+94)*2)%2<1?side:1-side;
    const k=5*Math.round(steps*t);
    const x=profile[k],shelf=b.hood&&x>=b.hood[0]&&x<=b.hood[1];
    const y=bottom?(shelf?b.hood[2]:bottom-profile[k+1])-2:profile[k+1]+2;
    const size=(bottom?1.4:2.2)+hash(seed+73)**1.4*5.7;
    const path=paths[i%3];
    for(let arm=0;arm<6;arm++){
      const a=arm*Math.PI/3+hash(seed+9)*2;
      const dx=Math.cos(a)*size,dy=Math.sin(a)*size;
      if(bottom?dy>1:dy<-1)continue;
      path.moveTo(x,y);path.lineTo(x+dx,y+dy);
      for(const f of [.33,.61])for(const u of [-1,1]){
        path.moveTo(x+dx*f,y+dy*f);
        path.lineTo(x+dx*(f+.14)-dy*u*.24,y+dy*(f+.14)+dx*u*.24);
      }
    }
  }
  return paths;
}

// Height above the centre line. The circular dial and its sloping
// shoulder follow glassBody in glass-optics.js. Touch uses CSS corners.
function ledge(w,h,r,shaped,x){
  let a=h*.5;
  if(shaped){
    const radius=a-.8,c=x/radius-1;
    if(c<.24)return radius*Math.sqrt(Math.max(0,1-c*c));
    if(c<1.24){
      const u=c-.24;
      return radius*(.835+(.13577+.02432*u)*(1-u)*(1-u));
    }
    a=radius*.835;r=radius*.39;
  }
  const b=Math.max(0,r-Math.min(x,w-x));
  return a-r+Math.sqrt(Math.max(0,r*r-b*b));
}

// Build the exposed profiles at layout time. Flakes compact into hollows,
// leaving bald spots on the rounded sides and a rolled, overhanging lip.
function bank(el,root,id,thickness,shaped){
  const rect=el.getBoundingClientRect();
  const {width:w,height:h}=rect;
  if(!(w>0&&h>0))return;
  const x=rect.left-root.left,y=rect.top-root.top+pad;
  const css=getComputedStyle(el);
  const left=Math.min(w/2,h/2,parseFloat(css.borderTopLeftRadius)||0);
  const right=Math.min(w/2,h/2,parseFloat(css.borderTopRightRadius)||0);
  const height=u=>ledge(w,h,u<w/2?left:right,shaped,u);
  const hood=el.querySelector('#programs')?.getBoundingClientRect();
  function upper(u){
    const level=height(u);
    if(!hood)return level;
    const t=(rect.left+u-hood.left)/hood.width;
    const edge=clamp(Math.min(t,1-t)*450/43);
    const rise=rect.top+h*.5-hood.top-hood.height/26;
    return level+Math.max(0,rise-level)*edge*edge*(3-2*edge);
  }
  const steps=Math.ceil(w*1.35);
  const profile=new Float32Array((steps+1)*5);
  for(let i=0;i<=steps;i++){
    const u=i*w/steps;
    const slope=(upper(Math.min(w,u+1))-upper(Math.max(0,u-1)))*.5;
    const up=clamp(1.11/Math.hypot(1,slope)-.12)*clamp(Math.min(u,w-u)/3);
    const swell=noise(u/41,id),puff=noise(u/12,id+941);
    const wind=noise((u+puff*4)/88,id+153);
    const grain=noise(u/2.5,id+54);
    const pile=thickness*(.25+.47*wind+.34*swell+.24*puff+.09*grain);
    const threshold=.06+(thickness<6?.85:.52)*noise(u/32,id+82)+.12*puff+.06*grain;
    const foot=thickness*(.13+.2*grain+.11*noise(u/5,id+47));
    profile.set([x+u,y+.5*h-upper(u),up*pile,threshold,up*foot],5*i);
  }
  const tips=[];
  if(thickness>=7){
    const gap=Math.min(122,w*.35);
    for(let i=0;i<w/gap;i++){
      const u=gap*(i+.22+.51*hash(i+id+60));
      if(u<13||u>w-13)continue;
      const size=thickness*1.04;
      for(let j=0;j<1+Math.floor(hash(id+i+933)*3);j++){
        const key=id+11*i+j;
        const pos=u+j*(4+hash(key)*4);
        if(pos>w-12)break;
        const bottom=y+.5*h+height(pos);
        const length=Math.min(size*(.53+.9*hash(key+792))*(j?.52:1),root.height+pad+11-bottom);
        tips.push([x+pos,bottom,length,hash(key+602)]);
      }
    }
  }
  return {profile,steps,tips,bottom:thickness>=7?2*y+h:0,hood:hood&&[hood.left-root.left,hood.right-root.left,y+h]};
}

const strata=[[-.27,.24,'#0b2d5078'],[-.09,.34,'#88b8dc'],[.01,.63,'#accfec'],
  [.16,.94,'#d7edff'],[.38,1,'#f1faff'],[.78,.99,'#ffffff']];
function drawBank(ctx,b,load){
  const {steps,profile}=b;
  const scale=Math.sqrt(load);
  const amount=k=>clamp((load-profile[k+3]*.71)*1.58)*scale;
  const covered=j=>profile[5*j+2]*amount(5*j)>.25;
  for(let i=0;i<steps;){
    while(i<steps&&!covered(i))i++;
    const left=i;
    while(i<steps&&covered(i))i++;
    if(i-left<2)continue;
    const edge=(from,to,layer)=>{
      const step=from<to?1:-1;
      for(let j=from;j!==to+step;j+=step){
        const k=5*j;
        ctx.lineTo(profile[k],profile[k+1]+amount(k)*(profile[k+4]*(1-layer)-profile[k+2]*layer));
      }
    };
    // Blue contact shadow, translucent compressed ice and sunlit powder.
    for(const [low,high,tint] of strata){
      ctx.beginPath();edge(left,i,high);edge(i,left,low);
      ctx.closePath();ctx.fillStyle=tint;ctx.fill();
    }
  }
}

function icicles(ctx,tips,ice,runoff,time){
  for(const [x,y,length,seed] of tips){
    const freeze=clamp((ice-.46*seed)*1.53);
    const h=length*freeze,w=(1.15+length*.11)*Math.sqrt(freeze);
    if(h>1){
      const blue=ctx.createLinearGradient(x-w,0,x+w,0);
      blue.addColorStop(0,'#83adcac9');blue.addColorStop(.24,'#f2ffff');
      blue.addColorStop(.43,'#9bdbfa99');blue.addColorStop(.74,'#32689ca1');blue.addColorStop(1,'#e1fbff');
      ctx.fillStyle=blue;ctx.beginPath();
      ctx.moveTo(x-w*1.66,y-2);ctx.lineTo(x-w*.69,y+h*.38);
      ctx.lineTo(x-.36,y+h);ctx.lineTo(x+.34,y+h);
      ctx.lineTo(x+w*.81,y+h*.26);ctx.lineTo(x+w*1.46,y-2);
      ctx.closePath();ctx.fill();
    }
    if(runoff>.012&&length>5){
      const age=(time*(.8+seed*.65)+seed)%1;
      const d=(1.4+1.6*age)*clamp(3*runoff);
      const fall=Math.max(0,age-.72);
      const v=y+h+1+264*fall*fall;
      const rad=ctx.createRadialGradient(x-.32*d,v-.38*d,.1,x,v,1.3*d);
      rad.addColorStop(0,'#fff');rad.addColorStop(.27,'#caf3ffc7');
      rad.addColorStop(.66,'#244571a8');rad.addColorStop(1,'#d5faff');
      ctx.beginPath();ctx.ellipse(x,v,d,d*(1.2+fall),0,0,Math.PI*2);
      ctx.fillStyle=rad;ctx.fill();
    }
  }
}

export function createSnowTrim(touch){
  const glaze=createGlaze();
  const el=document.querySelector('.deck'),canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  canvas.className='snow-trim';canvas.hidden=true;
  canvas.style.setProperty('--bank-pad',pad+'px');
  canvas.setAttribute('aria-hidden','true');
  el.append(canvas);
  let banks=[];
  const dial=matchMedia('(min-width: 653px), (min-width: 556px) and (max-height: 480px)');
  let measure=true,last=-1,lit=false,frosted=false;
  function layout(){
    const dpr=Math.min(touch?1.5:2,Math.max(1,devicePixelRatio));
    const root=el.getBoundingClientRect();
    canvas.width=Math.ceil(root.width*dpr);canvas.height=Math.ceil((root.height+2*pad)*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const body=bank(el,root,1547,dial.matches?16:11,dial.matches&&!touch);
    banks=body?[body]:[];
    const metal=matchMedia('(min-width: 804px) and (min-height: 481px)').matches;
    const keys=el.querySelectorAll('#play,.moment,#view,'+(metal?'.readout,nav button':'#hour-value'));
    for(const [i,key] of keys.entries()){
      const width=key.id==='play'?6.4:key.matches('nav button')?3:key.classList.contains('moment')?4.6:3.4;
      const cap=bank(key,root,4727+i*391,width,false);
      if(cap)banks.push(cap);
    }
    if(touch)for(const [i,b] of banks.entries())b.rime=crystals(b,223+i*793);
    measure=false;
  }
  function update(s,dt,playing,quiet){
    const film=glaze.update(s,dt,playing,quiet);
    const {ice,powder,runoff,time}=film;
    const visible=ice>.045||powder>.065||runoff>.024;
    if(visible!==lit){
      lit=visible;
      canvas.hidden=!lit;
      last=-1;
    }
    if(frosted!==(ice>.14)){
      frosted=ice>.14;
      document.body.classList.toggle('frosted',frosted);
    }
    if(!lit)return film;
    const stamp=Math.round(ice*48)+64*Math.round(powder*64)+8192*(runoff>.024?Math.floor(time*30):0);
    if(!measure&&stamp===last)return film;
    last=stamp;
    if(measure)layout();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    for(const b of banks){
      if(b.rime&&ice>.1){
        ctx.lineWidth=.68;ctx.strokeStyle='#d2f3ff';
        for(let i=0;i<3;i++){
          ctx.globalAlpha=.78*clamp((ice-.1-.22*i)*2.1);
          ctx.stroke(b.rime[i]);
        }
        ctx.globalAlpha=1;
      }
      if(powder>.065)drawBank(ctx,b,powder);
      if(b.tips.length)icicles(ctx,b.tips,ice,runoff,time);
    }
    return film;
  }
  function refresh(){measure=true}
  function reset(){glaze.reset();last=-1}
  function dispose(){
    canvas.remove();
    document.body.classList.remove('frosted');
  }
  return {update,refresh,reset,dispose,film:glaze.film};
}
