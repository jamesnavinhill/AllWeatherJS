// A gust is local. The speed control sets the mean wind at ten metres.
// advect() runs once per simulation substep before impacts and leaf motion.
export function gust(s,theme){
  const t=s.time;
  const snow=s.snow**2,rain=s.rain**3;
  const autumn=theme==='autumn'?1:0;
  const strength=Math.min(1,snow+rain+autumn*.72+s.storm*.63);
  if(!strength||s.speed<=0)return;
  const pulse=.5+.31*Math.cos(t*1.77)+.19*Math.sin(t*3.71);
  const eddy=.34*Math.sin(1.34*t)+.21*Math.sin(t*2.71+.38);
  const fetch=Math.min(1,s.speed*.52);
  const push=fetch*(snow*8.6+rain*6.3+autumn*3.2+s.storm*3.1)*(.46+.71*pulse);
  s.windX=Math.max(-20,s.windX-push);
  s.windZ+=push*eddy;
  s.wind=Math.min(2.4,s.wind+push*.13);
}
