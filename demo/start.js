import {presets} from '../src/weather.js';
import {skies} from './skies.js';

// Each plate fixes the solar calendar, cloud field and initial camera.
// The same setting remains active across all three camera distances.
export const moments={
  summer:{season:0,day:205,hour:15+52/60,north:78,seed:2885,pitch:.23,yaw:.09,
    preset:'fair',weather:{clouds:.36,speed:1.4,fog:.01}},
  autumn:{season:2,day:276,hour:17+7/60,north:60,seed:2026,channel:1950,pitch:.047,yaw:.24,adjust:.41,
    preset:'fair',weather:{clouds:.42,speed:7.6},leafWater:.57,wetness:.28},
  winter:{season:3,day:355,hour:16+36/60,north:92,seed:2885,pitch:.028,yaw:.29,adjust:.05,
    preset:'snow',weather:{clouds:.42,snow:.61,fog:.02,speed:1.2},snowCover:.94},
  spring:{season:1,day:107,hour:7+11/60,north:-96,seed:929,pitch:.1,yaw:.17,adjust:-.12,
    preset:'fair',weather:{clouds:.27,speed:2.4,fog:.095},leafWater:.73,wetness:.29},
  after:{season:0,day:225,hour:17+4/60,north:255,seed:2885,pitch:.164,yaw:.24,adjust:.11,
    preset:'fair',weather:{clouds:.52,speed:3.6,fog:.104},leafWater:1,wetness:.94},
  blue:{season:0,day:270,hour:19+37/60,north:-129,seed:929,pitch:.082,yaw:.24,adjust:.18,
    preset:'fair',weather:{clouds:.17,speed:1.2,fog:.198},leafWater:.43,wetness:.39}
};

export function initialScene(search){
  const view=initialView(search);
  const supplied=search.get('season');
  const front=search.get('front');
  if(front!==null&&/^(?:\d{1,2}(?:\.\d{1,3})?)?$/.test(front)&&+front<30){
    const season=supplied==='summer'?'summer':'autumn',moment=moments[season];
    return {view,season,preset:moment.preset,curated:true,edits:{},front:+front,
      hour:search.has('time')?initialWeather(search).hour:moment.hour};
  }
  const legacy=['preset','time','clouds','rain','speed','snow','fog'].some(k=>search.has(k));
  const sky=search.get('sky');
  const season=Object.hasOwn(skies,sky)?sky:Object.hasOwn(moments,supplied)?supplied:!supplied&&!legacy&&view==='valley'?'autumn':null;
  const moment=moments[season]??skies[season];
  const snowfall=!search.has('preset')&&overrides(search,'snow').snow!==undefined;
  const curated=!!moment&&!search.has('preset')&&(!snowfall||moment.preset==='snow');
  const base=initialWeather(search);
  const trail=!legacy&&!moment&&view!=='valley';
  const preset=curated?moment.preset:snowfall?'snow':trail?'rain':base.preset;
  const hour=search.has('time')?base.hour:moment?.hour??(trail?16+40/60:base.hour);
  return {view,season,preset,hour,curated,edits:overrides(search,preset)};
}

export function initialView(search){
  const view=search.get('view');
  return view==='grove'||view==='leaf'?view:'valley';
}

// Keep the host path, renderer, unrelated query parameters and fragment.
export function viewLink(href,view){
  const url=new URL(href);
  if(view==='valley')url.searchParams.delete('view');
  else url.searchParams.set('view',view);
  return url.href;
}

// URL overrides use the same units as the controls. The snow preset
// reuses the precipitation slider and storms track the chosen rain rate.
export function overrides(search,preset){
  const patch={};
  for(const key of ['clouds','speed',preset==='snow'?'snow':'rain','fog']){
    const raw=search.get(key),max=key==='speed'?36:100;
    if(!raw||!/^\d{1,3}(?:\.\d)?$/.test(raw)||+raw>max)continue;
    patch[key]=key==='speed'?+raw:Math.round(+raw)/100;
  }
  if(preset==='storm'&&patch.rain!==undefined)patch.storm=patch.rain;
  return patch;
}

// A shared link reopens the same hour, preset and view when reset.
export function initialWeather(search){
  const key=search.get('preset');
  const preset=Object.hasOwn(presets,key)?key:'fair';
  const time=/^([01]?\d|2[0-3]):([0-5]\d)$/.exec(search.get('time'));
  const hour=time?Number(time[1])+Number(time[2])/60:17+40/60;
  return {preset,hour};
}
