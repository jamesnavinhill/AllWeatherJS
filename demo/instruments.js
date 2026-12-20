import {createSnowTrim} from './station-ice.js'

// The transport shares the scene clock. The small display reads the actual
// weather audio bus when it is on. Otherwise it shows wind and precipitation.
export function createMeter(canvas){
  const shown=matchMedia('(min-width: 888px) and (min-height: 481px) and (hover: hover) and (pointer: fine)')
  let scope,spectrum,analyser,time=-1,lastState
  const peaks=new Float32Array(22)
  function output(context){
    if(!shown.matches)return context.destination
    if(!analyser){
      analyser=context.createAnalyser()
      analyser.fftSize=512
      analyser.smoothingTimeConstant=.69
      spectrum=new Uint8Array(analyser.frequencyBinCount)
      analyser.connect(context.destination)
    }
    return analyser
  }
  function update(s,audible){
    if(!shown.matches)return
    if(lastState===s&&s.time>time&&s.time-time<.049)return
    if(s!==lastState||s.time<time)peaks.fill(0)
    const dt=Math.max(0,s.time-time)
    time=s.time;lastState=s
    scope??=canvas.getContext('2d')
    if(!scope)return
    scope.clearRect(0,0,canvas.width,canvas.height)
    if(audible&&analyser)analyser.getByteFrequencyData(spectrum)
    for(let i=0;i<peaks.length;i++){
      const u=i/(peaks.length-1)
      const wave=.5+.3*Math.sin(s.time*3.1+i*.82)+.2*Math.sin(s.time*4.4-i*2.35)
      let value=(.17+.39*s.wind+.26*s.rain+.23*s.snow)*(.52+.79*wave)*(1-.68*u)
        +.28*s.rain*wave+.19*s.snow*wave+s.charge*.74
      if(audible&&analyser)value=spectrum[Math.round(1.284**i)]/260
      const bars=Math.max(1,Math.min(11,Math.round(11*value)))
      peaks[i]=Math.min(11,Math.max(bars+1,peaks[i]-dt*8))
      for(let j=0;j<12;j++){
        scope.fillStyle=j===Math.floor(peaks[i])?'#ffc36d':j<bars?j<5?'#41c3f1':'#a3f9ff':'#173443'
        scope.fillRect(2+8*i,46-4*j,6,3)
      }
    }
  }
  return {output,update,dispose(){analyser?.disconnect()}}
}

// A phone paints each glass rim and its label together. A tap never has to
// wait for the next cloud or precipitation frame to show a response.
export function touchGlass(){
  const trim=createSnowTrim(true)
  const drop=document.createElement('i')
  drop.className='touch-drop'
  drop.setAttribute('aria-hidden','true')
  document.body.append(drop)
  const quiet=matchMedia('(prefers-reduced-motion: reduce)')
  let wave,skin=''
  function tap(e){
    if(!e.isPrimary||e.button!==0||quiet.matches||!e.target.closest?.('button:enabled'))return
    wave?.cancel()
    drop.style.left=e.clientX+'px'
    drop.style.top=e.clientY+'px'
    wave=drop.animate?.([
      {transform:'scale(.14)',opacity:.87},
      {transform:'scale(.58)',opacity:.52,offset:.36},
      {transform:'scale(1)',opacity:0}
    ],{duration:280,easing:'ease-out'})
  }
  function update(state,camera,dt,playing){
    const film=trim.update(state,dt,playing,quiet.matches)
    const value=film.ice>.1?'ice':film.liquid>.11?'rain':state.sunset>.77?'gold':'day'
    if(value!==skin){
      skin=value
      document.body.dataset.weather=skin
    }
  }
  document.body.classList.add('touch-glass')
  addEventListener('pointerdown',tap,{passive:true,capture:true})
  function dispose(){
    removeEventListener('pointerdown',tap,true)
    wave?.cancel();drop.remove();trim.dispose()
    document.body.classList.remove('touch-glass')
    delete document.body.dataset.weather
  }
  return {update,dispose,refresh:trim.refresh,reset:trim.reset,film:trim.film}
}
