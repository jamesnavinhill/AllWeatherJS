// One slow diffuse pulse per event. Each event has a stable world
// position so moving the camera cannot drag it across the cloud deck.
function unit(x){
  x=Math.imul(x^(x>>>16),0x7feb352d);
  x=Math.imul(x^(x>>>15),0x846ca68b);
  return ((x^(x>>>16))>>>0)/4294967296;
}

export function lightning(seed,callback){
  let index=0,due=Infinity,active=false;
  function schedule(t,first){
    const wait=unit(seed+11*index+7);
    due=t+(first?1.8+wait*2.7:7+wait*14);
  }
  function update(s,observer){
    const p=s.flash;
    if(s.storm<.15){
      // A paused clear → storm transition may occur before the old pulse
      // has faded. Never illuminate the new storm from its predecessor.
      s.charge=0;p.strength=0;active=false;due=Infinity;
      return;
    }
    if(!active){schedule(s.time,true);active=true}
    let fired=false;
    while(due<=s.time){
      const k=seed+11*index;
      const a=2*Math.PI*unit(k+1),radius=420+1590*unit(k+2);
      p.x=(observer?.x??0)+radius*Math.sin(a);
      p.z=(observer?.z??0)-radius*Math.cos(a);
      p.y=385+unit(k+3)*197;
      p.strength=s.storm*(.62+.38*unit(k+4));
      p.time=due;p.id++;index++;
      schedule(due,false);
      fired=true;
    }
    const age=s.time-p.time;
    s.charge=age>=0&&age<1.8?p.strength*(1-Math.exp(-age*39))*Math.exp(-age*4.68):0;
    if(fired&&age<1.8&&callback)callback({...p});
  }
  update.reset=()=>{active=false;due=Infinity};
  return update;
}
